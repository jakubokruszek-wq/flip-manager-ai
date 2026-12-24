import type { FilterResult } from "@/features/flip-finder/results";
import type { PushPayload } from "./types";

export type FinderPushPreferences = {
  filterIds: string[];
  dailyLimit: number;
  priceDrops: boolean;
  dropPercent: number;
  notificationRule: "top" | "block_6100";
};
export const DEFAULT_FINDER_PUSH = { dailyLimit: 3, priceDrops: true, dropPercent: 5, notificationRule: "top" } as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function parseFinderPushPreferences(value: unknown): FinderPushPreferences {
  if (!value || typeof value !== "object") throw new Error("Wybierz filtr Findera.");
  const v = value as Record<string, unknown>;
  const filterIds = Array.isArray(v.filterIds) ? [...new Set(v.filterIds.filter((id): id is string => typeof id === "string" && uuid.test(id)))] : [];
  if (!filterIds.length || filterIds.length > 5 || !Array.isArray(v.filterIds) || filterIds.length !== v.filterIds.length) throw new Error("Wybierz od 1 do 5 różnych filtrów Findera.");
  const dailyLimit = v.dailyLimit ?? DEFAULT_FINDER_PUSH.dailyLimit;
  const dropPercent = v.dropPercent ?? DEFAULT_FINDER_PUSH.dropPercent;
  if (!Number.isInteger(dailyLimit) || Number(dailyLimit) < 1 || Number(dailyLimit) > 10) throw new Error("Limit dzienny: od 1 do 10.");
  if (typeof dropPercent !== "number" || !Number.isFinite(dropPercent) || dropPercent < 1 || dropPercent > 50) throw new Error("Istotna obniżka: od 1% do 50%.");
  if (v.priceDrops !== undefined && typeof v.priceDrops !== "boolean") throw new Error("Nieprawidłowe ustawienie obniżek.");
  const notificationRule=v.notificationRule??"top";
  if(notificationRule!=="top"&&notificationRule!=="block_6100")throw new Error("Nieprawidłowe ustawienie reguły powiadomień.");
  return { notificationRule, filterIds, dailyLimit: Number(dailyLimit), priceDrops: v.priceDrops !== false, dropPercent };
}

export type FinderTopCandidate = { row: FilterResult; filterId: string; aliases: string[] };
/** Use the current canonical Finder assessment, never a separate stored/raw score. */
export function finderTopCandidates(rows: readonly FilterResult[], filterId: string): FinderTopCandidate[] {
  return rows.filter(r => r.decisionBucket === "MATCHED" && r.isActive && r.opportunityPriority === "TOP"
    && r.manualDecision !== "REJECTED" && !["STALE", "ARCHIVED", "REJECTED"].includes(r.lifecycleStatus ?? "")
    && !r.sourceConflict && !r.verificationStale && positive(r.price) && positive(r.area)
    && positive(r.estimatedProfit) && (r.estimatedRoi ?? 0) >= 10 && positive(r.marketDiscountPct)
    && ["HIGH", "MEDIUM"].includes(r.economicsConfidence ?? "")
    && ["HIGH", "MEDIUM"].includes(r.dataConfidence ?? "")
    && ["HIGH", "MEDIUM"].includes(r.arvConfidence ?? "") && (r.compCount ?? 0) >= 3)
    .map(row => ({ row, filterId, aliases: [...new Set([
      `listing:${row.id}`, ...(row.linkedListings ?? []).map(member => `listing:${member.id}`),
      ...(row.identityGroupId ? [`group:${row.identityGroupId}`] : []),
    ])].sort().slice(0, 100) }))
    .sort((a, b) => (b.row.opportunityScore ?? 0) - (a.row.opportunityScore ?? 0) || (b.row.estimatedProfit ?? 0) - (a.row.estimatedProfit ?? 0) || a.row.id.localeCompare(b.row.id));
}

export function finderTopPayload(candidate: FinderTopCandidate, eventId: string, kind: string): PushPayload {
  const r = candidate.row, place = r.district || r.city || "Finder";
  return {
    title: `${kind === "drop" ? "📉 Obniżka TOP" : "🔥 TOP okazja"} • ${place}`.slice(0, 100),
    body: `${Math.round(r.price!).toLocaleString("pl-PL")} zł • ${r.area} m² • Ocena ${Math.round(r.opportunityScore ?? 0)}/100 • Szac. ROI ${Math.round(r.estimatedRoi ?? 0)}%`,
    icon: "/icons/flip-manager-192.png", badge: "/icons/notification-badge.png", tag: `finder-top:${eventId}`,
    data: { listingId: r.id, url: `/flip-finder?activeFilter=${encodeURIComponent(candidate.filterId)}&listing=${encodeURIComponent(r.id)}`, eventType: "finder_top" },
  };
}
function positive(v: unknown): v is number { return typeof v === "number" && Number.isFinite(v) && v > 0; }
