import type { PropertyListingResult } from "@/features/properties/types/property";
import { dedupeLocationText } from "./display-format.ts";
import type { OpportunityPriority, OpportunityConfidence } from "./opportunity-score";
import type { UnderwritingResult } from "./underwriting";
import type { CanonicalVisibilityDebug, FinderStatus } from "./canonical-visibility";
import { formatPublicationLabel } from "./publication-date";
import type { BuildingQualification } from "./building-type-qualification";

export type ResultSort =
  | "newest"
  | "price_asc"
  | "price_per_sqm_asc"
  | "biggest_price_drop"
  | "opportunity"
  | "profit"
  | "roi"
  | "discount";

export type CompletedScanWindow = {
  startedAt: string;
  finishedAt: string;
};

export type ResultStatusInput = {
  firstMatchedAt: string;
  previousPrice: number | null;
  currentPrice: number | null;
};

export type FilterResult = PropertyListingResult & {
  availabilityResult?: "available" | "explicit_removed" | "ambiguous_missing" | "temporary_failure" | null;
  availabilityCheckedAt?: string | null;
  sourcePostUrl?: string | null;
  canonicalDecisionDebug?: CanonicalVisibilityDebug;
  canonicalConsistencyMismatch?: boolean;
  finderStatus?: FinderStatus;
  opportunityScore?: number | null;
  opportunityPriority?: OpportunityPriority | null;
  economicsConfidence?: OpportunityConfidence | null;
  arvConfidence?: OpportunityConfidence | null;
  dataConfidence?: OpportunityConfidence | null;
  compCount?: number;
  conservativeArv?: number | null;
  expectedArv?: number | null;
  optimisticArv?: number | null;
  grossSpread?: number | null;
  estimatedRenovationCost?: number | null;
  estimatedProfit?: number | null;
  estimatedRoi?: number | null;
  marketDiscountPct?: number | null;
  opportunityMissingFields?: string[];
  sourceConflict?: boolean;
  underwriting?: UnderwritingResult | null;
  /** Most recent source-reported publication (a portal refresh); publishedAt stays the earliest known. */
  latestPublishedAt?: string | null;
  publicationAgeDays?: number | null;
  /** Older than FINDER_OLDER_LISTING_DAYS: shown with a badge, never hidden for that reason alone. */
  isOlderListing?: boolean;
  lastVerifiedDaysAgo?: number | null;
  /** No scan has confirmed the listing on its source recently ("aktualność niepotwierdzona"). */
  verificationStale?: boolean;
  buildingQualification?: BuildingQualification;
  /** Operator-confirmed building type, when present. */
  buildingTypeConfirmedByOperator?: string | null;
  finderSection?: "MATCHED" | "REVIEW" | "BUILDING_VERIFICATION" | "EXCLUDED";
};

