import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getFilterResults } from "@/features/flip-finder/server/filter-results";
import { finderTopCandidates, finderTopPayload, type FinderTopCandidate } from "./finder-top";
import { finderPreferencesFromRow } from "./finder-store";
import { readUnifiedBlockCandidates } from "./finder-block-sources";
import { finderBlockCandidates, finderBlockPayload, trustedFacebookSaleMetadata, BLOCK_PRICE_LIMIT } from "./finder-blocks";
import { qualifyBuildingType } from "@/features/flip-finder/building-type-qualification";
import { sendDevicePush } from "./server";

type Db = ReturnType<typeof createAdminClient>;
export type FinderPushDeliveryDependencies = {
  database: () => Db;
  results: typeof getFilterResults;
  send: typeof sendDevicePush;
  now: () => number;
  blockSources: typeof readUnifiedBlockCandidates;
};
const defaults: FinderPushDeliveryDependencies = { database: createAdminClient, results: getFilterResults, send: sendDevicePush, now: Date.now, blockSources:readUnifiedBlockCandidates };

/** Durable per-device leases make repeated/overlapping scheduler ticks safe. */
export async function deliverFinderTopPush(deps: FinderPushDeliveryDependencies = defaults) {
  const summary = { checked: 0, candidates: 0, sent: 0, skipped: 0, failed: 0, partial: false, reconciledReview: 0, spaced: 0 };
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production") return summary;
  const db = deps.database(), deadline = deps.now() + 43000;
  const subscriptions = await db.from("finder_push_subscriptions").select("*").eq("enabled", true).lte("next_check_at", new Date(deps.now()).toISOString()).order("next_check_at", { ascending: true }).limit(10);
  if (subscriptions.error) throw new Error("FINDER_PUSH_SUBSCRIPTIONS_READ_FAILED");
  const candidates = new Map<string, FinderTopCandidate[]>(), operators = new Map<string, boolean>();
  for (const sub of subscriptions.data ?? []) {
    if (deps.now() >= deadline - 10000) { summary.partial = true; break; }
    summary.checked++;
    if (!operators.has(sub.user_id)) {
      const owner = await db.auth.admin.getUserById(sub.user_id);
      operators.set(sub.user_id, !owner.error && owner.data.user?.app_metadata?.role === "operator");
    }
    if (!operators.get(sub.user_id)) {
      summary.skipped++;
      await db.from("finder_push_subscriptions").update({ last_checked_at: new Date(deps.now()).toISOString(), next_check_at: new Date(deps.now()+300000).toISOString() }).eq("id", sub.id).eq("user_id", sub.user_id);
      continue;
    }
    const prefs = finderPreferencesFromRow(sub);
    const blockRule=prefs.notificationRule==="block_6100";
    const start = Number(sub.filter_cursor ?? 0) % prefs.filterIds.length;
    let cursor = start;
    const pool: FinderTopCandidate[] = [];
    for (let offset = 0; offset < prefs.filterIds.length; offset++) {
      if (deps.now() >= deadline - 12000) { summary.partial = true; break; }
      const index = (start + offset) % prefs.filterIds.length, filterId = prefs.filterIds[index];
      try {
        const cacheKey = `${sub.user_id}:${filterId}:${prefs.notificationRule}`;
        if (!candidates.has(cacheKey)) {
          const result = await deps.results(filterId, false, deps.now(), sub.user_id, { serviceClient: db });
          if(blockRule&&result?.sourceScans?.some(s=>s.status==="running"||s.status==="pending")) { candidates.set(cacheKey,[]);continue; }
          candidates.set(cacheKey, result?.filter.isActive ? (blockRule?finderBlockCandidates([...result.results,...(result.reviewResults??[])],filterId):finderTopCandidates(result.results, filterId)) : []);
        }
        pool.push(...candidates.get(cacheKey)!);
      } catch { summary.failed++; }
      cursor = (index + 1) % prefs.filterIds.length;
    }
    if(blockRule){try{const unified=await deps.blockSources(db,sub.user_id,prefs.filterIds,pool,deps.now());pool.splice(0,pool.length,...unified);}catch{summary.failed++;continue;}}
    pool.sort((a, b) => blockRule?a.row.price!/a.row.area!-b.row.price!/b.row.area!:(b.row.opportunityScore ?? 0) - (a.row.opportunityScore ?? 0) || (b.row.estimatedProfit ?? 0) - (a.row.estimatedProfit ?? 0));
    summary.candidates += pool.length;
    let retrySoon=false;
    for (const [index,candidate] of pool.entries()) {
      if (deps.now() >= deadline - 10000) { summary.partial = true; break; }
      const current = await db.from("listings").select("price,area,building_type,title,description,status,lifecycle_status,manual_decision").eq("id", candidate.row.id).maybeSingle();
      if (current.error || !current.data || current.data.status !== "active" || current.data.manual_decision === "REJECTED"
        || ["STALE", "ARCHIVED", "REJECTED"].includes(current.data.lifecycle_status ?? "")
        || (current.data.lifecycle_status === "REVIEW" && candidate.row.lifecycleStatus !== "REVIEW")
        || Number(current.data.price) !== candidate.row.price) { summary.skipped++; continue; }
      if(blockRule) {
        if(Number(current.data.area)!==candidate.row.area||Number(current.data.price)/Number(current.data.area)>=BLOCK_PRICE_LIMIT){summary.skipped++;continue;}
        const confirmation=await db.from("finder_building_type_confirmations").select("building_type").eq("listing_id",candidate.row.id).maybeSingle();
        if(confirmation.error){summary.failed++;continue;}
        const building=qualifyBuildingType({structuredValue:current.data.building_type,title:current.data.title,description:current.data.description,operatorConfirmedType:confirmation.data?.building_type},["blok"]);
        if(building.status!=="confirmed"||building.type!=="blok"){summary.skipped++;continue;}
        if(candidate.row.source==="facebook") {
          const metadata=await db.from("listing_source_metadata").select("metadata").eq("listing_id",candidate.row.id).eq("source","facebook").order("collected_at",{ascending:false}).limit(1);
          if(metadata.error||!trustedFacebookSaleMetadata(metadata.data?.[0]?.metadata)){summary.skipped++;continue;}
        }
      }
      // Finder has already re-evaluated this row against the current filter and
      // admitted only canonical MATCHED/TOP candidates with sufficient evidence.
      // A persisted REVIEW may predate that decision. Preserve a new ACTIVE ->
      // REVIEW downgrade since the read, but do not veto a reconciled REVIEW row.
      if (current.data.lifecycle_status === "REVIEW") summary.reconciledReview++;
      const claimed = await db.rpc("claim_finder_top_push", { p_subscription: sub.id, p_aliases: candidate.aliases, p_price: candidate.row.price });
      if (claimed.error) { summary.failed++; continue; }
      const event = claimed.data?.[0];
      if (event?.kind === "limit") break;
      if (event?.kind === "spacing") { summary.spaced++;retrySoon=true;break; }
      if (!event?.event_id) { summary.skipped++; continue; }
      let success = false, code = 0;
      try {
        await deps.send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, (blockRule?finderBlockPayload(candidate,event.event_id):finderTopPayload(candidate, event.event_id, event.kind)));
        success = true;
      } catch (error) {
        code = typeof error === "object" && error !== null && "statusCode" in error ? Number(error.statusCode) || 0 : 0;
      }
      const finished = await db.rpc("finish_finder_top_push", { p_event: event.event_id, p_token: event.lease_token, p_success: success, p_error_code: code });
      if (success && !finished.error && finished.data === true) summary.sent++; else summary.failed++;
      // One transport attempt per device per invocation. Remaining candidates
      // are re-evaluated at the durable due time instead of sleeping in a job.
      retrySoon=(index<pool.length-1||!success)&&code!==404&&code!==410;
      break;
    }
    await db.from("finder_push_subscriptions").update({ filter_cursor: cursor, last_checked_at: new Date(deps.now()).toISOString(), next_check_at:new Date(deps.now()+(retrySoon?120000:300000)).toISOString() }).eq("id", sub.id).eq("user_id", sub.user_id);
  }
  return summary;
}
