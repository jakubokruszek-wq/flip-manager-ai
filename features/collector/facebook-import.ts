import "server-only";

import { evaluateCanonicalListingDecision } from "@/features/flip-finder/filter-evaluation";
import { reconcileCanonicalListingDecision } from "@/features/flip-finder/server/canonical-reconciliation";
import { getActiveSearchFiltersForSource } from "@/features/flip-finder/server/search-filters";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveFacebookListingIntent } from "@/features/facebook-watcher/facebook-intent";
import { classifyFacebookAvailability, classifyFacebookPropertyType } from "@/features/facebook-watcher/search-quality";

import { normalizeFacebookCollectorPayload, type FacebookCollectorPayload, type NormalizedFacebookImport } from "./facebook-normalization";
import { canonicalFacebookIdentity } from "@/features/listing-identity";

type ImportRow = { id: string; listingId: string | null; status: string };
export type FacebookImportResult = { status: "created" | "updated" | "duplicate"; listingId: string; matchedFilters: string[]; rejectedFilters: Array<{ filterId: string; reasons: string[] }>; calculatedPricePerSqm: number | null; missingFields: string[] };

export async function importFacebookCollectorPayload(deviceId: string, idempotencyKey: string, rawPayload: unknown, options: { mobileSnapshot?: boolean; mobileSaleConfirmed?: boolean } = {}): Promise<FacebookImportResult> {
  const payload = normalizeFacebookCollectorPayload(rawPayload);
  const supabase = createAdminClient();
  const existing = await findImport(supabase, deviceId, idempotencyKey);
  if (existing && existing.status !== "failed" && existing.listingId) {
    if (options.mobileSaleConfirmed) await upsertMetadata(supabase, existing.listingId, payload, true, true);
    return duplicateResult(existing.listingId, payload);
  }
  const importRow = existing ?? await createImport(supabase, deviceId, idempotencyKey, payload);
  try {
    const saved = await upsertListing(supabase, payload, options.mobileSnapshot);
    await upsertMetadata(supabase, saved.id, payload, options.mobileSnapshot, options.mobileSaleConfirmed);
    const filters = options.mobileSnapshot ? { matchedFilters: [], rejectedFilters: [] } : await applyFilters(supabase, saved.id, payload);
    const result: FacebookImportResult = { status: saved.status, listingId: saved.id, matchedFilters: filters.matchedFilters, rejectedFilters: filters.rejectedFilters, calculatedPricePerSqm: payload.pricePerSqm, missingFields: missingFields(payload) };
    const { error } = await supabase.from("collector_imports").update({ listing_id: saved.id, status: "imported", error_message: null, result }).eq("id", importRow.id);
    if (error) throw new Error("Nie udało się zakończyć importu Collectora.");
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Nie udało się zaimportować posta Facebooka.";
    await supabase.from("collector_imports").update({ status: "failed", error_message: message }).eq("id", importRow.id);
    throw error;
  }
}

async function findImport(supabase: ReturnType<typeof createAdminClient>, deviceId: string, key: string): Promise<ImportRow | null> {
  const { data, error } = await supabase.from("collector_imports").select("id,listing_id,status").eq("device_id", deviceId).eq("idempotency_key", key).maybeSingle();
  if (error) throw new Error("Nie udało się sprawdzić duplikatu importu.");
  return isRecord(data) && typeof data.id === "string" && typeof data.status === "string" ? { id: data.id, listingId: stringOrNull(data.listing_id), status: data.status } : null;
}

async function createImport(supabase: ReturnType<typeof createAdminClient>, deviceId: string, key: string, payload: NormalizedFacebookImport): Promise<ImportRow> {
  const { data, error } = await supabase.from("collector_imports").insert({ device_id: deviceId, idempotency_key: key, source_post_url: payload.normalizedPostUrl, payload: payloadForStorage(payload), status: "received" }).select("id,listing_id,status").single();
  if (error || !isRecord(data) || typeof data.id !== "string" || typeof data.status !== "string") throw new Error("Nie udało się zapisać importu Collectora.");
  return { id: data.id, listingId: stringOrNull(data.listing_id), status: data.status };
}