/** Returns the canonical host family expected for a persisted source. */
export function sourceDomainMatchesSource(
  source: FilterResult["source"],
  originalUrl: string | null | undefined,
): boolean {
  if (!originalUrl) return false;

  try {
    const hostname = new URL(originalUrl).hostname.toLocaleLowerCase("en-US");
    const domains: Record<FilterResult["source"], string[]> = {
      facebook: ["facebook.com", "fb.com"],
      olx: ["olx.pl"],
      otodom: ["otodom.pl"],
      morizon: ["morizon.pl"],
      gratka: ["gratka.pl"],
      nieruchomosci_online: ["nieruchomosci-online.pl"],
      domiporta: ["domiporta.pl"],
      sprzedajemy: ["sprzedajemy.pl"],
      adresowo: ["adresowo.pl"],
      oferty_net: ["oferty.net"],
      szybko: ["szybko.pl"],
      bezposrednio: ["bezposrednio.net.pl"],
      domy: ["domy.pl"],
      allegro_lokalnie: ["allegrolokalnie.pl"],
      official_cooperative: ["smdabrowa.pl", "smteofilow.com.pl", "smtl.pl", "chojny.lodz.pl", "srodmiescie.lodz.pl", "karolew.eu", "smlodz.pl", "retkiniapoludnie.pl", "smrw.pl", "smdmlodz.pl"],
      official_uml: ["uml.lodz.pl", "bip.uml.lodz.pl"],
      official_auction: ["licytacje.komornik.pl", "gov.pl"],
    };
    return domains[source].some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

export function sourceLabelForResult(source: FilterResult["source"]): string {
  return ({
    otodom: "Otodom", olx: "OLX", morizon: "Morizon", facebook: "Facebook",
    gratka: "Gratka", nieruchomosci_online: "Nieruchomosci-online.pl", domiporta: "Domiporta",
    sprzedajemy: "Sprzedajemy.pl", adresowo: "Adresowo.pl", oferty_net: "Oferty.net",
    szybko: "Szybko.pl", bezposrednio: "Bezposrednio.net.pl", domy: "Domy.pl", allegro_lokalnie: "Allegro Lokalnie",
    official_cooperative: "Spółdzielnie Łódź", official_uml: "UMŁ/BIP Łódź", official_auction: "Licytacje i syndycy",
  } satisfies Record<FilterResult["source"], string>)[source];
}

export function filterResultsByText(results: FilterResult[], query: string): FilterResult[] {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) {
    return results;
  }

  return results.filter((result) =>
    [
      result.title,
      result.address,
      result.district,
      result.city,
      result.description,
      result.source,
    ]
      .filter((value): value is string => typeof value === "string")
      .some((value) => normalizeSearchText(value).includes(normalizedQuery)),
  );
}

function normalizeSearchText(value: string): string {
  return value.normalize("NFC").trim().toLocaleLowerCase("pl-PL");
}

export function filterMatchesForFilter<T extends { searchFilterId: string }>(
  matches: T[],
  filterId: string,
): T[] {
  return matches.filter((match) => match.searchFilterId === filterId);
}

export function isFilterMissing<T>(filter: T | null): filter is null {
  return filter === null;
}

type SortableResult = Pick<
  FilterResult,
  | "publishedAt"
  | "lastSeenAt"
  | "price"
  | "pricePerSqm"
  | "priceDropAmount"
  | "opportunityScore"
  | "estimatedProfit"
  | "estimatedRoi"
  | "marketDiscountPct"
  | "dataConfidence"
>;

export function isNewMatch(
  firstMatchedAt: string,
  latestCompletedScan: CompletedScanWindow | null,
): boolean {
  if (!latestCompletedScan) {
    return false;
  }

  const matchedAt = Date.parse(firstMatchedAt);
  const startedAt = Date.parse(latestCompletedScan.startedAt);
  const finishedAt = Date.parse(latestCompletedScan.finishedAt);

  if (
    Number.isNaN(matchedAt) ||
    Number.isNaN(startedAt) ||
    Number.isNaN(finishedAt) ||
    finishedAt < startedAt
  ) {
    return false;
  }

  return matchedAt >= startedAt && matchedAt <= finishedAt;
}

export function resultStatus(
  input: ResultStatusInput,
  latestCompletedScan: CompletedScanWindow | null,
): { isNew: boolean; hasPriceDrop: boolean; priceDropAmount: number | null } {
  const isNew = isNewMatch(input.firstMatchedAt, latestCompletedScan);

  if (
    input.previousPrice !== null &&
    input.currentPrice !== null &&
    input.currentPrice < input.previousPrice
  ) {
    return {
      isNew,
      hasPriceDrop: true,
      priceDropAmount: input.previousPrice - input.currentPrice,
    };
  }

  return {
    isNew,
    hasPriceDrop: false,
    priceDropAmount: null,
  };
}

export function parseResultSort(value: string | null): ResultSort {
  return value === "price_asc" ||
    value === "price_per_sqm_asc" ||
    value === "biggest_price_drop" ||
    value === "opportunity" ||
    value === "profit" ||
    value === "roi" ||
    value === "discount"
    ? value
    : "newest";
}

export function sortResults<T extends SortableResult>(items: T[], sort: ResultSort): T[] {
  return items.map((item, index) => ({ item, index })).sort((leftEntry, rightEntry) => {
    const left = leftEntry.item;
    const right = rightEntry.item;
    let comparison = 0;
    if (sort === "price_asc") {
      comparison = positiveNumericSort(left.price, right.price);
    } else if (sort === "price_per_sqm_asc") {
      comparison = positiveNumericSort(left.pricePerSqm, right.pricePerSqm);
    } else if (sort === "biggest_price_drop") {
      comparison = descendingNumericSort(left.priceDropAmount, right.priceDropAmount);
    } else if (sort === "opportunity") {
      comparison = descendingNumericSort(left.opportunityScore ?? null, right.opportunityScore ?? null);
    } else if (sort === "profit") {
      comparison = descendingNumericSort(left.estimatedProfit ?? null, right.estimatedProfit ?? null);
    } else if (sort === "roi") {
      comparison = descendingNumericSort(left.estimatedRoi ?? null, right.estimatedRoi ?? null);
    } else if (sort === "discount") {
      comparison = descendingNumericSort(left.marketDiscountPct ?? null, right.marketDiscountPct ?? null);
    } else {
      comparison = publicationSort(left, right);
    }
    if (comparison) return comparison;
    if (sort === "opportunity") {
      comparison = descendingNumericSort(left.estimatedProfit ?? null, right.estimatedProfit ?? null);
      if (comparison) return comparison;
      comparison = confidenceSort(left.dataConfidence ?? null, right.dataConfidence ?? null);
      if (comparison) return comparison;
      comparison = publicationSort(left, right);
    }
    return comparison || leftEntry.index - rightEntry.index;
  }).map(({ item }) => item);
}

export function publicationLabel(value: string | null | undefined): string {
  return formatPublicationLabel(value);
}

export function firstSeenLabel(value: string | null | undefined): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "Znaleziono: brak danych";
  return `Znaleziono: ${new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))}`;
}

