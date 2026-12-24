import { sourceDomainMatchesSource } from "../flip-finder/results.ts";
import { classifyAvailabilityResponse, type AvailabilityResult } from "./availability.ts";
import type { ListingSource } from "../flip-finder/index.ts";

export type ProbeInput = { source: string; url: string | null; title: string | null };
export type ProbeResult = { result: AvailabilityResult; httpStatus: number | null; reason?: "browser_verification" | "catalog_unconfirmed" };
const MAX_BYTES = 2_000_000;

/** No user-supplied URLs: use a persisted portal URL and validate every redirect. */
export function safeAvailabilityUrl(source: string, value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password || !sourceDomainMatchesSource(source as ListingSource, value)) return null;
    return url;
  } catch { return null; }
}

export async function probeAvailability(input: ProbeInput, fetcher: typeof fetch = fetch): Promise<ProbeResult> {
  let url = input.url ? safeAvailabilityUrl(input.source, input.url) : null;
  if (!url) return { result: "ambiguous_missing", httpStatus: null };
  const originalPath = url.pathname.replace(/\/$/, "");
  const signal = AbortSignal.timeout(12_000);
  try {
    for (let hop = 0; hop < 4; hop++) {
      const response: Response = await fetcher(url, { method: "GET", redirect: "manual", signal, headers: { accept: "text/html,application/xhtml+xml" }, cache: "no-store" });
      if (response.status >= 300 && response.status < 400) {
        const location: string | null = response.headers.get("location");
        await response.body?.cancel();
        url = location ? safeAvailabilityUrl(input.source, new URL(location, url).href) : null;
        if (!url) return { result: "temporary_failure", httpStatus: response.status };
        continue;
      }
      if (response.status >= 400) {
        await response.body?.cancel();
        return { result: classifyAvailabilityResponse({ source: input.source, status: response.status }), httpStatus: response.status };
      }
      // A landing/search/login redirect cannot confirm or remove this listing.
      if (url.pathname.replace(/\/$/, "") !== originalPath) {
        await response.body?.cancel();
        return { result: "ambiguous_missing", httpStatus: response.status };
      }
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_BYTES) return { result: "temporary_failure", httpStatus: response.status };
            chunks.push(value);
          }
        } finally { await reader.cancel(); }
      }
      const body = Buffer.concat(chunks).toString("utf8");
      const result = classifyAvailabilityResponse({ source: input.source, status: response.status, body, expectedTitle: input.title ?? undefined });
      const browserGate = /enable javascript to view the page content|support id is|testing whether you are a human|captcha|human verification/i.test(body);
      return { result, httpStatus: response.status, ...(browserGate && result !== "available" ? { reason: "browser_verification" as const } : input.source === "official_uml" && result === "ambiguous_missing" ? { reason: "catalog_unconfirmed" as const } : {}) };
    }
  } catch { return { result: "temporary_failure", httpStatus: null }; }
  return { result: "temporary_failure", httpStatus: null };
}
