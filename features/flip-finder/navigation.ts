/** Explicit origin keeps Deal Room returns scoped to Finder, including its selected filter. */
export function finderDealHref(listingId: string, filterId?: string) {
  const params = new URLSearchParams({ restoreFinder: "1" });
  if (filterId) params.set("activeFilter", filterId);
  return `/deals/${encodeURIComponent(listingId)}?${new URLSearchParams({ returnTo: `/flip-finder?${params}` })}`;
}

export function finderReturnHref(value: unknown): string {
  if (typeof value !== "string") return "/flip-finder";
  try {
    const url = new URL(value, "https://manager.invalid");
    if (!value.startsWith("/flip-finder?") || url.origin !== "https://manager.invalid" || url.pathname !== "/flip-finder") return "/flip-finder";
    const params = new URLSearchParams({ restoreFinder: "1" });
    const filter = url.searchParams.get("activeFilter");
    if (filter) params.set("activeFilter", filter);
    return `/flip-finder?${params}`;
  } catch { return "/flip-finder"; }
}

export { openModalHistory as openFinderPreviewHistory } from "../../lib/modal-history.ts";
