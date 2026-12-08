import { readFingerprints, type PhotoFingerprint } from "./visual-reposts";

export type VisualCandidate = { id: string; assets: string[] };
/** A missing photo or failed batch must not prevent later offers being compared. */
export async function loadVisualReposts(
  candidates: VisualCandidate[],
  signal: AbortSignal,
  onBatch: (results: Record<string, PhotoFingerprint[]>, completed: number) => void,
  fetchPhotos: typeof fetch = fetch,
) {
  let unread = 0;
  for (let i = 0; i < candidates.length; i += 4) {
    const batch = candidates.slice(i, i + 4);
    const results: Record<string, PhotoFingerprint[]> = {};
    // Retry only unresolved cards, once. Successful cards are never downloaded twice.
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      const missing = batch.filter(c => !results[c.id]?.length);
      if (!missing.length) break;
      try {
        const response = await fetchPhotos("/api/facebook-watcher/duplicates/photos", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: missing.map(c => c.id) }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(65_000)]),
        });
        if (!response.ok) continue;
        const body = await response.json();
        signal.throwIfAborted();
        if (!Array.isArray(body?.results)) continue;
        for (const entry of body.results) {
          const candidate = missing.find(c => c.id === entry?.listingId);
          if (!candidate) continue;
          const fingerprints = readFingerprints(entry.fingerprints).filter(f => candidate.assets.includes(f.assetHash));
          if (fingerprints.length) results[candidate.id] = fingerprints;
        }
      } catch {
        signal.throwIfAborted();
        // A temporary network error, timeout or malformed response affects this batch only.
      }
    }
    signal.throwIfAborted();
    unread += batch.filter(c => !results[c.id]?.length).length;
    onBatch(results, i + batch.length);
  }
  return { completed: candidates.length, unread };
}
