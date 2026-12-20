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

/** Android/browser Back consumes the preview entry before leaving the Finder route. */
export function openFinderPreviewHistory(onBack: () => void, target: Window = window) {
  const marker = globalThis.crypto.randomUUID();
  target.history.pushState({ ...target.history.state, finderPreview: marker }, "");
  const pop = () => {
    if (target.history.state?.finderPreview !== marker) onBack();
  };
  target.addEventListener("popstate", pop);
  return {
    close() {
      if (target.history.state?.finderPreview === marker) target.history.back();
      else onBack();
    },
    dispose() { target.removeEventListener("popstate", pop); },
  };
}
