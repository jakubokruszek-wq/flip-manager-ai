import type { PropertyFinderSource, PropertyListing, PropertyListingStatus, PropertyMarketType } from "@/features/properties/types/property";

export const LISTING_SOURCES = [
  "otodom", "olx", "morizon", "facebook", "gratka", "nieruchomosci_online",
  "domiporta", "sprzedajemy", "adresowo", "oferty_net", "szybko", "bezposrednio",
  "domy", "allegro_lokalnie", "official_cooperative", "official_uml", "official_auction",
] as const satisfies readonly ListingSource[];

export type ListingSource = PropertyFinderSource;

export const ACTIVE_SCAN_SOURCES = [
  "otodom", "olx", "morizon",
] as const satisfies readonly ListingSource[];

export type ActiveScanSource = (typeof ACTIVE_SCAN_SOURCES)[number];

export function isActiveScanSource(value: string): value is ActiveScanSource {
  return ACTIVE_SCAN_SOURCES.some((source) => source === value);
}

export const LISTING_STATUSES = ["active", "removed", "sold", "watched"] as const;

export type ListingStatus = PropertyListingStatus;

export const SOURCE_SCAN_STATUSES = ["running", "completed", "failed", "partial"] as const;

export type SourceScanStatus = (typeof SOURCE_SCAN_STATUSES)[number];

export const MARKET_TYPES = ["primary", "secondary"] as const;

export type MarketType = PropertyMarketType;

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type Listing = PropertyListing;

export type ListingSnapshot = {
  id: string;
  listingId: string;
  capturedAt: string;
  price: number | null;
  title: string | null;
  description: string | null;
  images: string[];
  status: ListingStatus;
  rawData: JsonValue;
};

export type SourceScan = {
  id: string;
  searchFilterId: string;
  source: ListingSource;
  startedAt: string;
  finishedAt: string | null;
  status: SourceScanStatus;
  listingsFound: number;
  listingsCreated: number;
  listingsUpdated: number;
  scannedCount: number;
  matchedCount: number;
  newCount: number;
  priceDropCount: number;
  warnings: JsonValue[];
  errorMessage: string | null;
  filterSnapshot: JsonValue;
};

export type SearchFilter = {
  id: string;
  name: string;
  sources: ListingSource[];
  city: string | null;
  districts: string[];
  priceMin: number | null;
  priceMax: number | null;
  areaMin: number | null;
  areaMax: number | null;
  rooms: number[];
  floorMin: number | null;
  floorMax: number | null;
  excludeGroundFloor: boolean;
  excludeTopFloor: boolean;
  /** Only a known construction year >= this satisfies the criterion; a known year below it excludes the listing, an unknown year routes it to review. Optional (absent means the same as null/unset) so every existing SearchFilter literal across the codebase -- most of them Facebook Watcher test/production fixtures unrelated to this criterion -- stays valid without being touched. */
  yearBuiltMin?: number | null;
  buildingTypes: string[];
  ownershipTypes: string[];
  marketType: MarketType | null;
  privateOnly: boolean;
  minPricePerSqm?: number | null;
  maxPricePerSqm: number | null;
  requiredKeywords: string[];
  excludedKeywords: string[];
  minFlipScore: number | null;
  minEstimatedProfit: number | null;
  maxEstimatedRenovationCost: number | null;
  scanIntervalMinutes: number;
  /** Finder-only cadence; the legacy field remains the global Facebook Watcher setting. */
  finderScanIntervalMinutes?: number;
  /**
   * Separate OLX cadence (24/48/72 h). null when the column is not readable
   * yet (migration not applied): no automatic OLX job is queued then.
   */
  finderOlxScanIntervalMinutes?: number | null;
  /** OLX start time HH:mm (Europe/Warsaw, 5-minute steps); null when not readable yet. */
  finderOlxStartTime?: string | null;
  isActive: boolean;
  lastScannedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ListingFilterMatch = {
  listingId: string;
  searchFilterId: string;
  firstMatchedAt: string;
  lastMatchedAt: string;
  matchScore: number | null;
  matchReasons: JsonValue[];
  isCurrentMatch: boolean;
  matchOrigin?: "scan" | "filter_recalculation" | "collector_import";
  sourceScanId?: string | null;
};

export interface ListingSearchAdapter<TSearchParameters = unknown> {
  readonly source: ListingSource;
  toSearchParameters(filter: SearchFilter): TSearchParameters;
}