async function upsertListing(supabase: ReturnType<typeof createAdminClient>, payload: NormalizedFacebookImport, mobileSnapshot = false): Promise<{ id: string; status: "created" | "updated" }> {
  async function savedMobile(id: string): Promise<{ id: string; status: "updated" }> {
    // Add mobile evidence conservatively: never clear richer existing text/photos,
    // and persist photos before collector_imports is marked imported.
    const previous = await supabase.from("listings").select("price,price_per_sqm,area,rooms,address,images,description").eq("id", id).eq("source", "facebook").single();
    if (previous.error || !previous.data) throw new Error("MOBILE_EXISTING_RETRY");
    const row = previous.data;
    const priorImages = Array.isArray(row.images) ? row.images.filter((v: unknown): v is string => typeof v === "string") : [];
    const effectivePrice = row.price ?? payload.price, effectiveArea = row.area ?? payload.area;
    const expandedText = expandedMobilePostText(row.description, payload.content);
    const values = { price_per_sqm: row.price_per_sqm ?? (effectivePrice && effectiveArea ? Math.round(effectivePrice / effectiveArea * 100) / 100 : null), price: row.price ?? payload.price, area: row.area ?? payload.area, rooms: row.rooms ?? payload.rooms,
      ...(expandedText ? {description: expandedText} : {}),
      address: row.address ?? payload.location, images: [...new Set([...priorImages, ...payload.imageUrls])].sort((a, b) => Number(a.includes('/facebook-watcher-images/android-text/')) - Number(b.includes('/facebook-watcher-images/android-text/'))).slice(0, 20), last_seen_at: new Date().toISOString() };
    let update = supabase.from("listings").update(values).eq("id", id).eq("source", "facebook");
    // Do not overwrite text concurrently enriched after our read.
    if (expandedText && typeof row.description === "string") update = update.eq("description", row.description);
    const saved = await update.select("id").single();
    if (saved.error || !saved.data) throw new Error("MOBILE_EXISTING_RETRY");
    return { id, status: "updated" };
  }
  const identity = canonicalFacebookIdentity({ source: "facebook", sourcePostUrl: payload.normalizedPostUrl, externalListingId: payload.externalListingId });
  const { data: exact, error: exactError } = await supabase.from("listings").select("id").eq("source", "facebook").eq("external_listing_id", payload.externalListingId).maybeSingle();
  if (exactError) throw new Error("Nie udało się sprawdzić istniejącej oferty Facebooka.");
  if (!isRecord(exact) || typeof exact.id !== "string") {
    const metadataByUrl = await supabase.from("listing_source_metadata").select("listing_id").eq("source", "facebook").eq("source_post_url", payload.normalizedPostUrl).order("collected_at", { ascending: false }).limit(1);
    if (metadataByUrl.error) throw new Error("Nie udało się sprawdzić metadanych posta Facebooka.");
    const metadataUrlListingId = Array.isArray(metadataByUrl.data) && isRecord(metadataByUrl.data[0]) && typeof metadataByUrl.data[0].listing_id === "string" ? metadataByUrl.data[0].listing_id : null;
    if (metadataUrlListingId) return mobileSnapshot ? savedMobile(metadataUrlListingId) : { id: metadataUrlListingId, status: "updated" };
    if (identity.postId) {
      const metadataByPost = await supabase.from("listing_source_metadata").select("listing_id").eq("source", "facebook").filter("metadata->>postId", "eq", identity.postId).order("collected_at", { ascending: false }).limit(1);
      if (metadataByPost.error) throw new Error("Nie udało się sprawdzić tożsamości posta Facebooka.");
      const metadataPostListingId = Array.isArray(metadataByPost.data) && isRecord(metadataByPost.data[0]) && typeof metadataByPost.data[0].listing_id === "string" ? metadataByPost.data[0].listing_id : null;
      if (metadataPostListingId) return mobileSnapshot ? savedMobile(metadataPostListingId) : { id: metadataPostListingId, status: "updated" };
    }
    const { data: sameUrl, error: urlError } = await supabase.from("listings").select("id").eq("source", "facebook").eq("normalized_url", payload.normalizedPostUrl).maybeSingle();
    if (urlError) throw new Error("Nie udało się sprawdzić adresu źródłowego Facebooka.");
    if (isRecord(sameUrl) && typeof sameUrl.id === "string") return mobileSnapshot ? savedMobile(sameUrl.id) : { id: sameUrl.id, status: "updated" };
    if (!mobileSnapshot) {
      const { data: sameContent, error } = await supabase.from("listings").select("id").eq("source", "facebook").eq("content_hash", payload.contentHash).maybeSingle();
      if (error) throw new Error("Nie udało się sprawdzić duplikatu treści Facebooka.");
      if (isRecord(sameContent) && typeof sameContent.id === "string") return { id: sameContent.id, status: "updated" };
    }
  }
  if (mobileSnapshot && isRecord(exact) && typeof exact.id === "string") return savedMobile(exact.id);
  const title = payload.title ?? payload.content?.split(/\r?\n/, 1)[0].slice(0, 180) ?? "Oferta z Facebooka";
  const seenAt = new Date().toISOString();
  const { data, error } = await supabase.from("listings").upsert({ source: "facebook", external_listing_id: payload.externalListingId, original_url: payload.normalizedPostUrl, normalized_url: payload.normalizedPostUrl, title, price: payload.price, area: payload.area, price_per_sqm: payload.pricePerSqm, rooms: payload.rooms, address: payload.location, description: payload.content, images: payload.imageUrls, status: "active", removed_at: null, last_seen_at: seenAt, content_hash: payload.contentHash }, { onConflict: "source,external_listing_id", ignoreDuplicates: mobileSnapshot }).select("id").single();
  if (error || !isRecord(data) || typeof data.id !== "string") {
    if (mobileSnapshot) {
      // A concurrent importer may have inserted a richer version after our read.
      // ON CONFLICT DO NOTHING protects it; recover its canonical identity.
      const concurrent = await supabase.from("listings").select("id").eq("source", "facebook").eq("external_listing_id", payload.externalListingId).maybeSingle();
      if (!concurrent.error && isRecord(concurrent.data) && typeof concurrent.data.id === "string") return savedMobile(concurrent.data.id);
    }
    throw new Error("Nie udało się zapisać oferty Facebooka.");
  }
  return { id: data.id, status: isRecord(exact) && typeof exact.id === "string" ? "updated" : "created" };
}

