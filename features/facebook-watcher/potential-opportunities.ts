import type { FacebookWatcherListing } from "./types";
import { qualifyBuildingType } from "../flip-finder/building-type-qualification.ts";
import { resolveFacebookListingIntent } from "./facebook-intent";
import { classifyFacebookAvailability, classifyFacebookPropertyType } from "./search-quality";

export const POTENTIAL_PRICE_PER_M2_LIMIT = 6100;

/** Review aid only: never changes canonical decisions, workflow or push eligibility. */
export function potentialOpportunityReasons(item: FacebookWatcherListing): string[] {
  if (item.workflowStatus === "rejected" || item.workflowStatus === "crm") return [];
  if (["STALE", "ARCHIVED", "REJECTED"].includes(item.lifecycleStatus ?? "") || item.archivedAt || item.freshness === "STALE") return [];
  if (["sold", "removed", "inactive", "archived", "rejected"].includes(item.status.toLowerCase())) return [];
  if (item.availability && item.availability !== "ACTIVE") return [];
  if (item.locationState === "OUTSIDE_SCOPE") return [];
  const text = [item.title, item.description].filter(Boolean).join("\n");
  if (classifyFacebookAvailability(text) !== "ACTIVE") return [];
  const intent = resolveFacebookListingIntent(text, null, null);
  if (intent.intent !== "UNKNOWN" && intent.intent !== "SELL_PROPERTY") return [];
  if (item.listingIntent && item.listingIntent !== "UNKNOWN" && item.listingIntent !== "SELL_PROPERTY") return [];
  if (item.searchIntent && !["UNKNOWN", "APARTMENT_FOR_SALE"].includes(item.searchIntent)) return [];
  if (intent.intent !== "SELL_PROPERTY" && item.listingIntent !== "SELL_PROPERTY" && item.searchIntent !== "APARTMENT_FOR_SALE") return [];
  const propertyType = classifyFacebookPropertyType(text);
  if (![undefined, "UNKNOWN", "APARTMENT"].includes(item.propertyType) || !["UNKNOWN", "APARTMENT"].includes(propertyType)) return [];
  const price = item.price, area = item.area;
  if (price === null || area === null || !Number.isFinite(price) || !Number.isFinite(area) || price < 10000 || area <= 0) return [];
  const ppm = price / area;
  if (ppm < 500 || ppm >= POTENTIAL_PRICE_PER_M2_LIMIT) return [];
  const building = qualifyBuildingType({ structuredValue: null, title: item.title, description: item.description }, ["blok"]);
  if (building.status === "rejected") return [];
  const reasons: string[] = [];
  if (!item.description?.trim()) reasons.push("Brak treści posta");
  else if (/(?:\.\.\.|…)\s*(?:więcej|zobacz więcej|see more)?\s*$/iu.test(item.description)) reasons.push("Treść posta może być ucięta");
  if (!item.city || item.locationState === "MISSING" || item.locationState === "AMBIGUOUS") reasons.push("Lokalizacja do sprawdzenia");
  if (item.rooms === null) reasons.push("Brak liczby pokoi");
  if (building.status === "needs_verification") reasons.push("Typ budynku do sprawdzenia w źródle");
  if (item.priceQuality && !["VERIFIED", "LIKELY"].includes(item.priceQuality.status)) reasons.push("Cena do sprawdzenia w źródle");
  if (intent.conflict) reasons.push("Niejednoznaczny cel ogłoszenia");
  return reasons;
}