export function resultLocation(
  address: string | null,
  district: string | null,
  city: string | null,
): string | null {
  const values = [address, district, city].filter(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );

  return dedupeLocationText(values.join(", "));
}

export function displayMetric(value: number | null, unit: string): string | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? `${new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 }).format(value)} ${unit}`
    : null;
}

/**
 * The single canonical price-per-m² value every Finder card (MATCHED, REVIEW,
 * REJECTED) reads — never recomputed independently per component. Prefers an
 * explicit, sane stored value; otherwise derives it from price/area, and only
 * when both are valid positive numbers (never divides by a missing, zero, or
 * negative area). A price outside a plausible range for a residential
 * listing (this rules out corrupted/placeholder values, not real outliers)
 * is treated as unusable for a per-m² figure entirely.
 */
export function reliablePricePerSqm(
  storedValue: number | null,
  price: number | null,
  area: number | null,
): number | null {
  if (price !== null && (!Number.isFinite(price) || price < 20_000 || price > 100_000_000)) return null;
  if (storedValue !== null && Number.isFinite(storedValue) && storedValue > 0) {
    return storedValue;
  }

  return price !== null && area !== null && Number.isFinite(area) && price > 0 && area > 0 ? price / area : null;
}

function positiveNumericSort(left: number | null, right: number | null): number {
  if (!isPositiveFiniteNumber(left)) {
    return isPositiveFiniteNumber(right) ? 1 : 0;
  }

  if (!isPositiveFiniteNumber(right)) {
    return -1;
  }

  return left - right;
}

function publicationSort(left: SortableResult, right: SortableResult): number {
  const leftPublished = nullableTimestamp(left.publishedAt);
  const rightPublished = nullableTimestamp(right.publishedAt);
  if (leftPublished === null) {
    return rightPublished === null ? timestamp(right.lastSeenAt) - timestamp(left.lastSeenAt) : 1;
  }
  if (rightPublished === null) return -1;
  return rightPublished - leftPublished;
}

function descendingNumericSort(left: number | null, right: number | null): number {
  if (!isFiniteNumber(left)) {
    return isFiniteNumber(right) ? 1 : 0;
  }

  if (!isFiniteNumber(right)) {
    return -1;
  }

  return right - left;
}

function confidenceSort(left: "HIGH" | "MEDIUM" | "LOW" | null, right: "HIGH" | "MEDIUM" | "LOW" | null): number {
  const values = { HIGH: 3, MEDIUM: 2, LOW: 1 } as const;
  return (values[right ?? "LOW"] ?? 0) - (values[left ?? "LOW"] ?? 0);
}

function isFiniteNumber(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPositiveFiniteNumber(value: number | null): value is number {
  return isFiniteNumber(value) && value > 0;
}

function nullableTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}