/** Only upgrades text from the same canonical post; never invents or shortens it. */
export function expandedMobilePostText(previous: unknown, incoming: string | null): string | null {
  const next = incoming?.trim();
  if (!next) return null;
  const prior = typeof previous === "string" ? previous.trim() : "";
  if (!prior) return next;
  const normalize = (value: string) => value.normalize("NFC").replace(/\s+/gu, " ").trim();
  const prefix = normalize(prior.replace(/(?:\.\.\.|…)\s*(?:zobacz więcej|więcej|see more)?\s*$/iu, ""));
  const normalizedNext = normalize(next);
  // A substantial unchanged opening protects against unrelated/replaced posts.
  if (prefix.length < 40 || normalizedNext.length <= normalize(prior).length + 20 || !normalizedNext.startsWith(prefix)) return null;
  return next;
}

async function upsertMetadata(supabase: ReturnType<typeof createAdminClient>, listingId: string, payload: NormalizedFacebookImport, mobileSnapshot = false, mobileSaleConfirmed = false): Promise<void> {
  const existing = await supabase.from("listing_source_metadata").select("metadata,group_name,author_name,published_at").eq("source", "facebook").eq("source_post_url", payload.normalizedPostUrl).maybeSingle();
  if (existing.error) throw new Error("Nie udało się odczytać workflow posta Facebooka.");
  const previous = isRecord(existing.data?.metadata) ? existing.data.metadata : {};
  const identity = canonicalFacebookIdentity({ source: "facebook", sourcePostUrl: payload.normalizedPostUrl, externalListingId: payload.externalListingId });
  const { error } = await supabase.from("listing_source_metadata").upsert({ listing_id: listingId, source: "facebook", source_post_url: payload.normalizedPostUrl, group_name: payload.groupName ?? (mobileSnapshot ? existing.data?.group_name ?? null : null), author_name: payload.authorName ?? (mobileSnapshot ? existing.data?.author_name ?? null : null), published_at: payload.publishedAt ?? (mobileSnapshot ? existing.data?.published_at ?? null : null), collected_at: payload.collectedAt, metadata: { ...previous, source: "collector", postId: identity.postId ?? previous.postId ?? null, firstImportedAt: typeof previous.firstImportedAt === "string" ? previous.firstImportedAt : payload.collectedAt, imageCount: mobileSnapshot ? Math.max(typeof previous.imageCount === "number" ? previous.imageCount : 0, payload.imageUrls.length) : payload.imageUrls.length, ...(mobileSnapshot ? { androidSnapshot: true } : {}), ...(mobileSaleConfirmed ? { androidSaleConfirmed: true, ...(previous.listingIntent === undefined || previous.listingIntent === null || previous.listingIntent === "UNKNOWN" ? { listingIntent: "SELL_PROPERTY", intentSource: "ANDROID_TYPED_CLASSIFIER" } : {}) } : {}), workflowStatus: typeof previous.workflowStatus === "string" ? previous.workflowStatus : mobileSnapshot ? "review" : "new" } }, { onConflict: "source,source_post_url" });
  if (error) throw new Error("Nie udało się zapisać metadanych posta Facebooka.");
}

