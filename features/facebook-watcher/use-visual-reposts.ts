"use client";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FacebookWatcherListing } from "./types";
import { mobileImageAsset, visualCandidates, type PhotoFingerprint } from "./visual-reposts";
import { loadVisualReposts, type VisualCandidate } from "./load-visual-reposts";

export function useVisualReposts(raw: FacebookWatcherListing[]) {
  const known = useRef(new Set<string>());
  const [cache, setCache] = useState<Record<string, PhotoFingerprint[]>>({});
  const [progress, setProgress] = useState("");
  const [canRetry, setCanRetry] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const signature = useMemo(() => JSON.stringify(visualCandidates(raw).map(r => ({
    id: r.listingId, assets: r.images.map(u => mobileImageAsset(u)?.hash ?? ""),
  })).sort((a, b) => a.id.localeCompare(b.id))), [raw]);
  useEffect(() => {
    const candidates = (JSON.parse(signature) as VisualCandidate[]).filter(c => !known.current.has(JSON.stringify(c)));
    if (!candidates.length) return;
    const controller = new AbortController();
    void (async () => {
      setCanRetry(false);
      setProgress(`Porównywanie zdjęć powtórek: 0/${candidates.length} ofert`);
      try {
        let pending: Record<string, PhotoFingerprint[]> = {};
        const result = await loadVisualReposts(candidates, controller.signal, (results, completed) => {
          pending = { ...pending, ...results };
          if (completed % 16 === 0 || completed === candidates.length) {
            const delta = pending;
            pending = {};
            for (const c of candidates) if (delta[c.id]?.length) known.current.add(JSON.stringify(c));
            if (Object.keys(delta).length) startTransition(() => setCache(previous => ({ ...previous, ...delta })));
          }
          setProgress(`Porównywanie zdjęć powtórek: ${completed}/${candidates.length} ofert`);
        });
        setCanRetry(result.unread > 0);
        setProgress(`Porównano zdjęcia ${result.completed - result.unread}/${result.completed} ofert. ${result.unread ? "Część zdjęć jest niedostępna. Możesz ponowić ich porównanie; pozostałe powtórki są zgrupowane." : "Dopasowane powtórki są zgrupowane z linkami do publikacji."}`);
      } catch {
        if (!controller.signal.aborted) {
          setCanRetry(true);
          setProgress("Nie udało się dokończyć porównania zdjęć. Zachowano wszystkie oferty i wcześniejsze dopasowania.");
        }
      }
    })();
    return () => controller.abort();
    // Refreshing unchanged offers retries unresolved photos; successful evidence is kept.
  }, [signature, raw, attempt]);
  const listings = useMemo(() => raw.map(r => cache[r.listingId] ? { ...r, photoFingerprints: cache[r.listingId] } : r), [raw, cache]);
  return { listings, progress, canRetry, retry };
}
