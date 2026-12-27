import type { FacebookWatcherListing, FacebookWorkflowStatus } from "./types";
import { potentialOpportunityReasons } from "./potential-opportunities";

export type FacebookInboxTab = FacebookWorkflowStatus | "all" | "potential";

export type FacebookInboxSort = "newest" | "opportunity" | "flip" | "price_per_sqm" | "price" | "profit";
export type FacebookInboxFilters = {
  query: string; neighborhood: string; district: string; group: string;
  maxPrice: number | null; maxPricePerSqm: number | null; rooms: number | null;
  minFlipScore: number | null; minOpportunityScore: number | null;
  sellerType: "all" | "private" | "agency"; condition: "all" | "renovation" | "ready";
  publishedDays: number | null;
  minPrice?: number | null; minArea?: number | null; maxArea?: number | null;
  minFloor?: number | null; maxFloor?: number | null; minProfit?: number | null;
  roomOptions?: number[]; excludeGroundFloor?: boolean; excludeTopFloor?: boolean;
  marketType?: "all" | "primary" | "secondary";

};

export const EMPTY_FACEBOOK_INBOX_FILTERS: FacebookInboxFilters = { query: "", neighborhood: "", district: "", group: "", maxPrice: null, maxPricePerSqm: null, rooms: null, minFlipScore: null, minOpportunityScore: null, sellerType: "all", condition: "all", publishedDays: null, minPrice: null, minArea: null, maxArea: null, minFloor: null, maxFloor: null, minProfit: null, roomOptions: [], excludeGroundFloor: false, excludeTopFloor: false, marketType: "all" };

export function filterFacebookInbox(items: FacebookWatcherListing[], status: FacebookInboxTab, filters: FacebookInboxFilters, now = Date.now()): FacebookWatcherListing[] {
  const query = normalize(filters.query);
  return items.filter((item) => {
    if (status === "potential" ? potentialOpportunityReasons(item).length === 0 : status === "all" ? item.workflowStatus === "rejected" : item.workflowStatus !== status) return false;
    if (query && ![item.title, item.description, item.street, item.neighborhood, item.groupName].some((value) => normalize(value).includes(query))) return false;
    if (filters.neighborhood && normalize(item.neighborhood) !== normalize(filters.neighborhood)) return false;
    if (filters.district && normalize(item.district) !== normalize(filters.district)) return false;
    if (filters.group && normalize(item.groupName) !== normalize(filters.group)) return false;
    if (typeof filters.minPrice === "number" && item.price !== null && (item.price < filters.minPrice)) return false;
    if (typeof filters.minArea === "number" && item.area !== null && (item.area < filters.minArea)) return false;
    if (typeof filters.maxArea === "number" && item.area !== null && (item.area > filters.maxArea)) return false;
    if (typeof filters.minFloor === "number" && item.floor !== null && (item.floor < filters.minFloor)) return false;
    if (typeof filters.maxFloor === "number" && item.floor !== null && (item.floor > filters.maxFloor)) return false;
    if (typeof filters.minProfit === "number" && item.potentialProfit !== null && (item.potentialProfit < filters.minProfit)) return false;
    if (filters.roomOptions?.length && item.rooms !== null && !filters.roomOptions.includes(item.rooms)) return false;
    if (filters.excludeGroundFloor && item.floor === 0) return false;
    if (filters.excludeTopFloor && item.floor !== null && item.totalFloors !== null && item.floor >= item.totalFloors) return false;
    if (filters.marketType && filters.marketType !== "all" && item.marketType !== null && item.marketType !== filters.marketType) return false;
    if (filters.maxPrice !== null && item.price !== null && (item.price > filters.maxPrice)) return false;
    if (filters.maxPricePerSqm !== null && item.pricePerSqm !== null && item.pricePerSqm > filters.maxPricePerSqm) return false;
    if (filters.rooms !== null && item.rooms !== null && item.rooms !== filters.rooms) return false;
    if (filters.minFlipScore !== null && item.flipScore < filters.minFlipScore) return false;
    if (filters.minOpportunityScore !== null && item.opportunityScore < filters.minOpportunityScore) return false;
    if (filters.sellerType !== "all" && item.sellerType !== null && item.sellerType !== filters.sellerType) return false;
    if (filters.condition !== "all" && item.condition !== null && item.condition !== filters.condition) return false;
    if (filters.publishedDays !== null) {
      const date = Date.parse(item.publishedAt ?? item.importedAt);
      if (!Number.isFinite(date) || now - date > filters.publishedDays * 86_400_000) return false;
    }
    return true;
  });
}

export function sortFacebookInbox(items: FacebookWatcherListing[], sort: FacebookInboxSort): FacebookWatcherListing[] {
  return [...items].sort((left, right) => {
    let primary = 0;
    if (sort === "opportunity") primary = right.opportunityScore - left.opportunityScore;
    else if (sort === "flip") primary = right.flipScore - left.flipScore;
    else if (sort === "price_per_sqm") primary = ascendingNullable(left.pricePerSqm, right.pricePerSqm);
    else if (sort === "price") primary = ascendingNullable(left.price, right.price);
    else if (sort === "profit") primary = descendingNullable(left.potentialProfit, right.potentialProfit);
    else primary = timestamp(right.publishedAt ?? right.importedAt) - timestamp(left.publishedAt ?? left.importedAt);
    if (primary !== 0) return primary;
    const dateTie = timestamp(right.publishedAt ?? right.importedAt) - timestamp(left.publishedAt ?? left.importedAt);
    return dateTie !== 0 ? dateTie : left.listingId.localeCompare(right.listingId);
  });
}

export function opportunityLabel(score: number, priceSuspect = false): string | null {
  // A suspect/missing price must never be presented as an opportunity, however
  // high the (already-capped) numeric score is.
  if (priceSuspect) return "Do weryfikacji ceny";
  if (score >= 90) return "Wyjątkowa okazja";
  if (score >= 85) return "Bardzo dobra";
  if (score >= 75) return "Warta analizy";
  return null;
}

function normalize(value: string | null): string { return (value ?? "").normalize("NFC").trim().toLocaleLowerCase("pl-PL"); }
function timestamp(value: string): number { const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed : 0; }
function ascendingNullable(left: number | null, right: number | null): number { if (left === null) return 1; if (right === null) return -1; return left - right; }
function descendingNullable(left: number | null, right: number | null): number { if (left === null) return 1; if (right === null) return -1; return right - left; }