async function applyFilters(supabase: ReturnType<typeof createAdminClient>, listingId: string, payload: NormalizedFacebookImport): Promise<{ matchedFilters: string[]; rejectedFilters: Array<{ filterId: string; reasons: string[] }> }> {
  const matchedFilters: string[] = []; const rejectedFilters: Array<{ filterId: string; reasons: string[] }> = [];
  const text = payload.content ?? payload.title ?? "";
  const intent = resolveFacebookListingIntent(text, null, null);
  const propertyType = classifyFacebookPropertyType(text);
  const availability = classifyFacebookAvailability(text);
  const hardSourceReject = intent.intent !== "SELL_PROPERTY" || ["HOUSE", "LAND", "COMMERCIAL", "ROOM", "GARAGE"].includes(propertyType) || availability !== "ACTIVE";
  const filters = await getActiveSearchFiltersForSource("facebook");
  const evaluated = filters.map((filter) => {
    if (hardSourceReject) return { filter, decision: { bucket: "REJECTED" as const, reasons: [`facebook_source_${availability.toLowerCase()}`, `facebook_${propertyType.toLowerCase()}`], missingFields: [], hardRejectReasons: ["facebook_source_policy"] } };
    return { filter, decision: evaluateCanonicalListingDecision({ price: payload.price, area: payload.area, pricePerSqm: payload.pricePerSqm, rooms: payload.rooms, floor: null, city: null, district: null, title: payload.title ?? payload.content, description: payload.content, locationText: payload.location, buildingType: null, listingIntent: intent.intent }, filter) };
  });
  const aggregateBucket = evaluated.some(({ decision }) => decision.bucket === "MATCHED") ? "MATCHED" : evaluated.some(({ decision }) => decision.bucket === "REVIEW") ? "REVIEW" : "REJECTED";
  for (const { filter, decision } of evaluated) {
    await reconcileCanonicalListingDecision({ supabase, listingId, filterId: filter.id, decision: { ...decision, reasons: decision.bucket === "MATCHED" ? ["collector_import", ...decision.reasons] : decision.reasons }, lifecycleStatus: aggregateBucket === "MATCHED" ? "ACTIVE" : aggregateBucket, matchOrigin: "collector_import", matchedAt: payload.collectedAt });
    if (decision.bucket === "MATCHED") matchedFilters.push(filter.id);
    if (decision.bucket === "REJECTED") rejectedFilters.push({ filterId: filter.id, reasons: decision.hardRejectReasons });
  }
  return { matchedFilters, rejectedFilters };
}
function duplicateResult(listingId: string, payload: NormalizedFacebookImport): FacebookImportResult { return { status: "duplicate", listingId, matchedFilters: [], rejectedFilters: [], calculatedPricePerSqm: payload.pricePerSqm, missingFields: missingFields(payload) }; }
function missingFields(payload: NormalizedFacebookImport): string[] { return [["title", payload.title], ["price", payload.price], ["area", payload.area], ["rooms", payload.rooms], ["location", payload.location]].filter((entry): entry is [string, null] => entry[1] === null).map(([field]) => field); }
function payloadForStorage(payload: NormalizedFacebookImport): Record<string, unknown> { return { sourcePostUrl: payload.normalizedPostUrl, title: payload.title, groupName: payload.groupName, authorName: payload.authorName, publishedAt: payload.publishedAt, content: payload.content, price: payload.price, area: payload.area, rooms: payload.rooms, location: payload.location, imageUrls: payload.imageUrls, collectedAt: payload.collectedAt }; }
function stringOrNull(value: unknown): string | null { return typeof value === "string" && value.trim() ? value : null; }
function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }
export type { FacebookCollectorPayload };
