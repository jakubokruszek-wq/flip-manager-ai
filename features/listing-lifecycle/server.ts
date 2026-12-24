import "server-only";
import { createFacebookWatcherAdminClient } from "@/features/facebook-watcher/supabase-admin";
import { DEFAULT_REVALIDATION_BATCH_SIZE } from "./availability";
import { probeAvailability } from "./probe";

type Row = Record<string, unknown>;
type Probe = Awaited<ReturnType<typeof probeAvailability>> & { listingId: string; source: string };

export async function getListingLifecycleDryRun(probeLimit = 0) {
  const supabase = createFacebookWatcherAdminClient();
  const now = new Date().toISOString();
  const [active, removed, total, candidates] = await Promise.all([
    supabase.from("listings").select("id", { count: "exact", head: true }).eq("status", "active"),
    supabase.from("listings").select("id", { count: "exact", head: true }).eq("status", "removed"),
    supabase.from("listings").select("id", { count: "exact", head: true }),
    supabase.from("listings").select("id,source,original_url,title,status,availability_miss_count,removed_at,last_seen_at,availability_next_check_at").eq("status", "active").or(`availability_next_check_at.is.null,availability_next_check_at.lte.${now}`).order("last_seen_at", { ascending: true }).limit(DEFAULT_REVALIDATION_BATCH_SIZE),
  ]);
  const error = active.error ?? removed.error ?? total.error ?? candidates.error;
  if (error) throw new Error(`Nie udało się przygotować lifecycle dry run: ${error.message}`);
  const selected = rows(candidates.data);
  const probes: Probe[] = [];
  for (const row of selected.slice(0, Math.max(0, Math.min(probeLimit, DEFAULT_REVALIDATION_BATCH_SIZE)))) probes.push(await probeListing(row));
  return {
    active: active.count ?? 0,
    removed: removed.count ?? 0,
    total: total.count ?? 0,
    needsRevalidation: selected.length,
    batchLimit: DEFAULT_REVALIDATION_BATCH_SIZE,
    probed: probes.length,
    wouldMarkRemoved: probes.filter((probe) => probe.result === "explicit_removed").length,
    temporaryFailures: probes.filter((probe) => probe.result === "temporary_failure").length,
    unchanged: probes.filter((probe) => probe.result !== "explicit_removed").length,
    probes,
  };
}

const COLUMNS = "id,source,original_url,title,status,lifecycle_status,availability_last_checked_at,availability_last_result";

export async function checkListingAvailability(listingId: string, force = false) {
  const supabase = createFacebookWatcherAdminClient();
  const { data: row, error } = await supabase.from("listings").select(COLUMNS).eq("id", listingId).maybeSingle();
  if (error) throw new Error("Nie udało się odczytać oferty do kontroli aktualności.");
  if (!row) return null;
  const checkedAt = new Date().toISOString();
  // Repeated clicks reuse a recent result; a batch never rechecks a removed offer.
  if (!force && typeof row.availability_last_checked_at === "string" && Date.parse(checkedAt) - Date.parse(row.availability_last_checked_at) < 300_000) {
    return { listingId, result: row.availability_last_result, checkedAt: row.availability_last_checked_at, cached: true, reason: row.source === "official_uml" && row.availability_last_result !== "available" ? "catalog_unconfirmed" : undefined };
  }
  const probe = await probeListing(row);
  const saved = await supabase.rpc("record_listing_availability", { p_listing: listingId, p_result: probe.result, p_http_status: probe.httpStatus, p_checked_at: checkedAt });
  if (saved.error) throw new Error("Nie udało się zapisać kontroli aktualności.");
  if (saved.data !== true) return { listingId, result: "ambiguous_missing", checkedAt, cached: false };
  return { listingId, result: probe.result, checkedAt, cached: false, ...(probe.reason ? { reason: probe.reason } : {}) };
}

/** Four probes in parallel fit the existing 60-second scheduler budget. */
export async function runListingLifecycleBatch() {
  const supabase = createFacebookWatcherAdminClient();
  const now = new Date().toISOString();
  const candidates = await supabase.from("listings").select("id,listing_filter_matches!inner(search_filter_id)")
    .eq("status", "active").in("lifecycle_status", ["ACTIVE", "REVIEW"])
    .or(`availability_next_check_at.is.null,availability_next_check_at.lte.${now}`)
    .order("availability_next_check_at", { ascending: true, nullsFirst: true }).order("last_seen_at", { ascending: false }).limit(4);
  if (candidates.error) throw new Error("Nie udało się pobrać ofert do kontroli aktualności.");
  const results = await Promise.all(rows(candidates.data).map(row => checkListingAvailability(String(row.id))));
  return { checked: results.filter(Boolean).length, available: results.filter(row => row?.result === "available").length, removed: results.filter(row => row?.result === "explicit_removed").length, unconfirmed: results.filter(row => row && !["available", "explicit_removed"].includes(String(row.result))).length };
}

async function probeListing(row: Row): Promise<Probe> {
  const listingId = string(row.id) ?? "";
  const source = string(row.source) ?? "";
  return { listingId, source, ...await probeAvailability({ source, url: string(row.original_url), title: string(row.title) }) };
}

function rows(value: unknown): Row[] { return Array.isArray(value) ? value.filter((item): item is Row => Boolean(item) && typeof item === "object" && !Array.isArray(item)) : []; }
function string(value: unknown): string | null { return typeof value === "string" && value.trim() ? value : null; }
