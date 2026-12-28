"use client";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FacebookWatcherListing } from "./types";
import { mobileImageAsset, visualCandidates, type PhotoFingerprint } from "./visual-reposts";
import { loadVisualReposts, type VisualCandidate } from "./load-visual-reposts";

export function useVisualReposts(raw: FacebookWatcherListing[], priorityIds: readonly string[] = []) {
  const known = useRef(new Set<string>());
  const retryPending = useRef(false);
  const [cache, setCache] = useState<Record<string, PhotoFingerprint[]>>({});
  const [progress, setProgress] = useState("");
  const [canRetry, setCanRetry] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const signature = useMemo(() => {const priority=new Set(priorityIds);return JSON.stringify(visualCandidates(raw,true).map(r => ({
    id: r.listingId, assets: r.images.map(u => mobileImageAsset(u)?.hash ?? ""),
  })).sort((a, b) => Number(priority.has(b.id))-Number(priority.has(a.id))||a.id.localeCompare(b.id)));}, [raw,priorityIds]);
  useEffect(() => {
    const candidates = (JSON.parse(signature) as VisualCandidate[]).filter(c => !known.current.has(JSON.stringify(c)));
    if (!candidates.length) { retryPending.current = false; return; }
    const controller = new AbortController();
    void (async () => {
      retryPending.current = false;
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
        retryPending.current = result.unread > 0;
        setCanRetry(retryPending.current);
        setProgress(`Porównano zdjęcia ${result.completed - result.unread}/${result.completed} ofert. ${result.unread ? "Część zdjęć jest niedostępna. Możesz ponowić ich porównanie; pozostałe powtórki są zgrupowane." : "Dopasowane powtórki są zgrupowane z linkami do publikacji."}`);
      } catch {
        if (!controller.signal.aborted) {
          retryPending.current = true;
          setCanRetry(true);
          setProgress("Nie udało się dokończyć porównania zdjęć. Zachowano wszystkie oferty i wcześniejsze dopasowania.");
        }
      }
    })();
    return () => controller.abort();
  }, [signature, attempt]);
  // A refresh retries a finished incomplete pass, without interrupting an active one.
  useEffect(() => { if (retryPending.current) retry(); }, [raw, retry]);
  const listings = useMemo(() => raw.map(r => cache[r.listingId] ? { ...r, photoFingerprints: cache[r.listingId] } : r), [raw, cache]);
  return { listings, progress, canRetry, retry };
}
