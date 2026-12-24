"use client";

import Image from "next/image";
import { finderDealHref, openFinderPreviewHistory } from "@/features/flip-finder/navigation";
import Link from "next/link";
import { ListingAvailability } from "./listing-availability";
import {HistoryCleanup} from "./history-cleanup";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { BedDouble, BrainCircuit, Clock3, ExternalLink, MapPin, Plus, SlidersHorizontal, Trash2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatListingDescription } from "@/lib/listing-description";
import { cleanDisplayText, dedupeLocationText, friendlyMissingFields } from "@/features/flip-finder/display-format";
import { describeRejectionReason } from "@/features/flip-finder/rejection-reasons";
import { analyzeProperty } from "@/features/ai-analysis/analyze-property";
import { calculateFlipScore } from "@/features/flip-score/calculate-flip-score";
import { MarketIntelligencePanel } from "@/features/market-intelligence/market-intelligence-panel";
import type { MarketIntelligence } from "@/features/market-intelligence/types";
import { RenovationVisualizer } from "@/features/renovation-visualizer/renovation-visualizer";
import { getPurchaseRecommendation } from "@/features/purchase-recommendation/recommendation";
import {
  filterResultsByText,
  firstSeenLabel,
  parseResultSort,
  publicationLabel,
  resultLocation,
  sortResults,
  type FilterResult,
  type ResultSort,
} from "@/features/flip-finder/results";
import { priorityLabel } from "@/features/flip-finder/opportunity-score";
import { calculateResultUnderwriting, loadUnderwritingSettings } from "@/features/flip-finder/components/underwriting-panel";
import { DEFAULT_UNDERWRITING_SETTINGS } from "@/features/flip-finder/underwriting";
import { activeSourcesSummary, latestActiveScansText, sourceLabel } from "@/features/flip-finder/source-summary";
import { activeFilterSources } from "@/features/flip-finder/source-availability";
import { countFinderResultsBySource } from "@/features/flip-finder/source-result-counts";
import { LISTING_SOURCES, type SearchFilter } from "@/features/flip-finder";
import type { SearchFilterScan } from "@/features/flip-finder/search-filter-contract";
import { shouldShowGenericStatusBadge } from "@/features/flip-finder/listing-card-variant";
import { resolveListingUrl } from "@/features/listing-url";
import { formatListingAge, matchesPublicationAgeFilter, parsePublicationAgeFilter, type PublicationAgeFilter } from "@/features/flip-finder/publication-date";
import { buildingQualificationLabel } from "@/features/flip-finder/building-type-qualification";

type ExcludedResult = {
  id: string;
  title: string | null;
  price: number | null;
  area: number | null;
  district: string | null;
  source: FilterResult["source"] | null;
  originalUrl: string | null;
  publishedAt: string | null;
  lastSeenAt: string | null;
  code: string;
  label: string;
};

type ResultsResponse = {
  filter: SearchFilter;
  results: FilterResult[];
  reviewResults?: FilterResult[];
  buildingVerificationResults?: FilterResult[];
  excludedResults?: ExcludedResult[];
  archivedResults?: FilterResult[];
  archive?: { offset: number; limit: number; total: number; hasMore: boolean } | null;
  counts?: { active: number; review: number; buildingVerification?: number; excluded?: number; archived: number };
  total: number;
  newMatches: number;
  lastScan: SearchFilterScan | null;
  sourceScans: SearchFilterScan[];
  identityFeatures?: { automaticEvidenceAvailable: boolean; manualReviewAvailable: boolean; buildingConfirmationAvailable?: boolean };
  diagnostics?: { durationMs: number; queryCount: number; membershipRowsRead: number };
};

type PriceHistoryResponse = {
  listingId: string;
  currentPrice: number | null;
  history: Array<{ price: number | null; capturedAt: string }>;
};

/** A request the server does not answer within this time is reported as an error, never as an empty Finder. */
const RESULTS_TIMEOUT_MS = 30_000;
const ARCHIVE_PAGE_SIZE = 30;


class FinderLoadError extends Error {
  readonly detail: string | null;
  constructor(message: string, detail: string | null) {
    super(message);
    this.detail = detail;
  }
}

async function fetchFinderJson(url: string, fallback: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), RESULTS_TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    const payload: unknown = await readJson(response);
    if (!response.ok) {
      const detail = payload !== null && typeof payload === "object" && "detail" in payload && typeof payload.detail === "string" ? payload.detail : null;
      throw new FinderLoadError(`${readMessage(payload, fallback)} (HTTP ${response.status})`, detail);
    }
    return payload;
  } catch (reason) {
    if (reason instanceof FinderLoadError) throw reason;
    if (reason instanceof DOMException && reason.name === "AbortError") throw new FinderLoadError(`${fallback} Serwer nie odpowiedział w ciągu ${RESULTS_TIMEOUT_MS / 1000} s.`, null);
    throw new FinderLoadError(`${fallback} Brak połączenia z serwerem.`, reason instanceof Error ? reason.message : null);
  } finally {
    window.clearTimeout(timeout);
  }
}

export const InlineFilterResults = memo(function InlineFilterResults({ filterId, deepLinkListingId = null }: { filterId: string; deepLinkListingId?: string | null }) {
  const [data, setData] = useState<ResultsResponse | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ResultSort>("opportunity");
  const [source, setSource] = useState<FilterResult["source"] | null>(null);
  const [ageFilter, setAgeFilter] = useState<PublicationAgeFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archive, setArchive] = useState<{ results: FilterResult[]; total: number; hasMore: boolean; nextOffset: number } | null>(null);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [historyMessage, setHistoryMessage] = useState<string | null>(null);
  const [historyDeleteOpen, setHistoryDeleteOpen] = useState(false);
  const [error, setError] = useState<{ message: string; detail: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [underwritingSettings, setUnderwritingSettings] = useState(DEFAULT_UNDERWRITING_SETTINGS);

  const viewKey = `${filterId}:${deepLinkListingId ?? ""}`;
  const [loadedViewKey, setLoadedViewKey] = useState<string | null>(null);
  const viewLoaded = loadedViewKey === viewKey;
  const restoredPosition = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (deepLinkListingId) {
        // A notification's exact offer must remain visible even if the previous
        // browsing query/source/age selection would hide it. Keep saved browsing
        // settings intact so returning to the list restores them.
        setQuery(""); setSource(null); setAgeFilter("all");
        setLoadedViewKey(viewKey);
        return;
      }
      try {
        const saved = JSON.parse(sessionStorage.getItem(`finder-view:${filterId}`) || "null");
        if (saved && typeof saved === "object") {
          if (typeof saved.query === "string") setQuery(saved.query);
          setSort(parseResultSort(typeof saved.sort === "string" ? saved.sort : null));
          if (LISTING_SOURCES.includes(saved.source)) setSource(saved.source);
          setAgeFilter(parsePublicationAgeFilter(saved.ageFilter));
          setSourcesOpen(saved.sourcesOpen === true);
        }
      } catch { /* Storage can be unavailable in private browsing. */ }
      setLoadedViewKey(viewKey);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [filterId, deepLinkListingId, viewKey]);
  useEffect(() => {
    if (!viewLoaded || deepLinkListingId) return;
    try { sessionStorage.setItem(`finder-view:${filterId}`, JSON.stringify({ query, sort, source, ageFilter, sourcesOpen })); } catch {}
  }, [filterId, viewLoaded, deepLinkListingId, query, sort, source, ageFilter, sourcesOpen]);
  useEffect(() => {
    const rememberPosition = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.closest('a[href^="/deals/"]')) return;
      try { sessionStorage.setItem(`finder-position:${filterId}`, String(window.scrollY)); } catch {}
    };
    document.addEventListener("click", rememberPosition, true);
    return () => document.removeEventListener("click", rememberPosition, true);
  }, [filterId]);
  useEffect(() => {
    if (!data || !viewLoaded || restoredPosition.current || deepLinkListingId) return;
    let position = 0;
    try {
      const saved = sessionStorage.getItem(`finder-position:${filterId}`);
      if (saved === null) return;
      position = Number(saved);
    } catch { return; }
    if (!Number.isFinite(position) || position < 0) return;
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: position, behavior: "instant" });
      restoredPosition.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [data, viewLoaded, filterId, deepLinkListingId]);

  useEffect(() => installGalleryNativeCapture(), []);
  useEffect(() => {
    const refresh = () => setUnderwritingSettings(loadUnderwritingSettings());
    const timeout = window.setTimeout(refresh, 0);
    window.addEventListener("flip-underwriting-settings", refresh);
    return () => { window.clearTimeout(timeout); window.removeEventListener("flip-underwriting-settings", refresh); };
  }, []);

  // The active view only: current matches, REVIEW and the building queue.
  // History is fetched separately, page by page, after "Historia ofert" opens.
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await fetchFinderJson(`/api/flip-finder/search-filters/${filterId}/results`, "Nie udało się pobrać ofert.");
      if (!isResultsResponse(payload)) throw new FinderLoadError("Serwer zwrócił nieprawidłową odpowiedź Findera.", null);
      setData(payload);
      setError(null);
    } catch (reason) {
      // Keep the last good data on screen, clearly marked as not refreshed.
      setError({ message: reason instanceof Error ? reason.message : "Nie udało się pobrać ofert.", detail: reason instanceof FinderLoadError ? reason.detail : null });
    } finally {
      setLoading(false);
    }
  }, [filterId]);

  const loadArchivePage = useCallback(async (offset: number) => {
    setArchiveLoading(true);
    try {
      const payload = await fetchFinderJson(`/api/flip-finder/search-filters/${filterId}/results?view=archive&offset=${offset}&limit=${ARCHIVE_PAGE_SIZE}`, "Nie udało się pobrać archiwum ofert.");
      if (!isResultsResponse(payload)) throw new FinderLoadError("Serwer zwrócił nieprawidłową odpowiedź archiwum.", null);
      const page = payload.archivedResults ?? [];
      const total = payload.archive?.total ?? page.length;
      setArchive((current) => ({
        results: offset === 0 ? page : [...(current?.results ?? []), ...page.filter((result) => !current?.results.some((existing) => existing.id === result.id))],
        total,
        hasMore: payload.archive?.hasMore ?? false,
        nextOffset: offset + (payload.archive?.limit ?? ARCHIVE_PAGE_SIZE),
      }));
      setArchiveError(null);
    } catch (reason) {
      setArchiveError(reason instanceof Error ? reason.message : "Nie udało się pobrać archiwum ofert.");
    } finally {
      setArchiveLoading(false);
    }
  }, [filterId]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [load]);

  const toggleArchive = () => {
    const next = !archiveOpen;
    setArchiveOpen(next);
    if (next && archive === null) void loadArchivePage(0);
  };

  const deleteAllListings = async (expectedListings: number, confirmation: string) => {
    if (clearingHistory) return;
    setClearingHistory(true);
    setHistoryMessage(null);
    try {
      const response = await fetch("/api/flip-finder/history", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation, expectedListings }),
      });
      const payload: unknown = await readJson(response);
      if (!response.ok) {
        const fallback = response.status === 409
          ? "Poczekaj na zakończenie bieżącego skanu i spróbuj ponownie."
          : "Nie udało się usunąć ofert.";
        throw new Error(readMessage(payload, fallback));
      }
      const deleted = isDeletedHistoryResponse(payload) ? payload.deletedListings : 0;
      setHistoryDeleteOpen(false);
      setArchiveOpen(false);
      setArchive(null);
      setQuery("");
      setHistoryMessage(`Trwale usunięto ${deleted} ofert ze wszystkich filtrów i portali.`);
      await load();
    } catch (reason) {
      setHistoryMessage(reason instanceof Error ? reason.message : "Nie udało się usunąć ofert.");
    } finally {
      setClearingHistory(false);
    }
  };

  const matchesSourceAndAge = useCallback((result: FilterResult) =>
    (!source || result.source === source || Boolean(result.linkedListings?.some((listing) => listing.source === source)))
    && matchesPublicationAgeFilter(result.publishedAt, ageFilter), [ageFilter, source]);
  const allResults = useMemo(() => (data?.results ?? []).map((result) => applySettings(result, underwritingSettings)), [data?.results, underwritingSettings]);
  const filteredResults = useMemo(() => filterResultsByText(allResults, query).filter(matchesSourceAndAge), [allResults, query, matchesSourceAndAge]);
  const renderedResults = useMemo(
    () => sortResults(filteredResults, sort),
    [filteredResults, sort],
  );
  const reviewResults = useMemo(() => (data?.reviewResults ?? []).map((result) => applySettings(result, underwritingSettings)), [data?.reviewResults, underwritingSettings]);
  const filteredReviewResults = useMemo(() => filterResultsByText(reviewResults, query).filter(matchesSourceAndAge), [reviewResults, query, matchesSourceAndAge]);
  const sortedReviewResults = useMemo(() => sortResults(filteredReviewResults, sort), [filteredReviewResults, sort]);
  const reviewBuckets = useMemo(() => reviewCounts(sortedReviewResults), [sortedReviewResults]);
  const visibleReviewResults = sortedReviewResults;
  const reviewCount = sortedReviewResults.length;
  const buildingResults = useMemo(() => (data?.buildingVerificationResults ?? []).map((result) => applySettings(result, underwritingSettings)), [data?.buildingVerificationResults, underwritingSettings]);
  const visibleBuildingResults = useMemo(() => sortResults(filterResultsByText(buildingResults, query).filter(matchesSourceAndAge), sort), [buildingResults, query, matchesSourceAndAge, sort]);
  const excludedResults = data?.excludedResults ?? [];
  const archivedResults = useMemo(() => archiveOpen ? sortResults(archive?.results ?? [], sort) : [], [archiveOpen, archive?.results, sort]);
  const sourceCounts = useMemo(
    () => countFinderResultsBySource(data?.results ?? [], data?.reviewResults ?? [], data?.buildingVerificationResults ?? []),
    [data?.results, data?.reviewResults, data?.buildingVerificationResults],
  );
  const activeSources = activeFilterSources(data?.filter.sources ?? []);
  const historicalSources = LISTING_SOURCES.filter((item) => (sourceCounts.bySource[item].matched + sourceCounts.bySource[item].review + sourceCounts.bySource[item].buildingVerification) > 0 && !activeSources.includes(item));
  const dealOfDay = useMemo(() => selectDealOfDay([...allResults, ...reviewResults]), [allResults, reviewResults]);
  const archivedCount = data?.counts?.archived ?? 0;
  const sourceLine = (counts: { matched: number; review: number; buildingVerification: number }) => `Dopasowane: ${counts.matched} · Do oceny: ${counts.review} · Weryfikacja budynku: ${counts.buildingVerification}`;
  const filtersNarrowed = Boolean(query) || source !== null || ageFilter !== "all";

  if (error && data === null) {
    return <FinderErrorPanel detail={error.detail} loading={loading} message={error.message} onRetry={() => void load()} />;
  }

  return (
    <section aria-label="Oferty dopasowane do aktywnego filtra" className="space-y-4">
      {error && data ? <FinderErrorPanel detail={error.detail} loading={loading} message={`${error.message} Wyświetlane oferty pochodzą z poprzedniego odczytu.`} onRetry={() => void load()} /> : null}
      {data ? <>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
          <div><p className="font-semibold">BAZA OFERT</p><p className="mt-1 text-sm text-muted-foreground" data-testid="finder-section-counts">Dopasowane: <strong className="text-foreground">{sourceCounts.total.matched}</strong> · Do oceny: <strong className="text-foreground">{sourceCounts.total.review}</strong> · Do weryfikacji budynku: <strong className="text-foreground">{sourceCounts.total.buildingVerification}</strong> · Archiwalne: <strong className="text-foreground">{archivedCount}</strong>{excludedResults.length ? <> · Wykluczone z powodem: <strong className="text-foreground">{excludedResults.length}</strong></> : null}</p></div>
          <button aria-expanded={filtersOpen} className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-primary sm:hidden" onClick={() => setFiltersOpen(true)} type="button"><SlidersHorizontal className="size-4" />Filtry{source || ageFilter !== "all" ? <span className="size-2 rounded-full bg-primary" /> : null}</button>
        </div>
        {data.identityFeatures && (!data.identityFeatures.automaticEvidenceAvailable || !data.identityFeatures.manualReviewAvailable) ? <p className="rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-3 text-xs text-muted-foreground" data-testid="finder-identity-schema-status">Łączenie między portalami jest częściowo niedostępne do czasu zastosowania draftu migracji Finder Identity. Zwykłe wyniki ofert pozostają dostępne.</p> : null}
        <details className="rounded-xl border border-border/60 bg-muted/10 p-3" data-testid="finder-source-details" open={sourcesOpen} onToggle={event => setSourcesOpen(event.currentTarget.open)}><summary className="cursor-pointer text-sm font-medium">Portale i liczby ofert</summary><div aria-label="Wyniki według źródła" className="flex w-full min-w-0 flex-wrap gap-2" data-testid="finder-source-counts">
          <SourceCount label={`Razem · ${sourceLine(sourceCounts.total)}`} testId="finder-source-count-all" active={source === null} onClick={() => setSource(null)} />
          {activeSources.map((item) => {
            const counts = sourceCounts.bySource[item];
            return <SourceCount key={item} label={`${sourceLabel(item)} · ${sourceLine(counts)}`} testId={`finder-source-count-${item}`} active={source === item} onClick={() => setSource(item)} />;
          })}
        </div>
        </details>
        {filtersOpen ? <div className="fixed inset-0 z-[70] sm:hidden"><button aria-label="Zamknij filtry" className="absolute inset-0 bg-black/60" onClick={() => setFiltersOpen(false)} type="button" /><div className="absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-border bg-card p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl"><div className="flex items-center justify-between"><h2 className="text-lg font-bold">Filtry ofert</h2><button aria-label="Zamknij filtry" className="flex size-11 items-center justify-center rounded-xl border border-border" onClick={() => setFiltersOpen(false)} type="button"><X className="size-5" /></button></div><p className="mt-3 text-xs text-muted-foreground">{activeSourcesSummary(activeSources)}</p><div className="mt-5 flex min-w-0 flex-wrap gap-2"><SourceCount label={`Razem · ${sourceLine(sourceCounts.total)}`} testId="finder-source-count-all-mobile" active={source === null} onClick={() => { setSource(null); setFiltersOpen(false); }} />{activeSources.map((item) => { const counts = sourceCounts.bySource[item]; return <SourceCount key={item} label={`${sourceLabel(item)} · ${sourceLine(counts)}`} testId={`finder-source-count-${item}-mobile`} active={source === item} onClick={() => { setSource(item); setFiltersOpen(false); }} />; })}</div><AgeFilterSelect className="mt-5" onChange={(value) => { setAgeFilter(value); setFiltersOpen(false); }} value={ageFilter} /></div></div> : null}
      </> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <input
          aria-label="Szukaj ofert"
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm sm:max-w-lg"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Szukaj: tytuł, ulica, dzielnica, opis, źródło"
          type="search"
          value={query}
        />
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
          <AgeFilterSelect className="hidden sm:flex" onChange={setAgeFilter} value={ageFilter} />
          <label className="flex w-full items-center gap-2 text-sm sm:w-auto">
            <span className="text-muted-foreground">Sortowanie</span>
            <select
              className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 sm:flex-none"
              onChange={(event) => setSort(parseResultSort(event.target.value))}
              value={sort}
            >
              <option value="opportunity">Najlepsza ocena inwestycji</option>
              <option value="profit">Największy potencjalny zysk</option>
              <option value="roi">Najwyższy zwrot z inwestycji (ROI)</option>
              <option value="discount">Największy rabat względem ceny po remoncie</option>
              <option value="newest">Najnowsze ogłoszenia</option>
              <option value="price_asc">Najniższa cena</option>
              <option value="price_per_sqm_asc">Najniższa cena/m²</option>
              <option value="biggest_price_drop">Największa obniżka</option>
            </select>
          </label>
        </div>
      </div>

      {data === null ? <p className="text-sm text-muted-foreground" role="status">Ładowanie ofert…</p> : null}
      {data !== null && renderedResults.length === 0 ? (
        <div className="rounded-xl border border-dashed p-6 text-center" data-testid="finder-empty-matched">
          <p className="font-medium">{allResults.length > 0 ? "Żadna dopasowana oferta nie spełnia wybranych filtrów widoku." : "Brak dopasowanych ofert dla tego filtra."}</p>
          {filtersNarrowed ? <p className="mt-1 text-sm text-muted-foreground">Zmień wyszukiwanie, źródło lub wiek ogłoszenia, aby zobaczyć pozostałe oferty.</p> : null}
          {reviewResults.length + buildingResults.length > 0 ? <p className="mt-1 text-sm text-muted-foreground">Sprawdź sekcje „Do oceny” ({reviewResults.length}) i „Do weryfikacji budynku” ({buildingResults.length}) poniżej.</p> : null}
        </div>
      ) : null}
      {data && renderedResults.length > 0 ? <p className="text-lg font-semibold">AKTYWNE / DOPASOWANE <span className="text-sm font-normal text-muted-foreground">({renderedResults.length})</span></p> : null}
      <div className="grid gap-4 lg:grid-cols-2" data-finder-offers>
        {renderedResults.map((result) => <ExpandableListingCard autoOpen={result.id === deepLinkListingId} identityManagementAvailable={data?.identityFeatures?.manualReviewAvailable ?? false} averagePricePerSqm={data?.filter.maxPricePerSqm ?? null} filter={data?.filter ?? null} key={result.id} marketType={data?.filter.marketType ?? null} onChanged={() => void load()} result={result} />)}
      </div>
      {data && reviewCount > 0 ? <section aria-label="Oferty do oceny" className="space-y-3"><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold">DO OCENY</h2><p className="text-sm text-muted-foreground">Potencjalne oferty bez kompletu danych (typ budynku potwierdzony): {reviewCount}</p><p className="text-sm text-muted-foreground">Posortowane według potencjału, nie tylko daty.</p><div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold"><ReviewBucket label="PILNE / TOP" count={reviewBuckets.TOP} /><ReviewBucket label="WYSOKI" count={reviewBuckets.HIGH} /><ReviewBucket label="DO OCENY" count={reviewBuckets.MEDIUM} /><ReviewBucket label="NISKI" count={reviewBuckets.LOW} /></div></div></div><div className="grid gap-3 lg:grid-cols-2">{visibleReviewResults.map((result) => <ReviewListingCard autoOpen={result.id === deepLinkListingId} identityManagementAvailable={data.identityFeatures?.manualReviewAvailable ?? false} averagePricePerSqm={data?.filter.maxPricePerSqm ?? null} filter={data?.filter ?? null} key={result.id} marketType={data?.filter.marketType ?? null} onChanged={() => void load()} result={result} />)}</div></section> : null}
      {data && buildingResults.length > 0 ? <details className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] px-3 py-2" data-testid="finder-building-verification" open={visibleBuildingResults.some((result) => result.id === deepLinkListingId) || undefined}>
        <summary className="cursor-pointer text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-primary">DO WERYFIKACJI BUDYNKU ({visibleBuildingResults.length}{visibleBuildingResults.length !== buildingResults.length ? ` z ${buildingResults.length}` : ""})</summary>
        <p className="mt-2 text-xs text-muted-foreground">Oferty bez potwierdzonego typu budynku. Nie trafiają do „Dopasowane” ani „Do oceny”, dopóki typ nie zostanie potwierdzony w danych źródła lub ręcznie przez operatora. Finder nie zgaduje typu na podstawie ulicy, roku budowy, piętra ani wysokości pomieszczeń.</p>
        {data.identityFeatures?.buildingConfirmationAvailable === false ? <p className="mt-2 rounded-lg border border-amber-500/25 p-2 text-xs text-muted-foreground" data-testid="finder-building-confirmation-unavailable">Ręczne potwierdzanie typu budynku wymaga zastosowania migracji finder_building_type_confirmations.</p> : null}
        <div className="mt-3 grid gap-3 lg:grid-cols-2">{visibleBuildingResults.map((result) => <div className="space-y-2" key={result.id}><ExpandableListingCard autoOpen={result.id === deepLinkListingId} identityManagementAvailable={data.identityFeatures?.manualReviewAvailable ?? false} averagePricePerSqm={data.filter.maxPricePerSqm ?? null} filter={data.filter} marketType={data.filter.marketType ?? null} onChanged={() => void load()} result={result} /><BuildingTypeConfirmation available={data.identityFeatures?.buildingConfirmationAvailable !== false} onConfirmed={() => void load()} result={result} /></div>)}</div>
      </details> : null}
      {data && excludedResults.length > 0 ? <details className="rounded-xl border border-border/60 px-3 py-2" data-testid="finder-excluded">
        <summary className="cursor-pointer text-xs font-semibold text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary">Zapisane dopasowania niewidoczne w wynikach: {excludedResults.length} (z powodem)</summary>
        <ul className="mt-3 space-y-2 text-sm">{excludedResults.map((entry) => <li className="rounded-lg border border-border/50 p-2" data-testid="finder-excluded-item" key={entry.id}><p className="font-medium">{cleanDisplayText(entry.title) || "Oferta bez tytułu"} · {currency(entry.price)}{entry.area ? ` · ${measure(entry.area, "m²")}` : ""}{entry.source ? ` · ${sourceLabel(entry.source)}` : ""}</p><p className="text-xs text-muted-foreground">Powód: {entry.label}</p>{entry.originalUrl ? <a className="text-xs font-semibold text-gold underline-offset-4 hover:underline" href={entry.originalUrl} rel="noopener noreferrer" target="_blank">Otwórz ogłoszenie</a> : null}</li>)}</ul>
      </details> : null}
      {data ? <div className="flex justify-end border-t border-border/60 pt-4"><Button aria-label="Otwórz historię ofert" onClick={toggleArchive} type="button" variant="outline">{archiveOpen ? "Ukryj historię ofert" : `Historia ofert${archivedCount ? ` (${archivedCount})` : ""}`}</Button></div> : null}
      {data ? <HistoryCleanup onCleared={()=>{setArchive(null);void load();}} /> : null}
      {data && archiveOpen ? <section aria-label="Odrzucone i archiwalne oferty" className="space-y-3 rounded-xl border border-border/60 p-4" data-testid="finder-archive">
        <h2 className="font-semibold">ARCHIWUM / ODRZUCONE</h2>
        <p className="mt-1 text-sm text-muted-foreground">Historyczne dopasowania (dawniej pasujące, odrzucone lub wyczyszczone). Wczytano {archive?.results.length ?? 0} z {archive?.total ?? archivedCount}.</p>
        {archiveError ? <p className="text-sm text-destructive" role="alert">{archiveError}</p> : null}
        <div className="grid gap-3 lg:grid-cols-2">{archivedResults.map((result) => <ExpandableListingCard averagePricePerSqm={data.filter.maxPricePerSqm ?? null} filter={data.filter} key={result.id} marketType={data.filter.marketType ?? null} onChanged={() => void load()} result={result} />)}</div>
        {archiveLoading ? <p className="text-sm text-muted-foreground" role="status">Ładowanie archiwum…</p> : archive?.hasMore ? <Button onClick={() => void loadArchivePage(archive.nextOffset)} type="button" variant="outline">Pokaż kolejne archiwalne oferty</Button> : null}
      </section> : null}
      {data ? <details className="rounded-xl border border-border/60 bg-muted/10 px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary">Źródła i historia skanów · {activeSourcesSummary(activeSources)}</summary>
        <p className="mt-3 text-xs text-muted-foreground">{latestActiveScansText(data.sourceScans, activeSources)}</p>
        {historicalSources.length ? <p className="mt-2 text-xs text-muted-foreground/80">Historyczne wyniki z wyłączonych źródeł: {historicalSources.map((item) => { const counts = sourceCounts.bySource[item]; return `${sourceLabel(item)} (${sourceLine(counts)})`; }).join(", ")}</p> : null}
        {data.diagnostics ? <p className="mt-2 text-[11px] text-muted-foreground/70" data-testid="finder-read-diagnostics">Odczyt: {data.diagnostics.durationMs} ms · zapytań: {data.diagnostics.queryCount} · powiązań: {data.diagnostics.membershipRowsRead}</p> : null}
      </details> : null}
      <details className="rounded-xl border border-border/60 px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary">Strefa niebezpieczna · usuwanie danych</summary>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/[0.04] p-3"><p className="min-w-0 flex-1 text-xs text-muted-foreground"><strong className="text-destructive">Trwale usuwa wszystkie oferty ze wszystkich filtrów i portali</strong> razem z historią cen, zdjęciami i dopasowaniami. Aby tylko ukryć wyniki tego filtra, użyj „Wyczyść wyniki”.</p><Button className="min-h-[44px]" disabled={clearingHistory} onClick={() => setHistoryDeleteOpen(true)} type="button" variant="destructive">Usuń wszystkie oferty…</Button></div>
      </details>
      <HistoryDeleteDialog busy={clearingHistory} onConfirm={(expected, phrase) => void deleteAllListings(expected, phrase)} onOpenChange={setHistoryDeleteOpen} open={historyDeleteOpen} />
      {historyMessage ? <p className="rounded-lg border border-border/60 p-3 text-sm" role="status">{historyMessage}</p> : null}
      {data ? <details className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.035] px-3 py-2"><summary className="cursor-pointer text-xs font-semibold text-emerald-700 outline-none focus-visible:ring-2 focus-visible:ring-primary">Okazja dnia{dealOfDay ? ` · ${cleanDisplayText(dealOfDay.title) || "Oferta inwestycyjna"} · ${dealOfDay.underwriting?.flipScore ?? "—"}/100` : " · brak oferty ponad próg"}</summary>{dealOfDay ? <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3"><p className="text-xs text-muted-foreground">{decisionLabelForUi(dealOfDay.underwriting?.decision)} · zysk bazowy {currency(dealOfDay.underwriting?.profitBase ?? null)} · pewność {dealOfDay.underwriting?.confidenceScore}%</p><Link className="text-xs font-semibold text-gold underline-offset-4 hover:underline" href={finderDealHref(dealOfDay.id, filterId)}>Otwórz Deal Room</Link></div> : <p className="mt-3 text-xs text-muted-foreground">Brak okazji spełniającej dzisiejszy próg.</p>}</details> : null}
    </section>
  );
});

type HistoryDeletePreview = { enabled: boolean; enableVariable: string; confirmation: string; listings: number; priceSnapshots: number; filters: number };

/** Permanent delete of every Finder listing: shows the real scale first and needs the typed phrase. */
function HistoryDeleteDialog({ open, onOpenChange, busy, onConfirm }: { open: boolean; onOpenChange: (open: boolean) => void; busy: boolean; onConfirm: (expectedListings: number, phrase: string) => void }) {
  return (
    <Dialog onOpenChange={(next) => { if (!busy) onOpenChange(next); }} open={open}>
      <DialogContent className="max-w-md">
        <DialogTitle>Usunąć trwale wszystkie oferty?</DialogTitle>
        <DialogDescription>To nie jest „Wyczyść wyniki”. Operacja dotyczy wszystkich filtrów i wszystkich portali i nie można jej cofnąć.</DialogDescription>
        {/* Mounted per opening: the preview and the typed phrase always start fresh. */}
        {open ? <HistoryDeleteContent busy={busy} onCancel={() => onOpenChange(false)} onConfirm={onConfirm} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function HistoryDeleteContent({ busy, onCancel, onConfirm }: { busy: boolean; onCancel: () => void; onConfirm: (expectedListings: number, phrase: string) => void }) {
  const [preview, setPreview] = useState<HistoryDeletePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phrase, setPhrase] = useState("");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/flip-finder/history", { cache: "no-store", credentials: "same-origin" });
        const payload: unknown = await readJson(response);
        if (!response.ok || !isHistoryDeletePreview(payload)) throw new Error(readMessage(payload, "Nie udało się sprawdzić, co zostałoby usunięte."));
        if (!cancelled) setPreview(payload);
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Nie udało się sprawdzić, co zostałoby usunięte.");
      }
    })();
    return () => { cancelled = true; };
  }, []);
  const matches = Boolean(preview && phrase.trim() === preview.confirmation);
  return (
    <>
      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      {!preview && !error ? <p className="text-sm text-muted-foreground">Sprawdzam, co zostałoby usunięte…</p> : null}
      {preview ? (
        <div className="space-y-3 text-sm" data-testid="finder-history-delete-preview">
          <ul className="list-disc space-y-1 pl-5">
            <li>Oferty do usunięcia: <strong>{preview.listings}</strong> (ze wszystkich {preview.filters} filtrów i wszystkich portali)</li>
            <li>Wpisy historii cen: <strong>{preview.priceSnapshots}</strong></li>
            <li>Filtry i źródła pozostaną.</li>
          </ul>
          {preview.enabled ? (
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">Aby potwierdzić, wpisz: <strong className="text-foreground">{preview.confirmation}</strong></span>
              <Input autoComplete="off" onChange={(event) => setPhrase(event.target.value)} value={phrase} />
            </label>
          ) : <p className="rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-3 text-xs" role="status">Usuwanie jest wyłączone na tym serwerze ({preview.enableVariable}). Aby ukryć wyniki bez usuwania danych, użyj „Wyczyść wyniki”.</p>}
        </div>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button className="min-h-[44px]" disabled={busy} onClick={onCancel} type="button" variant="outline">Anuluj</Button>
        <Button className="min-h-[44px]" disabled={busy || !preview?.enabled || !matches} onClick={() => preview && onConfirm(preview.listings, phrase.trim())} type="button" variant="destructive">{busy ? "Usuwanie…" : "Usuń trwale"}</Button>
      </div>
    </>
  );
}

function isHistoryDeletePreview(value: unknown): value is HistoryDeletePreview {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.enabled === "boolean" && typeof record.confirmation === "string" && typeof record.listings === "number" && typeof record.priceSnapshots === "number" && typeof record.filters === "number" && typeof record.enableVariable === "string";
}

function FinderErrorPanel({ message, detail, loading, onRetry }: { message: string; detail: string | null; loading: boolean; onRetry: () => void }) {
  return <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive" data-testid="finder-load-error" role="alert"><p className="font-semibold">{message}</p>{detail ? <p className="mt-1 text-xs">Szczegóły: {detail}</p> : null}<Button className="mt-3" disabled={loading} onClick={onRetry} size="sm" type="button" variant="outline">{loading ? "Ponawianie…" : "Spróbuj ponownie"}</Button></div>;
}

function AgeFilterSelect({ value, onChange, className = "" }: { value: PublicationAgeFilter; onChange: (value: PublicationAgeFilter) => void; className?: string }) {
  return <label className={`flex w-full items-center gap-2 text-sm sm:w-auto ${className}`}><span className="text-muted-foreground">Wiek ogłoszenia</span><select aria-label="Wiek ogłoszenia" className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 sm:flex-none" data-testid="finder-age-filter" onChange={(event) => onChange(parsePublicationAgeFilter(event.target.value))} value={value}><option value="all">Dowolny</option><option value="7">Do 7 dni</option><option value="14">Do 14 dni</option><option value="30">Do 30 dni</option><option value="older">Starsze niż 30 dni</option></select></label>;
}

const BUILDING_CONFIRMATION_CHOICES = [
  { value: "blok", label: "Blok" },
  { value: "apartamentowiec", label: "Apartamentowiec" },
  { value: "kamienica", label: "Kamienica" },
  { value: "dom", label: "Dom" },
] as const;

function BuildingTypeConfirmation({ result, available, onConfirmed }: { result: FilterResult; available: boolean; onConfirmed: () => void }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const confirm = async (buildingType: string) => {
    if (saving) return;
    setSaving(buildingType);
    setMessage(null);
    try {
      const response = await fetch(`/api/flip-finder/listings/${encodeURIComponent(result.id)}/building-type`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ buildingType }) });
      const payload: unknown = await readJson(response);
      if (!response.ok) throw new Error(readMessage(payload, "Nie udało się zapisać typu budynku."));
      onConfirmed();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Nie udało się zapisać typu budynku.");
    } finally {
      setSaving(null);
    }
  };
  return <div className="rounded-xl border border-border/60 bg-card p-3" data-testid="finder-building-confirmation"><p className="text-xs text-muted-foreground">{result.buildingQualification ? buildingQualificationLabel(result.buildingQualification) : "Brak potwierdzonego typu budynku"}. Potwierdź na podstawie ogłoszenia:</p><div className="mt-2 flex flex-wrap gap-2">{BUILDING_CONFIRMATION_CHOICES.map((choice) => <Button disabled={!available || saving !== null} key={choice.value} onClick={() => void confirm(choice.value)} size="sm" type="button" variant="outline">{saving === choice.value ? "Zapisywanie…" : choice.label}</Button>)}</div>{message ? <p className="mt-2 text-xs text-destructive" role="alert">{message}</p> : null}</div>;
}

type GalleryState = NonNullable<FilterResult["galleryStatus"]>;

type GalleryTraceStage =
  | "GALLERY_BUTTON_RENDERED"
  | "GALLERY_BUTTON_MOUNT"
  | "GALLERY_BUTTON_UNMOUNT"
  | "GALLERY_NATIVE_POINTER_CAPTURE"
  | "GALLERY_NATIVE_CLICK_CAPTURE"
  | "GALLERY_CLIENT_EXCEPTION"
  | "GALLERY_UI_CLICK"
  | "GALLERY_HANDLER_ENTER"
  | "GALLERY_GUARD_PASS"
  | "GALLERY_GUARD_BLOCKED"
  | "GALLERY_CARD_POINTER_CAPTURE"
  | "GALLERY_BUTTON_POINTER_CAPTURE"
  | "GALLERY_BUTTON_CLICK_CAPTURE"
  | "GALLERY_CARD_CLICK_CAPTURE"
  | "GALLERY_FETCH_START"
  | "GALLERY_FETCH_RESPONSE"
  | "GALLERY_FETCH_ERROR";

type GalleryTraceEntry = {
  traceId: string;
  stage: GalleryTraceStage;
  listingId: string;
  postId: string | null;
  galleryStatus: GalleryState;
  timestamp: string;
  httpStatus?: number;
  responseOk?: boolean;
  errorCode?: string;
  guard?: string;
  targetTag?: string | null;
  currentTargetTag?: string | null;
  disabled?: boolean;
  pointerEvents?: string | null;
  source?: FilterResult["source"];
  clientBuild?: string;
  component?: string;
  buttonRendered?: boolean;
  instanceId?: string;
  actionStage?: string;
  errorName?: string;
  errorMessage?: string;
  closestButtonFound?: boolean;
};

const GALLERY_TRACE_STORAGE_KEY = "flipFinderGalleryRequestTraces";
const CLIENT_BUILD_ID = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ?? process.env.NEXT_PUBLIC_COMMIT_SHA ?? "gallery-render-probe-v1";
// The single, shared "whole offer" gold border every Finder card variant
// (matched/archived via ExpandableListingCard, and review via
// ReviewListingCard) must use identically -- same color, width, opacity,
// hover/focus, corner radius. A `display:contents` wrapper (no box of its
// own) cannot paint this at all, which is exactly what made review cards
// fall back to their inner <article>'s own separate, weaker border.
const FINDER_CARD_BORDER_CLASSNAME = "overflow-hidden rounded-[1.125rem] !border-2 !border-gold/55 transition-colors duration-300 focus-within:!border-gold/80 hover:!border-gold/80";

function createGalleryTraceId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {
    // Fall through to a bounded, non-secret identifier for older browsers.
  }
  return `gallery-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function galleryPostId(result: FilterResult): string | null {
  const match = result.originalUrl?.match(/\/(?:posts|permalink)\/(\d+)(?:[/?#]|$)/i);
  return match?.[1] ?? null;
}

function safeGalleryError(value: unknown): string {
  const message = value instanceof Error ? value.message : String(value || "GALLERY_REQUEST_FAILED");
  return message.replace(/token|secret|cookie|hmac/gi, "redacted").slice(0, 120).replace(/[^A-Za-z0-9_.:-]/g, "_");
}

function safeGalleryErrorMessage(value: unknown): string {
  const message = value instanceof Error ? value.message : String(value || "GALLERY_CLIENT_EXCEPTION");
  return message.replace(/token|secret|cookie|hmac|authorization|jwt/gi, "redacted").slice(0, 160);
}

function dispatchGalleryTrace(entry: GalleryTraceEntry): void {
  try {
    try {
      const current = JSON.parse(window.sessionStorage.getItem(GALLERY_TRACE_STORAGE_KEY) || "[]");
      const traces = Array.isArray(current) ? current.filter((item) => item && typeof item === "object") : [];
      window.sessionStorage.setItem(GALLERY_TRACE_STORAGE_KEY, JSON.stringify([...traces, entry].slice(-80)));
    } catch {
      // Diagnostics must never block the user action.
    }
    try {
      console.info("FLIP_GALLERY_TRACE", entry);
    } catch {
      // Console availability is not guaranteed in embedded browsers.
    }
    try {
      const request = fetch(`/api/flip-finder/listings/${entry.listingId}/gallery/trace`, {
        body: JSON.stringify(entry),
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        keepalive: true,
        method: "POST",
      });
      void Promise.resolve(request).catch(() => {
        // Server trace is best effort and must never block gallery hydration.
      });
    } catch {
      // A synchronous fetch/serialization failure must not escape into the business handler.
    }
  } catch {
    // The complete diagnostics path is failure-isolated from gallery hydration.
  }
}

function recordGalleryTrace(
  stage: GalleryTraceStage,
  result: FilterResult,
  status: GalleryState,
  traceId: string,
  extra: Pick<GalleryTraceEntry, "httpStatus" | "responseOk" | "errorCode" | "guard" | "targetTag" | "currentTargetTag" | "disabled" | "pointerEvents" | "clientBuild" | "component" | "buttonRendered" | "instanceId" | "actionStage" | "errorName" | "errorMessage" | "closestButtonFound"> = {},
): void {
  try {
    dispatchGalleryTrace({
      stage,
      traceId,
      listingId: result.id,
      postId: galleryPostId(result),
      galleryStatus: status,
      timestamp: new Date().toISOString(),
      source: result.source,
      ...extra,
    });
  } catch {
    // Trace construction must not affect the business handler.
  }
}

function recordGalleryClientException(
  result: FilterResult,
  status: GalleryState,
  traceId: string,
  actionStage: string,
  reason: unknown,
  instanceId?: string,
): void {
  try {
    recordGalleryTrace("GALLERY_CLIENT_EXCEPTION", result, status, traceId, {
      actionStage: actionStage.slice(0, 60),
      errorName: reason instanceof Error ? reason.name.slice(0, 60) : "Error",
      errorMessage: safeGalleryErrorMessage(reason),
      instanceId,
    });
  } catch {
    // Exception diagnostics are best effort and cannot recurse into business flow.
  }
}

function galleryStateFromDataset(value: string | undefined): GalleryState {
  return isGalleryState(value) ? value : "NOT_REQUESTED";
}

function recordNativeGalleryCapture(stage: "GALLERY_NATIVE_POINTER_CAPTURE" | "GALLERY_NATIVE_CLICK_CAPTURE", event: Event): void {
  let button: HTMLElement | null = null;
  try {
    const target = event.target instanceof Element ? event.target : null;
    button = target?.closest<HTMLElement>('[data-gallery-request-button="true"]') ?? null;
    if (!button) return;
    const listingId = button.dataset.listingId;
    const traceId = button.dataset.galleryTraceId;
    if (!listingId || !traceId || !/^[A-Za-z0-9-]{8,80}$/.test(traceId)) return;
    dispatchGalleryTrace({
      stage,
      traceId,
      listingId,
      postId: button.dataset.postId && /^\d{5,30}$/.test(button.dataset.postId) ? button.dataset.postId : null,
      galleryStatus: galleryStateFromDataset(button.dataset.galleryStatus),
      timestamp: new Date().toISOString(),
      source: "facebook",
      clientBuild: button.dataset.clientBuild?.slice(0, 120),
      component: "GalleryRequestButton",
      instanceId: button.dataset.galleryInstanceId?.slice(0, 80),
      targetTag: target?.tagName.toLowerCase() ?? null,
      currentTargetTag: "document",
      disabled: button instanceof HTMLButtonElement ? button.disabled : undefined,
      pointerEvents: window.getComputedStyle(button).pointerEvents,
      closestButtonFound: true,
    });
  } catch (reason) {
    if (!button) return;
    try {
      const listingId = button.dataset.listingId;
      const traceId = button.dataset.galleryTraceId;
      if (!listingId || !traceId) return;
      dispatchGalleryTrace({
        stage: "GALLERY_CLIENT_EXCEPTION",
        traceId,
        listingId,
        postId: button.dataset.postId && /^\d{5,30}$/.test(button.dataset.postId) ? button.dataset.postId : null,
        galleryStatus: galleryStateFromDataset(button.dataset.galleryStatus),
        timestamp: new Date().toISOString(),
        source: "facebook",
        clientBuild: button.dataset.clientBuild?.slice(0, 120),
        component: "GalleryRequestButton",
        instanceId: button.dataset.galleryInstanceId?.slice(0, 80),
        actionStage: stage,
        errorName: reason instanceof Error ? reason.name.slice(0, 60) : "Error",
        errorMessage: safeGalleryErrorMessage(reason),
        closestButtonFound: true,
      });
    } catch {
      // Native diagnostics stay isolated even when DOM inspection fails.
    }
  }
}

function installGalleryNativeCapture(): () => void {
  const pointerListener = (event: Event) => recordNativeGalleryCapture("GALLERY_NATIVE_POINTER_CAPTURE", event);
  const clickListener = (event: Event) => recordNativeGalleryCapture("GALLERY_NATIVE_CLICK_CAPTURE", event);
  document.addEventListener("pointerdown", pointerListener, true);
  document.addEventListener("click", clickListener, true);
  return () => {
    document.removeEventListener("pointerdown", pointerListener, true);
    document.removeEventListener("click", clickListener, true);
  };
}

function captureGalleryTrace(
  stage: GalleryTraceStage,
  event: { currentTarget: EventTarget | null; target: EventTarget | null },
  result: FilterResult,
  status: GalleryState,
  traceId: string,
): void {
  try {
    // Snapshot every SyntheticEvent field synchronously before any async trace I/O.
    const currentTarget = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const target = event.target instanceof Element ? event.target : null;
    const snapshot = {
      targetTag: target?.tagName.toLowerCase() ?? null,
      currentTargetTag: currentTarget?.tagName.toLowerCase() ?? null,
      disabled: currentTarget instanceof HTMLButtonElement ? currentTarget.disabled : undefined,
      pointerEvents: currentTarget ? window.getComputedStyle(currentTarget).pointerEvents : null,
    };
    recordGalleryTrace(stage, result, status, traceId, snapshot);
  } catch (reason) {
    recordGalleryClientException(result, status, traceId, stage, reason);
  }
}

function GalleryRequestButton({ result, traceId: providedTraceId, onChanged }: { result: FilterResult; traceId?: string; onChanged?: () => void }) {
  const [status, setStatus] = useState<GalleryState>(result.galleryStatus ?? "NOT_REQUESTED");
  const [persisted, setPersistedValue] = useState(result.galleryPersistedCount ?? 0);
  const [total, setTotalValue] = useState(result.galleryTotal ?? 0);
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const terminalRefreshRef = useRef<string | null>(null);
  const onChangedRef = useRef(onChanged);
  const renderProbeSentRef = useRef(false);
  const [localTraceId] = useState(createGalleryTraceId);
  const [instanceId] = useState(createGalleryTraceId);
  const traceId = providedTraceId ?? localTraceId;
  const galleryEligible = result.source === "facebook" && result.lifecycleStatus !== "REJECTED" && result.lifecycleStatus !== "ARCHIVED" && result.lifecycleStatus !== "STALE" && result.manualDecision !== "REJECTED";
  const lifecycleSnapshotRef = useRef({ result, status, traceId, instanceId, galleryEligible });
  useEffect(() => { onChangedRef.current = onChanged; }, [onChanged]);
  useEffect(() => {
    const snapshot = lifecycleSnapshotRef.current;
    if (!snapshot.galleryEligible) return;
    recordGalleryTrace("GALLERY_BUTTON_MOUNT", snapshot.result, snapshot.status, snapshot.traceId, { clientBuild: CLIENT_BUILD_ID, component: "GalleryRequestButton", instanceId: snapshot.instanceId });
    return () => recordGalleryTrace("GALLERY_BUTTON_UNMOUNT", snapshot.result, snapshot.status, snapshot.traceId, { clientBuild: CLIENT_BUILD_ID, component: "GalleryRequestButton", instanceId: snapshot.instanceId });
  }, []);
  useEffect(() => {
    if (renderProbeSentRef.current) return;
    if (!galleryEligible) return;
    renderProbeSentRef.current = true;
    let disabled: boolean | undefined;
    let pointerEvents: string | null = null;
    try {
      const renderedButton = document.querySelector<HTMLElement>(`[data-gallery-trace-id="${traceId}"]`);
      disabled = renderedButton instanceof HTMLButtonElement ? renderedButton.disabled : undefined;
      pointerEvents = renderedButton ? window.getComputedStyle(renderedButton).pointerEvents : null;
    } catch {
      // Render diagnostics must never affect the gallery action.
    }
    recordGalleryTrace("GALLERY_BUTTON_RENDERED", result, status, traceId, { clientBuild: CLIENT_BUILD_ID, component: "GalleryRequestButton", buttonRendered: true, disabled, pointerEvents });
  }, [galleryEligible, result, status, traceId]);
  useEffect(() => {
    if (status !== "PENDING" && status !== "RUNNING") return;
    let cancelled = false;
    const poll = async () => {
      try {
        const response = await fetch(`/api/flip-finder/listings/${result.id}/gallery`, { cache: "no-store" });
        const payload: unknown = await readJson(response);
        if (cancelled || !response.ok || !payload || typeof payload !== "object") return;
        if ("status" in payload && isGalleryState(payload.status)) {
          setStatus(payload.status);
          if ((payload.status === "PARTIAL" || payload.status === "COMPLETE" || payload.status === "FAILED") && terminalRefreshRef.current !== payload.status) {
            terminalRefreshRef.current = payload.status;
            void onChangedRef.current?.();
          }
        }
        if ("persistedCount" in payload && typeof payload.persistedCount === "number") setPersistedValue(payload.persistedCount);
        if ("total" in payload && typeof payload.total === "number") setTotalValue(payload.total);
      } catch { /* bounded UI refresh; the durable job remains authoritative */ }
    };
    const interval = window.setInterval(() => void poll(), 2_000);
    void poll();
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [result.id, status]);
  if (!galleryEligible) return null;
  const request = async (traceId: string) => {
    recordGalleryTrace("GALLERY_HANDLER_ENTER", result, status, traceId);
    if (inFlightRef.current || busy || status === "COMPLETE") {
      recordGalleryTrace("GALLERY_GUARD_BLOCKED", result, status, traceId, { guard: inFlightRef.current ? "IN_FLIGHT" : status });
      return;
    }
    recordGalleryTrace("GALLERY_GUARD_PASS", result, status, traceId);
    inFlightRef.current = true;
    setBusy(true);
    recordGalleryTrace("GALLERY_FETCH_START", result, status, traceId);
    try {
      const response = await fetch(`/api/flip-finder/listings/${result.id}/gallery`, { credentials: "same-origin", method: "POST" });
      const payload: unknown = await readJson(response);
      recordGalleryTrace("GALLERY_FETCH_RESPONSE", result, status, traceId, { httpStatus: response.status, responseOk: response.ok });
      if (!response.ok || !payload || typeof payload !== "object") throw new Error("Nie udało się zlecić pobrania galerii.");
      const next = "status" in payload && isGalleryState(payload.status) ? payload.status : "PENDING";
      setStatus(next);
    } catch (reason) {
      recordGalleryTrace("GALLERY_FETCH_ERROR", result, status, traceId, { errorCode: safeGalleryError(reason), instanceId });
      recordGalleryClientException(result, status, traceId, "GALLERY_FETCH", reason, instanceId);
      setStatus("FAILED");
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    try {
      event.preventDefault();
      event.stopPropagation();
      recordGalleryTrace("GALLERY_UI_CLICK", result, status, traceId, { instanceId });
      void request(traceId);
    } catch (reason) {
      recordGalleryClientException(result, status, traceId, "GALLERY_CLICK_HANDLER", reason, instanceId);
    }
  };
  const handlePointerDownCapture = (event: PointerEvent<HTMLButtonElement>) => {
    captureGalleryTrace("GALLERY_BUTTON_POINTER_CAPTURE", event, result, status, traceId);
  };
  const handleClickCapture = (event: MouseEvent<HTMLButtonElement>) => {
    captureGalleryTrace("GALLERY_BUTTON_CLICK_CAPTURE", event, result, status, traceId);
  };
  const label = status === "PENDING" ? "Oczekuje na pobranie galerii" : status === "RUNNING" ? "Pobieranie galerii…" : status === "PARTIAL" ? (total > persisted ? `Pobrano ${persisted}/${total} zdjęć` : `Pobrano ${persisted} zdjęć · pobierz pozostałe`) : status === "COMPLETE" ? `Galeria: ${persisted} zdjęć` : status === "FAILED" ? "Ponów pobieranie zdjęć" : "POBIERZ ZDJĘCIA";
  return <Button aria-label={`${label} dla oferty`} className="min-h-10" data-client-build={CLIENT_BUILD_ID} data-gallery-action="request" data-gallery-instance-id={instanceId} data-gallery-request-button="true" data-gallery-status={status} data-gallery-trace-id={traceId} data-listing-id={result.id} data-post-id={galleryPostId(result) ?? ""} disabled={busy || status === "COMPLETE"} onClick={handleClick} onClickCapture={handleClickCapture} onPointerDownCapture={handlePointerDownCapture} type="button" variant="outline">{busy ? "Zlecanie…" : label}</Button>;
}

function isGalleryState(value: unknown): value is GalleryState {
  return value === "NOT_REQUESTED" || value === "PENDING" || value === "RUNNING" || value === "PARTIAL" || value === "COMPLETE" || value === "FAILED";
}

// REVIEW-status listings must open the exact same full detail view as
// MATCHED-Finder and every Watcher card -- never a separate, simplified
// panel. This renders through the identical ExpandableListingCard (the same
// component, Dialog, tabs, Deal Room link and canonical listingId that
// facebook-watcher-panel.tsx imports for its own cards). Only the
// accept/reject decision actions are REVIEW-specific, rendered outside it --
// exactly the way the Facebook Watcher renders its own workflow actions
// outside this same shared card, never inside a second, duplicated component.
type IdentityCandidateView = NonNullable<FilterResult["identityCandidates"]>[number];

/**
 * Possible duplicates for a manual decision. Phone-first: one column, the
 * portal and the agreeing facts first, touch targets of at least 44 px and
 * full-width actions; side by side only from the sm breakpoint.
 */
function IdentityCandidatesSection({ candidates, busy, managementAvailable, onLink, onSeparate }: { candidates: IdentityCandidateView[]; busy: boolean; managementAvailable: boolean; onLink: (candidateId: string) => void; onSeparate: (candidateId: string) => void }) {
  return (
    <section aria-label="Możliwe duplikaty do weryfikacji" className="min-w-0 rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-3 sm:p-5" data-testid="finder-identity-candidates">
      <h3 className="text-sm font-semibold">Możliwy duplikat ({candidates.length}) · porównaj przed połączeniem</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Część danych się zgadza, ale to za mało, by połączyć oferty automatycznie (sama cena i metraż nigdy nie wystarczają). Otwórz ogłoszenie, porównaj zdjęcia i opis, potem zdecyduj.</p>
      <ul className="mt-3 space-y-3">
        {candidates.map((candidate) => (
          <li className="min-w-0 rounded-lg border border-border/60 bg-background/60 p-3" data-testid="finder-identity-candidate" key={candidate.id}>
            <p className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">{sourceLabel(candidate.source)}</p>
            <p className="mt-1 break-words text-sm font-medium [overflow-wrap:anywhere]">{cleanDisplayText(candidate.title) || "Oferta bez tytułu"}</p>
            <p className="mt-1 text-xs text-muted-foreground">{currency(candidate.price)} · {measure(candidate.area, "m²")} · {measure(candidate.rooms, "pok.")}</p>
            {candidate.evidence?.length ? (
              <ul aria-label="Zgodne dane" className="mt-2 flex flex-wrap gap-1.5" data-testid="finder-identity-candidate-evidence">
                {candidate.evidence.map((item) => <li className="rounded-full border border-emerald-500/25 bg-emerald-500/[0.08] px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-200" key={item}>{item}</li>)}
              </ul>
            ) : null}
            <div className="mt-3 grid gap-2 sm:flex sm:flex-wrap">
              {candidate.originalUrl ? <a className="inline-flex min-h-[44px] w-full items-center justify-center rounded-md border border-primary/30 px-3 text-sm font-semibold text-primary underline-offset-2 hover:underline sm:w-auto" href={candidate.originalUrl} rel="noopener noreferrer" target="_blank">Otwórz w {sourceLabel(candidate.source)}</a> : null}
              <Button className="min-h-[44px] w-full sm:w-auto" disabled={!managementAvailable || busy} onClick={() => onLink(candidate.id)} type="button">Połącz oferty</Button>
              <Button className="min-h-[44px] w-full sm:w-auto" disabled={!managementAvailable || busy} onClick={() => onSeparate(candidate.id)} type="button" variant="outline">Nie łącz tych ofert</Button>
            </div>
          </li>
        ))}
      </ul>
      {!managementAvailable ? <p className="mt-2 text-xs text-amber-700" role="status">Zapisy ręcznej weryfikacji są niedostępne: wymagany draft migracji nie został jeszcze potwierdzony.</p> : null}
    </section>
  );
}

function ReviewListingCard({ result, onChanged, autoOpen = false, averagePricePerSqm, marketType, filter, identityManagementAvailable = false }: { result: FilterResult; onChanged: () => void; autoOpen?: boolean; averagePricePerSqm: number | null; marketType: SearchFilter["marketType"]; filter?: SearchFilter | null; identityManagementAvailable?: boolean }) {
  const [busy, setBusy] = useState(false);
  const decide = async (decision: "ACCEPTED" | "REJECTED") => {
    setBusy(true);
    try {
      const response = await fetch(`/api/flip-finder/listings/${result.id}/review`, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ decision }) });
      if (!response.ok) throw new Error("Nie udało się zapisać decyzji.");
      onChanged();
    } finally { setBusy(false); }
  };
  return (
    <div>
      <ExpandableListingCard autoOpen={autoOpen} identityManagementAvailable={identityManagementAvailable} averagePricePerSqm={averagePricePerSqm} filter={filter ?? null} marketType={marketType} onChanged={onChanged} result={result} />
      <div className="-mt-2 flex flex-wrap gap-2 px-4 pb-4 sm:px-5">
        <Button disabled={busy} onClick={() => void decide("ACCEPTED")} type="button">DODAJ</Button>
        <Button disabled={busy} onClick={() => void decide("REJECTED")} type="button" variant="outline">ODRZUĆ</Button>
      </div>
    </div>
  );
}

function QuickInvestmentPreview({ result, flipScore, filter }: { result: FilterResult; flipScore: number; filter: SearchFilter | null }) {
  const underwriting = result.underwriting;
  return <section aria-labelledby="quick-investment-preview-title" className="space-y-4 px-5 py-6 sm:px-8 sm:py-8">
    <div><p className="text-[10px] font-bold uppercase tracking-[0.15em] text-gold">Szybki podgląd</p><h2 className="mt-1 text-lg font-semibold" id="quick-investment-preview-title">Najważniejsze liczby oferty</h2><p className="mt-1 text-sm text-muted-foreground">Pełne wyniki dyrektorów, ryzyka i decyzję znajdziesz w kanonicznym Deal Room.</p></div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <PreviewMetric label="Ocena inwestycji" value={`${underwriting?.flipScore ?? flipScore}/100`} />
      <PreviewMetric label="Decyzja modelu" value={decisionLabelForUi(underwriting?.decision)} />
      <PreviewMetric label="Maks. cena zakupu" value={currency(underwriting?.maxPurchasePrice ?? null)} emphasis />
      <PreviewMetric label="Zysk bazowy" value={currency(underwriting?.profitBase ?? null)} />
      <PreviewMetric label="Sprzedaż bazowa" value={currency(underwriting?.scenarios.base.resaleValue ?? null)} />
      <PreviewMetric label="Zwrot z inwestycji" value={underwriting?.roiBase == null ? "—" : percentage(underwriting.roiBase)} />
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/20 bg-gold/[0.04] p-4"><p className="max-w-2xl text-xs leading-5 text-muted-foreground">Podgląd nie zastępuje pełnej analizy i nie zmienia bramek ani danych oferty.</p><Link className="inline-flex min-h-11 items-center justify-center rounded-xl bg-gold px-4 text-sm font-semibold text-black outline-none transition hover:bg-gold/90 focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-card" href={finderDealHref(result.id, filter?.id)}>Przejdź do Deal Room</Link></div>
  </section>;
}

function PreviewMetric({ label, value, emphasis = false }: { label: string; value: string; emphasis?: boolean }) {
  return <article className={`rounded-xl border p-4 ${emphasis ? "border-gold/35 bg-gold/[0.06]" : "border-border/70 bg-background/40"}`}><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p><p className={`mt-2 text-lg font-semibold tabular-nums ${emphasis ? "text-gold" : "text-foreground"}`}>{value}</p></article>;
}

function ExpandableListingCardContent({ result, averagePricePerSqm, marketType, filter = null, onOpen, onCrmImported, variant = "standalone", hideLifecycleBadge = false, autoOpen = false, identityManagementAvailable = false, onChanged }: { result: FilterResult; averagePricePerSqm: number | null; marketType: SearchFilter["marketType"]; filter?: SearchFilter | null; onOpen?: () => void; onCrmImported?: (propertyId: string) => void; variant?: "standalone" | "watcher"; hideLifecycleBadge?: boolean; autoOpen?: boolean; identityManagementAvailable?: boolean; onChanged?: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const previewHistory = useRef<ReturnType<typeof openFinderPreviewHistory> | null>(null);
  useEffect(() => {
    if (!expanded) return;
    const entry = openFinderPreviewHistory(() => setExpanded(false));
    previewHistory.current = entry;
    return () => { entry.dispose(); previewHistory.current = null; };
  }, [expanded]);
  const changeExpanded = (next: boolean) => {
    if (!next && previewHistory.current) previewHistory.current.close();
    else setExpanded(next);
  };
  const listingUrl = resolveListingUrl({ source: result.source, sourcePostUrl: result.sourcePostUrl, originalUrl: result.originalUrl });
  // A push notification's deep link identifies the exact listing to open —
  // never any other card, and never re-triggered by an unrelated rerender
  // once the visitor has closed it.
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (autoOpen && !autoOpenedRef.current) {
      autoOpenedRef.current = true;
      setExpanded(true);
      onOpen?.();
    }
  }, [autoOpen, onOpen]);
  const [crmImporting, setCrmImporting] = useState(false);
  const [crmToast, setCrmToast] = useState<string | null>(null);
  const [identityBusy, setIdentityBusy] = useState(false);
  const [identityMessage, setIdentityMessage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"details" | "underwriting" | "calculator" | "analysis" | "price-history" | "market" | "renovation-visualizer">("details");
  const [priceHistory, setPriceHistory] = useState<PriceHistoryResponse | null>(null);
  const [priceHistoryError, setPriceHistoryError] = useState<string | null>(null);
  const [priceHistoryLoading, setPriceHistoryLoading] = useState(false);
  const [marketIntelligence, setMarketIntelligence] = useState<MarketIntelligence | null>(null);
  const [marketIntelligenceError, setMarketIntelligenceError] = useState<string | null>(null);
  const [marketIntelligenceLoading, setMarketIntelligenceLoading] = useState(false);
  const [calculator, setCalculator] = useState({ purchasePrice: result.price ?? 0, notary: 0, purchaseCommission: 0, renovation: 0, furnishing: 0, reserve: 0, salePrice: 0, saleCommission: 0, tax: 0 });
  const [targetProfit, setTargetProfit] = useState(50_000);
  const [targetRoi, setTargetRoi] = useState(15);
  const location = dedupeLocationText(result.locationText ?? resultLocation(result.address, result.district, result.city)) ?? "—";
  const titleBase = cleanDisplayText(result.title) || "Oferta bez tytułu";
  const title = result.opportunityScore == null ? titleBase : `${titleBase} · Score ${result.opportunityScore}/100${result.opportunityPriority ? ` · ${priorityLabel(result.opportunityPriority)}` : ""}`;
  // Keep the parent notification outside the state updater. Calling it inside
  // the updater makes React report a cross-component update during render.
  const toggle = () => {
    if (!expanded) onOpen?.();
    changeExpanded(!expanded);
  };
  const purchaseTax = calculator.purchasePrice * 0.02;
  const purchaseCost = calculator.purchasePrice + purchaseTax + calculator.notary + calculator.purchaseCommission;
  const totalCost = purchaseCost + calculator.renovation + calculator.furnishing + calculator.reserve;
  const revenue = calculator.salePrice - calculator.saleCommission - calculator.tax;
  const profit = revenue - totalCost;
  const roi = totalCost > 0 ? (profit / totalCost) * 100 : 0;
  const margin = calculator.salePrice > 0 ? (profit / calculator.salePrice) * 100 : 0;
  const flipScore = calculateFlipScore({ price: result.price, pricePerSqm: result.pricePerSqm, averagePricePerSqm, rooms: result.rooms, area: result.area, marketType, title: result.title, description: result.description });
  const analysis = analyzeProperty({ price: result.price, pricePerSqm: result.pricePerSqm, averagePricePerSqm, area: result.area, rooms: result.rooms, floor: result.floor, marketType, title: result.title, description: result.description, flipScore: flipScore.score });
  const setCalculatorValue = (field: keyof typeof calculator, value: string) => {
    const amount = Number(value.replace(",", "."));
    setCalculator((current) => ({ ...current, [field]: Number.isFinite(amount) && amount >= 0 ? amount : 0 }));
  };
  const loadPriceHistory = useCallback(async () => {
    setPriceHistoryLoading(true);
    setPriceHistoryError(null);

    try {
      const response = await fetch(`/api/flip-finder/listings/${result.id}/price-history`);
      const payload: unknown = await readJson(response);

      if (!response.ok || !isPriceHistoryResponse(payload)) {
        throw new Error(readMessage(payload, "Nie udało się pobrać historii ceny."));
      }

      setPriceHistory(payload);
    } catch (reason) {
      setPriceHistoryError(
        reason instanceof Error ? reason.message : "Nie udało się pobrać historii ceny.",
      );
    } finally {
      setPriceHistoryLoading(false);
    }
  }, [result.id]);

  const loadMarketIntelligence = useCallback(async () => {
    setMarketIntelligenceLoading(true);
    setMarketIntelligenceError(null);

    try {
      const response = await fetch(`/api/market-intelligence/${result.id}`);
      const payload: unknown = await readJson(response);

      if (!response.ok || !isMarketIntelligence(payload)) {
        throw new Error(readMessage(payload, "Nie udało się przeanalizować rynku."));
      }

      setMarketIntelligence(payload);
      return payload;
    } catch (reason) {
      setMarketIntelligenceError(
        reason instanceof Error ? reason.message : "Nie udało się przeanalizować rynku.",
      );
      return null;
    } finally {
      setMarketIntelligenceLoading(false);
    }
  }, [result.id]);

  useEffect(() => {
    if (!expanded || activeTab !== "price-history") {
      return;
    }

    const timeoutId = window.setTimeout(() => void loadPriceHistory(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [activeTab, expanded, loadPriceHistory]);

  useEffect(() => {
    if (!expanded || activeTab !== "market") {
      return;
    }

    const timeoutId = window.setTimeout(() => void loadMarketIntelligence(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [activeTab, expanded, loadMarketIntelligence]);
  const importToCrm = async () => {
    if (crmImporting) return;

    setCrmImporting(true);
    setCrmToast(null);

    try {
      const market = marketIntelligence ?? await loadMarketIntelligence();
      if (!market) {
        throw new Error("Nie udało się przygotować analizy rynku do zapisu.");
      }
      const purchaseRecommendation = getPurchaseRecommendation({
        estimatedAfterRenovationPrice: market.estimatedAfterRenovationPrice,
        renovationCost: calculator.renovation,
        furnishingCost: calculator.furnishing,
        reserveCost: calculator.reserve,
        notaryCost: calculator.notary,
        purchaseCommission: calculator.purchaseCommission,
        saleCommission: calculator.saleCommission,
        taxCost: calculator.tax,
        targetProfit,
        targetRoi,
        currentListingPrice: result.price,
      });
      const investmentAnalysis = {
        flipScore,
        aiAnalysis: analysis,
        marketIntelligence: market,
        purchaseRecommendation,
        calculator: {
          purchasePrice: calculator.purchasePrice,
          purchaseTax,
          notaryCost: calculator.notary,
          purchaseCommission: calculator.purchaseCommission,
          renovationCost: calculator.renovation,
          furnishingCost: calculator.furnishing,
          reserveCost: calculator.reserve,
          salePrice: calculator.salePrice,
          saleCommission: calculator.saleCommission,
          taxCost: calculator.tax,
          purchaseCost,
          totalCost,
          revenue,
          profit,
          roi,
          margin,
        },
        analyzedAt: new Date().toISOString(),
      };
      const response = await fetch("/api/properties/import-from-finder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...result, investmentAnalysis }),
      });
      const payload: unknown = await readJson(response);

      if (!response.ok) {
        throw new Error(readMessage(payload, "Nie udało się dodać nieruchomości do CRM."));
      }
      if (!isPropertyImportResponse(payload)) {
        throw new Error("CRM zwrócił nieprawidłową odpowiedź po zapisie oferty.");
      }

      onCrmImported?.(payload.propertyId);

      setCrmToast(isUpdatedPropertyImport(payload) ? "Najnowsza analiza inwestycyjna została zaktualizowana w CRM." : "Nieruchomość została dodana do CRM z analizą inwestycyjną.");
    } catch (reason) {
      setCrmToast(reason instanceof Error ? reason.message : "Nie udało się dodać nieruchomości do CRM.");
    } finally {
      setCrmImporting(false);
    }
  };

  const manageIdentity = async (action: "link" | "not_link" | "unlink", listingA: string, listingB?: string) => {
    if (!filter || variant !== "standalone" || !identityManagementAvailable || identityBusy) return;
    const confirmation = action === "link"
      ? "Połączyć te oferty jako jedno mieszkanie? Zostaną zachowane oba źródłowe rekordy."
      : action === "unlink"
        ? "Rozłączyć tę ofertę z ręcznej grupy i zapamiętać, że nie należy jej ponownie łączyć?"
        : "Zapamiętać, że tych ofert nie należy łączyć?"
    if (!window.confirm(confirmation)) return;
    setIdentityBusy(true);
    setIdentityMessage(null);
    try {
      const response = await fetch(`/api/flip-finder/search-filters/${encodeURIComponent(filter.id)}/identity`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, listingA, ...(listingB ? { listingB } : {}) }),
      });
      const payload: unknown = await readJson(response);
      if (!response.ok) throw new Error(readMessage(payload, "Nie udało się zapisać decyzji o łączeniu ofert."));
      setIdentityMessage(action === "link" ? "Oferty połączono dla tego filtra." : action === "unlink" ? "Oferty rozłączono; decyzja została zapamiętana." : "Para została zapamiętana jako odrębne oferty.");
      onChanged?.();
    } catch (reason) {
      setIdentityMessage(reason instanceof Error ? reason.message : "Nie udało się zapisać decyzji o łączeniu ofert.");
    } finally { setIdentityBusy(false); }
  };

  return (
    <Dialog onOpenChange={changeExpanded} open={expanded}>
      <article className="ui-card ui-card-hover group overflow-hidden !border-transparent hover:!border-transparent">
       <div className="flex flex-wrap justify-end gap-2 border-b border-border/70 px-3 py-2 sm:px-5">
         <Link className="inline-flex min-h-10 items-center rounded-xl border border-border px-4 text-sm font-semibold" href={`/sms?listing=${encodeURIComponent(result.id)}&new=1`}>Napisz SMS / złóż propozycję</Link>
         <Link className="inline-flex min-h-10 items-center rounded-xl bg-gold px-4 text-sm font-semibold text-black outline-none transition hover:bg-gold/90 focus-visible:ring-2 focus-visible:ring-ring" href={finderDealHref(result.id, filter?.id)}>Otwórz Deal Room</Link>
       </div>
       <button aria-expanded={expanded} className="block w-full cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" onClick={toggle} type="button">
      <div className="flex min-h-[270px] flex-col p-2 sm:flex-row sm:p-3">
        <div className="relative aspect-[16/11] w-full shrink-0 overflow-hidden rounded-xl bg-muted sm:w-[44%] sm:max-w-[300px]">
          {result.thumbnailUrl ? (
            <SafeImage alt={`Zdjęcie: ${title}`} className="object-cover transition-transform duration-500 group-hover:scale-[1.035]" fill sizes="(max-width: 640px) 100vw, 300px" src={result.thumbnailUrl} />
          ) : <Placeholder />}
          {result.images.length > 1 ? <span className="absolute right-3 top-3 rounded-full bg-black/75 px-2.5 py-1 text-xs font-semibold text-white">{result.images.length} zdjęć</span> : null}
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/55 via-black/15 to-transparent" />
        </div>
        <div className="relative flex min-w-0 flex-1 flex-col px-3 pb-3 pt-4 sm:px-5 sm:py-3">
          <div className="mb-3 flex min-w-0 flex-wrap items-center gap-2">
            {hideLifecycleBadge ? null : <LifecycleBadge status={result.lifecycleStatus} />}
            <SourceBadge source={result.source} />
            {shouldShowGenericStatusBadge(variant) ? <StatusBadge status={result.listingStatus} /> : null}
            {variant === "watcher" ? null : result.isNew ? <Badge label="Nowa" /> : result.hasPriceDrop ? <Badge label="Obniżka" /> : null}
            {variant === "standalone" && (result.linkedListings?.length ?? 0) > 1 ? <span className="rounded-full border border-primary/25 bg-primary/[0.06] px-2.5 py-1 text-xs font-semibold text-primary" data-testid="finder-linked-sources-badge">{result.linkedListings?.length} {(result.linkedListings?.length ?? 0) >= 5 ? "portali" : "portale"}</span> : null}
            {variant === "standalone" && result.identityCandidates?.length ? <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200" data-testid="finder-identity-candidate-badge">Możliwy duplikat: {result.identityCandidates.length}</span> : null}
          </div>
          <div className="min-w-0"><h2 className="min-w-0 whitespace-normal break-words text-base font-semibold leading-snug tracking-tight [overflow-wrap:anywhere] sm:text-lg">{title}</h2></div>
          <div className="mt-3">
            <p className="text-2xl font-bold leading-none tracking-tight text-foreground sm:text-3xl">{currency(result.price)}</p>
            <p className="type-financial-standard mt-1 text-sm font-semibold text-gold tabular-nums">{currencyPerSqm(result.pricePerSqm)}</p>
            {variant === "watcher" && !(result.price != null && result.price > 0 && result.area != null && result.area > 0) ? <span className="mt-2 inline-flex rounded-full border border-border px-2.5 py-1 text-xs font-semibold text-muted-foreground">Za mało danych do oceny — brak ceny lub metrażu</span> : <span className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/[0.09] px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300"><span className="size-1.5 rounded-full bg-emerald-500 shadow-[0_0_0_3px] shadow-emerald-500/15" />Ocena inwestycji {flipScore.score} · {flipScore.label}</span>}
          </div>
          {variant === "watcher" ? <OpportunitySummary result={result} /> : null}
          <div className="mt-4 space-y-2.5 text-sm text-muted-foreground">
            <p className="flex min-w-0 items-start gap-2"><MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/65" /><span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">{location}</span></p>
            <p className="flex items-center gap-2"><BedDouble aria-hidden="true" className="size-4 shrink-0 text-foreground/65" /><span>{measure(result.rooms, "pok.")} <span className="mx-1.5 text-border">•</span> {measure(result.area, "m²")}</span></p>
            {variant === "watcher" && result.yearBuilt != null ? <p className="flex items-center gap-2"><Clock3 aria-hidden="true" className="size-4 shrink-0 text-foreground/65" /><span>Rok budowy: {result.yearBuilt}</span></p> : null}
            {variant === "watcher" ? <>
            <p className="flex min-w-0 items-start gap-2"><Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/65" /><span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">{publicationLabel(result.publishedAt)}</span></p>
            <p className="flex min-w-0 items-start gap-2"><Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/65" /><span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">{firstSeenLabel(result.firstSeenAt)}</span></p>
            </> : null}
            <ListingFreshness result={result} compact={variant === "standalone"} />
          </div>
          <p className="mt-auto pt-4 text-xs font-medium text-muted-foreground/80">Kliknij kartę, aby zobaczyć szczegóły</p>
        </div>
       </div>
        </button>
        {variant === "watcher" ? null : <details className="mx-5 mb-3 rounded-xl border border-border/60 bg-muted/10 p-3 sm:mx-8" data-testid="finder-offer-details"><summary className="cursor-pointer text-sm font-medium">Liczby inwestycji i daty</summary><div className="mt-3 space-y-3 text-sm text-muted-foreground"><p>{publicationLabel(result.publishedAt)}</p><p>{firstSeenLabel(result.firstSeenAt)}</p>{result.yearBuilt != null ? <p>Rok budowy: {result.yearBuilt}</p> : null}<ListingFreshness result={result} /><p className="text-xs">Odczyt w skanie nie jest potwierdzeniem od sprzedającego, że oferta nadal jest dostępna.</p><OpportunitySummary result={result} /></div></details>}
        {variant === "watcher" ? null : <div className="flex justify-end px-3 pb-4 sm:px-5"><Button aria-expanded={expanded} className="min-h-11 rounded-xl font-semibold" onClick={() => { if (!expanded) onOpen?.(); setExpanded(true); }} type="button" variant="outline">Analizuj</Button></div>}
       </article>
      <DialogContent className="left-0 top-0 h-dvh max-h-none max-w-none translate-x-0 translate-y-0 gap-0 overflow-x-hidden overflow-y-auto rounded-none border-border/70 bg-card p-0 shadow-2xl shadow-black/15 sm:left-1/2 sm:top-1/2 sm:h-auto sm:max-h-[calc(100dvh-2rem)] sm:max-w-4xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl">
        <div className="border-b border-border/70 px-5 pb-5 pt-6 sm:px-8 sm:pb-6 sm:pt-8">
          <div className="flex min-w-0 flex-col items-start gap-4 pr-8 sm:flex-row sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="mb-3 flex items-center gap-2"><SourceBadge source={result.source} />{shouldShowGenericStatusBadge(variant) ? <StatusBadge status={result.listingStatus} /> : null}</div>
              <DialogTitle className="text-xl font-bold leading-tight tracking-tight sm:text-2xl">{title}</DialogTitle>
              <DialogDescription className="mt-2 flex items-center gap-2 text-sm"><MapPin aria-hidden="true" className="size-4 shrink-0" />{location}</DialogDescription>
            </div>
            <div className="flex w-full min-w-0 flex-wrap items-center gap-3 sm:w-auto"><div className="min-w-[140px] flex-1 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.09] px-4 py-3 text-center text-emerald-700 dark:text-emerald-300 sm:flex-none"><span className="block text-[11px] font-semibold uppercase tracking-[0.14em]">Ocena inwestycji</span><span className="mt-0.5 block text-3xl font-bold leading-none tracking-tight">{flipScore.score}</span><span className="mt-1 block text-[11px] font-semibold">{flipScore.label}</span></div><Link className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-semibold" href={`/sms?listing=${encodeURIComponent(result.id)}&new=1`}>Napisz SMS / złóż propozycję</Link><Link className="inline-flex min-h-11 min-w-0 items-center justify-center whitespace-nowrap rounded-xl bg-gold px-3 text-sm font-semibold text-black shadow-sm outline-none transition hover:bg-gold/90 focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-card sm:px-4" href={finderDealHref(result.id, filter?.id)}>Otwórz Deal Room</Link></div>
          </div>
        </div>
        <div className="flex snap-x gap-1 overflow-x-auto border-b border-border/70 px-5 py-3 sm:px-8" role="tablist">
          <button aria-selected={activeTab === "details"} className={`min-h-11 shrink-0 snap-start rounded-lg px-3 py-2 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${activeTab === "details" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`} onClick={() => setActiveTab("details")} role="tab" type="button">Informacje</button>
          <button aria-selected={activeTab === "underwriting"} className={`min-h-11 shrink-0 snap-start rounded-xl px-3 py-2 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${activeTab === "underwriting" ? "bg-gold/10 text-foreground ring-1 ring-gold/20" : "text-muted-foreground hover:text-foreground"}`} onClick={() => setActiveTab("underwriting")} role="tab" type="button">Szybki podgląd</button>
          <button aria-selected={activeTab === "calculator"} className={`min-h-11 shrink-0 snap-start rounded-lg px-3 py-2 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${activeTab === "calculator" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`} onClick={() => setActiveTab("calculator")} role="tab" type="button">Kalkulator</button>
          <button aria-selected={activeTab === "analysis"} className={`min-h-11 shrink-0 snap-start rounded-xl px-3 py-2 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${activeTab === "analysis" ? "bg-gold/10 text-foreground ring-1 ring-gold/20" : "text-muted-foreground hover:text-foreground"}`} onClick={() => setActiveTab("analysis")} role="tab" type="button">Ocena potencjału</button>
          <button aria-selected={activeTab === "market"} className={`min-h-11 shrink-0 snap-start rounded-lg px-3 py-2 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${activeTab === "market" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`} onClick={() => setActiveTab("market")} role="tab" type="button">Rynek</button>
          <button aria-selected={activeTab === "price-history"} className={`min-h-11 shrink-0 snap-start rounded-lg px-3 py-2 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${activeTab === "price-history" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`} onClick={() => setActiveTab("price-history")} role="tab" type="button">Historia ceny</button>
          <button aria-selected={activeTab === "renovation-visualizer"} className={`min-h-11 shrink-0 snap-start rounded-xl px-3 py-2 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${activeTab === "renovation-visualizer" ? "bg-gold/10 text-foreground ring-1 ring-gold/20" : "text-muted-foreground hover:text-foreground"}`} onClick={() => setActiveTab("renovation-visualizer")} role="tab" type="button">Studio remontu</button>
        </div>
        {activeTab === "underwriting" ? <QuickInvestmentPreview result={result} flipScore={flipScore.score} filter={filter ?? null} /> : activeTab === "details" ? <div className="space-y-7 px-5 py-6 sm:px-8 sm:py-8">
          <div className="grid gap-3 sm:grid-cols-2">
            {result.images.length > 0 ? result.images.map((image, index) => <div className={`relative aspect-[4/3] overflow-hidden rounded-xl bg-muted ${index === 0 ? "sm:col-span-2" : ""}`} key={image}><SafeImage alt={`${title} — zdjęcie ${index + 1}`} fill sizes="(max-width: 640px) 100vw, 50vw" src={image} /></div>) : <div className="flex aspect-[16/9] items-center justify-center rounded-xl bg-muted px-4 text-center text-sm text-muted-foreground sm:col-span-2">Brak zweryfikowanego zdjęcia</div>}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="col-span-2 rounded-2xl border border-border bg-surface-elevated px-4 py-4"><p className="text-xs font-medium text-muted-foreground">Cena ofertowa</p><p className="type-financial-hero mt-1 text-foreground">{currency(result.price)}</p><p className="mt-2 text-sm font-semibold text-gold">{currencyPerSqm(result.pricePerSqm)}</p></div>
            <div className="rounded-xl border border-border/70 bg-muted/30 p-4"><p className="text-xs text-muted-foreground">Powierzchnia</p><p className="mt-1 font-semibold tracking-tight">{measure(result.area, "m²")}</p></div>
            <div className="rounded-xl border border-border/70 bg-muted/30 p-4"><p className="text-xs text-muted-foreground">Pokoje</p><p className="mt-1 font-semibold tracking-tight">{measure(result.rooms, "pok.")}</p></div>
          </div>
          <div className="rounded-xl border border-border/70 bg-muted/20 p-4 sm:p-5"><p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Opis ogłoszenia</p><p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-foreground/80">{cleanDisplayText(formatListingDescription(result.description)) || "Brak opisu ogłoszenia."}</p></div>
          {result.linkedListings && result.linkedListings.length > 1 ? <section aria-label="Potwierdzone ogłoszenia tej samej nieruchomości" className="rounded-xl border border-primary/25 bg-primary/[0.03] p-4 sm:p-5"><h3 className="text-sm font-semibold">Znaleziono także na: {[...new Set(result.linkedListings.map((item) => sourceLabel(item.source)).filter((label) => label !== sourceLabel(result.source)))].join(", ") || sourceLabel(result.source)}</h3><ul className="mt-3 space-y-2">{result.linkedListings.map((item) => <li className="grid min-w-0 gap-1 rounded-lg border border-border/60 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center" key={item.id}><div className="min-w-0"><p className="break-words text-sm font-medium">{sourceLabel(item.source)}{item.title ? ` · ${cleanDisplayText(item.title)}` : ""}</p><p className="text-xs text-muted-foreground">Cena: {currency(item.price)} · metraż: {measure(item.area, "m²")}{item.rooms ? ` · ${measure(item.rooms, "pok.")}` : ""}</p><p className="text-xs text-muted-foreground">Publikacja: {item.publishedAt ? dateTime(item.publishedAt) : "nie podano"} · pobrano: {item.lastSeenAt ? dateTime(item.lastSeenAt) : "nie podano"}</p></div>{item.originalUrl ? <a className="min-h-11 break-all text-sm font-semibold text-primary underline" href={item.originalUrl} rel="noopener noreferrer" target="_blank">Otwórz {sourceLabel(item.source)}</a> : <span className="text-xs text-muted-foreground">Brak potwierdzonego linku</span>}{variant === "standalone" && item.id !== result.id ? (() => {
            // A copy linked by an operator decision is unlinked from that group;
            // a copy linked by evidence is separated with a durable "do not link".
            const manual = Boolean(result.identityGroupId && result.identityManualListingIds?.includes(item.id));
            return <Button className="min-h-[44px] w-full sm:col-span-2 sm:w-auto" data-testid="finder-identity-separate" disabled={!identityManagementAvailable || identityBusy} onClick={() => void manageIdentity(manual ? "unlink" : "not_link", item.id, manual ? undefined : result.id)} type="button" variant="outline">{manual ? "Rozłącz ofertę z grupy" : "Nie łącz tych ofert"}</Button>;
          })() : null}</li>)}</ul></section> : null}
          {variant === "standalone" && result.identityCandidates?.length ? <IdentityCandidatesSection busy={identityBusy} candidates={result.identityCandidates} managementAvailable={identityManagementAvailable} onLink={(candidateId) => void manageIdentity("link", result.id, candidateId)} onSeparate={(candidateId) => void manageIdentity("not_link", result.id, candidateId)} /> : null}
          {identityMessage ? <p className="rounded-lg border border-border/60 p-3 text-sm" role="status">{identityMessage}</p> : null}
          <div className="grid gap-3 rounded-xl bg-muted/40 p-4 text-sm sm:grid-cols-2"><Metric label="Piętro" value={result.floor ?? "—"} /><Metric label="Liczba pięter" value={result.totalFloors ?? "—"} /><Metric label="Typ budynku" value={result.buildingType ?? "—"} /><Metric label="Rok budowy" value={result.yearBuilt?.toString() ?? "Brak danych"} /><Metric label="Własność" value={result.ownership ?? "—"} /></div>
          <DetailList
            label={result.decisionBucket === "REJECTED" ? "Powody odrzucenia" : "Powody dopasowania"}
            values={filter ? realRejectionReasons(result, filter) : result.matchReasons}
            empty="Brak dodatkowych danych."
          />
          <DetailList label="Do weryfikacji" values={friendlyMissingFields(result.unknownFields.filter((field) => !(field === "buildingType" && result.buildingType)))} empty="Brak." />
          <DetailList label="Atuty oceny inwestycji" values={flipScore.reasons} empty="Brak punktów dodatnich." />
          <DetailList label="Ryzyka oceny inwestycji" values={flipScore.risks} empty="Nie wykryto ryzyk." />
          <div className={variant === "watcher" ? "grid gap-3 border-t border-border/70 pt-6 sm:grid-cols-2" : "grid gap-3 border-t border-border/70 pt-6 sm:grid-cols-3"}>
            {variant === "watcher" ? null : <Button className="h-11 rounded-xl font-semibold" disabled={crmImporting} onClick={importToCrm} type="button" variant="outline"><Plus aria-hidden="true" className="size-4" />{crmImporting ? "Dodawanie..." : "Dodaj do CRM"}</Button>}
            <Button className="h-11 rounded-xl font-semibold" onClick={() => setActiveTab("analysis")} type="button" variant="outline"><BrainCircuit aria-hidden="true" className="size-4" />Ocena potencjału</Button>
{listingUrl ? <Button nativeButton={false} className="h-11 rounded-xl font-semibold shadow-sm" render={<a href={listingUrl} rel="noopener noreferrer" target="_blank" />} variant="default"><ExternalLink aria-hidden="true" className="size-4" />Otwórz ogłoszenie</Button> : <Button className="h-11 rounded-xl font-semibold" disabled type="button" variant="default">Brak prawidłowego linku do ogłoszenia</Button>}
          </div>
        </div> : activeTab === "calculator" ? <div className="space-y-6 px-5 py-6 sm:px-8 sm:py-8">
          <div><p className="text-lg font-bold tracking-tight">Kalkulator flipa</p><p className="mt-1 text-sm text-muted-foreground">Modeluj koszty i potencjalny zwrot z inwestycji.</p></div>
          <div className="grid gap-4 lg:grid-cols-3">
            <section className="rounded-2xl border border-border/70 bg-muted/20 p-4"><h3 className="text-sm font-bold">Zakup</h3><div className="mt-4 space-y-3"><CalculatorInput label="Cena zakupu" value={calculator.purchasePrice} onChange={(value) => setCalculatorValue("purchasePrice", value)} /><CalculatorComputed label="PCC 2%" value={calculatorCurrency(purchaseTax)} /><CalculatorInput label="Notariusz" value={calculator.notary} onChange={(value) => setCalculatorValue("notary", value)} /><CalculatorInput label="Prowizja zakupu" value={calculator.purchaseCommission} onChange={(value) => setCalculatorValue("purchaseCommission", value)} /></div></section>
            <section className="rounded-2xl border border-border/70 bg-muted/20 p-4"><h3 className="text-sm font-bold">Remont</h3><div className="mt-4 space-y-3"><CalculatorInput label="Koszt remontu" value={calculator.renovation} onChange={(value) => setCalculatorValue("renovation", value)} /><CalculatorInput label="Umeblowanie" value={calculator.furnishing} onChange={(value) => setCalculatorValue("furnishing", value)} /><CalculatorInput label="Rezerwa" value={calculator.reserve} onChange={(value) => setCalculatorValue("reserve", value)} /></div></section>
            <section className="rounded-2xl border border-border/70 bg-muted/20 p-4"><h3 className="text-sm font-bold">Sprzedaż</h3><div className="mt-4 space-y-3"><CalculatorInput label="Cena sprzedaży" value={calculator.salePrice} onChange={(value) => setCalculatorValue("salePrice", value)} /><CalculatorInput label="Prowizja sprzedaży" value={calculator.saleCommission} onChange={(value) => setCalculatorValue("saleCommission", value)} /><CalculatorInput label="Podatek" value={calculator.tax} onChange={(value) => setCalculatorValue("tax", value)} /></div></section>
          </div>
          <div className="grid gap-2 rounded-2xl border border-border bg-card p-3 sm:grid-cols-3 lg:grid-cols-6 sm:p-5"><CalculatorResult label="Koszt zakupu" value={calculatorCurrency(purchaseCost)} /><CalculatorResult label="Koszt całkowity" value={calculatorCurrency(totalCost)} /><CalculatorResult label="Przychód" value={calculatorCurrency(revenue)} /><CalculatorResult label="Zysk netto" tone={profit >= 0 ? "positive" : "negative"} value={calculatorCurrency(profit)} /><CalculatorResult label="Zwrot z inwestycji (ROI)" tone={roiTone(roi)} value={percentage(roi)} /><CalculatorResult label="Marża" tone={profit >= 0 ? "positive" : "negative"} value={percentage(margin)} /></div>
        </div> : activeTab === "price-history" ? <PriceHistoryPanel error={priceHistoryError} history={priceHistory} loading={priceHistoryLoading} /> : activeTab === "market" ? <MarketIntelligencePanel calculatorCosts={{ renovationCost: calculator.renovation, furnishingCost: calculator.furnishing, reserveCost: calculator.reserve, notaryCost: calculator.notary, purchaseCommission: calculator.purchaseCommission, saleCommission: calculator.saleCommission, taxCost: calculator.tax }} data={marketIntelligence} error={marketIntelligenceError} loading={marketIntelligenceLoading} onTargetProfitChange={setTargetProfit} onTargetRoiChange={setTargetRoi} targetProfit={targetProfit} targetRoi={targetRoi} /> : activeTab === "renovation-visualizer" ? <RenovationVisualizer images={result.images} onApplyRenovationCost={(value) => setCalculator((current) => ({ ...current, renovation: value }))} propertyContext={{ propertyId: result.id, title: result.title, area: result.area, rooms: result.rooms, address: result.address, buildingType: result.buildingType }} /> : <div className="space-y-6 px-5 py-6 sm:px-8 sm:py-8">
          <div className="ui-card p-5"><div className="flex items-start justify-between gap-4"><div><p className="type-section-title">Ocena potencjału</p><p className="mt-1 text-sm leading-6 text-muted-foreground">Regułowa analiza potencjału inwestycyjnego — bez użycia modelu AI.</p></div><div className="rounded-xl border border-border bg-surface-elevated/70 px-3 py-2 text-right"><p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Pewność</p><p className="type-financial-standard mt-1 text-foreground">{percentage(analysis.confidence)}</p></div></div><p className="mt-5 text-sm leading-6 text-foreground/85">{analysis.summary}</p></div>
          <div className="grid gap-4 lg:grid-cols-2"><AnalysisList accent="emerald" label="Mocne strony" values={analysis.strengths} empty="Brak wyraźnych atutów na podstawie dostępnych danych." /><AnalysisList accent="amber" label="Słabe strony" values={analysis.weaknesses} empty="Nie wykryto słabych stron." /><AnalysisList accent="rose" label="Ryzyka" values={analysis.risks} empty="Nie wykryto istotnych ryzyk." /><AnalysisList accent="gold" label="Rekomendacje" values={analysis.recommendations} empty="Brak rekomendacji." /></div>
          <div className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2"><CalculatorResult label="Szacowany remont" value={`${calculatorCurrency(analysis.estimatedRenovation.min)} – ${calculatorCurrency(analysis.estimatedRenovation.max)}`} /><CalculatorResult label="Szacowany zysk" tone={analysis.estimatedProfit !== null && analysis.estimatedProfit >= 0 ? "positive" : analysis.estimatedProfit !== null ? "negative" : "neutral"} value={analysis.estimatedProfit === null ? "Brak danych" : calculatorCurrency(analysis.estimatedProfit)} /></div>
        </div>}
        {crmToast ? <div aria-live="polite" className="fixed bottom-5 left-1/2 z-[60] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-2xl border border-emerald-500/25 bg-surface-elevated px-4 py-3 text-sm font-medium text-foreground shadow-xl shadow-black/35"><span className="mr-2 inline-block size-2 rounded-full bg-emerald-400" />{crmToast}</div> : null}
      </DialogContent>
    </Dialog>
  );
}

export function ExpandableListingCard(props: { result: FilterResult; averagePricePerSqm: number | null; marketType: SearchFilter["marketType"]; filter?: SearchFilter | null; onOpen?: () => void; onCrmImported?: (propertyId: string) => void; onChanged?: () => void; variant?: "standalone" | "watcher"; hideLifecycleBadge?: boolean; autoOpen?: boolean; identityManagementAvailable?: boolean }) {
  const [traceId] = useState(createGalleryTraceId);
  const handleCardPointerCapture = (event: PointerEvent<HTMLDivElement>) => {
    captureGalleryTrace("GALLERY_CARD_POINTER_CAPTURE", event, props.result, props.result.galleryStatus ?? "NOT_REQUESTED", traceId);
  };
  const handleCardClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    captureGalleryTrace("GALLERY_CARD_CLICK_CAPTURE", event, props.result, props.result.galleryStatus ?? "NOT_REQUESTED", traceId);
  };
  // The Facebook Watcher embeds this card with its own "Napraw galerię" action already
  // wired to the Facebook-specific repair pipeline; rendering this second, generic
  // gallery request button there would enqueue a competing job against the same
  // listing instead of a genuinely separate feature.
  // A single hairline border around this whole wrapper — never the "contents"
  // display it replaces — is what makes the top card and the bottom
  // status/action panel below it read as one offer, not two stacked,
  // unrelated blocks. ExpandableListingCardContent's own article border is
  // suppressed (see its className) so exactly one border is ever visible.
  // The Facebook Watcher's own InboxItem <article> already owns that single
  // outer gold border for the whole listing (status/action panel + this
  // card together) — this wrapper must render borderless there, or the
  // listing would show two nested gold rectangles instead of one.
  const wrapperBorderClassName = props.variant === "watcher" ? "" : FINDER_CARD_BORDER_CLASSNAME;
  return <div className={wrapperBorderClassName} data-listing-id={props.result.id} data-testid="finder-card" onClickCapture={handleCardClickCapture} onPointerDownCapture={handleCardPointerCapture}><ExpandableListingCardContent {...props} />{props.variant === "watcher" ? null : <div className="space-y-3 px-5 pb-4 sm:px-8"><details className="rounded-xl border border-border/60 p-3"><summary className="cursor-pointer text-sm font-medium">Zdjęcia i galeria</summary><div className="mt-3"><GalleryRequestButton onChanged={props.onChanged} result={props.result} traceId={traceId} /></div></details><ListingAvailability result={props.result} onChanged={props.onChanged} />{props.filter && props.onChanged && ["ACTIVE", "REVIEW"].includes(props.result.lifecycleStatus ?? "") ? <RemoveMatchButton filterId={props.filter.id} result={props.result} onChanged={props.onChanged} /> : null}</div>}</div>;
}

function RemoveMatchButton({ filterId, result, onChanged }: { filterId: string; result: FilterResult; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    if (!window.confirm("Przenieść tę ofertę i połączone kopie do historii tego filtra? Zdjęcia, historia cen i CRM pozostaną. Kolejny skan może ponownie dopasować ofertę.")) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/flip-finder/search-filters/${encodeURIComponent(filterId)}/clear-results`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ listingId: result.id, includeLinkedCopies: true }) });
      const payload: unknown = await readJson(response);
      if (!response.ok) throw new Error(readMessage(payload, "Nie udało się usunąć oferty z dopasowań."));
      onChanged();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Nie udało się usunąć oferty z dopasowań."); }
    finally { setBusy(false); }
  };
  return <div className="border-t border-border/60 pt-3"><Button disabled={busy} onClick={() => void remove()} type="button" variant="outline" className="min-h-11 text-muted-foreground"><Trash2 aria-hidden className="size-4" />{busy ? "Usuwam…" : "Usuń z dopasowań"}</Button>{error ? <p role="alert" className="mt-2 text-sm text-destructive">{error}</p> : null}</div>;
}

/**
 * Publication age is shown as information. Older listings and listings not
 * recently confirmed by a scan are marked, never hidden for that reason.
 */
function ListingFreshness({ result, compact = false }: { result: FilterResult; compact?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const availabilityFresh = result.availabilityResult === "available" && Boolean(result.availabilityCheckedAt) && now - Date.parse(result.availabilityCheckedAt!) < 86_400_000;
  return <div className="space-y-1.5" data-testid="finder-card-freshness">
    <p className={`rounded-lg border px-2.5 py-2 text-xs font-medium ${availabilityFresh ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-amber-500/30 bg-amber-500/5 text-amber-800 dark:text-amber-200"}`} data-testid="finder-availability-status">{availabilityFresh ? "Dostępna w źródle" : result.availabilityResult === "explicit_removed" ? "Usunięta w źródle" : "Aktualność niepotwierdzona"}{result.availabilityCheckedAt ? ` · kontrola ${dateTime(result.availabilityCheckedAt)}` : " · brak kontroli strony"}</p>
    {!compact && result.latestPublishedAt ? <p className="flex min-w-0 items-start gap-2"><Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/65" /><span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">Odświeżono w źródle: {dateTime(result.latestPublishedAt)}</span></p> : null}
    <p className="flex min-w-0 items-start gap-2"><Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/65" /><span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">Ostatnio odczytano w skanie: {dateTime(result.lastSeenAt)}</span></p>
    <div className="flex flex-wrap gap-1.5 pt-0.5">
      {!compact && result.publicationAgeDays !== undefined ? <span className="rounded-full border border-border/60 px-2 py-0.5 text-xs font-semibold" data-testid="finder-card-age">{formatListingAge(result.publicationAgeDays ?? null)}</span> : null}
      {!compact && result.isOlderListing ? <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-200" data-testid="finder-card-older">Starsza oferta (ponad 30 dni)</span> : null}
      {!compact && result.verificationStale ? <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-200" data-testid="finder-card-unconfirmed">Aktualność niepotwierdzona{result.lastVerifiedDaysAgo !== null && result.lastVerifiedDaysAgo !== undefined ? ` (${result.lastVerifiedDaysAgo} dni)` : ""}</span> : null}
      {result.buildingQualification && result.buildingQualification.status !== "not_required" ? <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${result.buildingQualification.status === "confirmed" ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300" : "border-amber-500/40 text-amber-800 dark:text-amber-200"}`} data-testid="finder-card-building">{buildingQualificationLabel(result.buildingQualification)}</span> : null}
    </div>
  </div>;
}

function OpportunitySummary({ result }: { result: FilterResult }) {
  if (result.opportunityScore == null && result.expectedArv == null && result.estimatedProfit == null) return null;
  const enteredRange = result.hasPriceDrop && (result.underwriting?.decision === "GOOD" || result.underwriting?.decision === "HOT");
  return <div className="mt-3 rounded-2xl border border-border/70 bg-surface-elevated/50 p-3"><div className="grid grid-cols-2 gap-3"><Metric label="Decyzja" value={decisionLabelForUi(result.underwriting?.decision)} /><Metric label="Ocena inwestycji" value={result.underwriting ? `${result.underwriting.flipScore}/100` : result.opportunityScore == null ? "Brak" : `${result.opportunityScore}/100`} /><OpportunityFinancialMetric label="Sprzedaż bazowa" value={currency(result.underwriting?.scenarios.base.resaleValue ?? result.expectedArv ?? null)} /><OpportunityFinancialMetric label="Remont" value={currency(result.underwriting?.renovationTotal ?? result.estimatedRenovationCost ?? null)} /><OpportunityFinancialMetric label="Zysk bazowy" value={currency(result.underwriting?.profitBase ?? result.estimatedProfit ?? null)} /><OpportunityFinancialMetric label="Maks. cena zakupu" value={currency(result.underwriting?.maxPurchasePrice ?? null)} /><OpportunityFinancialMetric label="Zwrot z inwestycji (ROI)" value={result.underwriting?.roiBase == null ? "Brak" : percentage(result.underwriting.roiBase)} /><Metric label="Pewność" value={result.underwriting ? `${percentage(result.underwriting.confidenceScore)}` : result.dataConfidence ?? "Brak"} /></div>{result.hasPriceDrop && result.priceDropAmount ? <p className="mt-3 border-t border-border/70 pt-2 font-semibold">Cena spadła o {currency(result.priceDropAmount)}.{enteredRange ? " Oferta weszła w zakres opłacalności." : " Analiza inwestycyjna została przeliczona."}</p> : null}</div>;
}

function selectDealOfDay(results: FilterResult[]): FilterResult | null {
  return results.filter((result) => {
    const analysis = result.underwriting;
    if (!analysis || result.manualDecision === "REJECTED" || !["ACTIVE", "REVIEW"].includes(result.lifecycleStatus ?? "")) return false;
    return (analysis.decision === "HOT" || analysis.decision === "GOOD" || (analysis.decision === "REVIEW" && analysis.confidenceScore >= 70 && analysis.flipScore >= 75)) && result.price !== null;
  }).sort((left, right) => {
    const a = left.underwriting!; const b = right.underwriting!;
    return (b.flipScore + b.confidenceScore * 0.2 + (b.profitBase ?? 0) / 10_000) - (a.flipScore + a.confidenceScore * 0.2 + (a.profitBase ?? 0) / 10_000);
  })[0] ?? null;
}

function applySettings(result: FilterResult, settings: typeof DEFAULT_UNDERWRITING_SETTINGS): FilterResult {
  if (!result.underwriting) return result;
  const underwriting = calculateResultUnderwriting(result, settings);
  return { ...result, underwriting, opportunityScore: underwriting.flipScore, estimatedProfit: underwriting.profitBase, estimatedRoi: underwriting.roiBase };
}
function Placeholder() { return <div className="flex size-full items-center justify-center px-4 text-center text-sm text-muted-foreground">Brak zweryfikowanego zdjęcia</div>; }
function SafeImage({ alt, className, fill, sizes, src }: { alt: string; className?: string; fill?: boolean; sizes: string; src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Placeholder />;
  return <Image fill={fill} unoptimized alt={alt} className={className} onError={() => setFailed(true)} sizes={sizes} src={src} />;
}
function PriceHistoryPanel({ history, loading, error }: { history: PriceHistoryResponse | null; loading: boolean; error: string | null }) {
  if (loading) return <div className="px-5 py-8 text-sm text-muted-foreground sm:px-8">Ładowanie historii ceny…</div>;
  if (error) return <div className="px-5 py-8 sm:px-8"><p className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">{error}</p></div>;
  if (!history) return null;

  const previousPrice = [...history.history].reverse().find((entry) => entry.price !== null && entry.price !== history.currentPrice)?.price ?? null;
  const difference = history.currentPrice !== null && previousPrice !== null ? history.currentPrice - previousPrice : null;
  const percentageDifference = difference !== null && previousPrice !== null && previousPrice > 0 ? difference / previousPrice * 100 : null;
  const observations = history.history.filter((entry): entry is { price: number; capturedAt: string } => entry.price !== null).map((entry) => ({ price: entry.price, label: dateTime(entry.capturedAt) }));
  if (history.currentPrice !== null && observations.at(-1)?.price !== history.currentPrice) observations.push({ price: history.currentPrice, label: "Teraz" });

  return <div className="space-y-6 px-5 py-6 sm:px-8 sm:py-8">
    <div><p className="text-lg font-bold tracking-tight">Historia ceny</p><p className="mt-1 text-sm text-muted-foreground">Zmiany zapisane podczas kolejnych odczytów oferty.</p></div>
    <div className="grid gap-3 sm:grid-cols-4">
      <PriceMetric label="Obecna cena" value={currency(history.currentPrice)} />
      <PriceMetric label="Poprzednia cena" value={currency(previousPrice)} />
      <PriceMetric label="Różnica" tone={difference === null ? "neutral" : difference < 0 ? "down" : difference > 0 ? "up" : "neutral"} value={difference === null ? "—" : signedCurrency(difference)} />
      <PriceMetric label="Zmiana" tone={percentageDifference === null ? "neutral" : percentageDifference < 0 ? "down" : percentageDifference > 0 ? "up" : "neutral"} value={percentageDifference === null ? "—" : signedPercentage(percentageDifference)} />
    </div>
    {observations.length === 0 ? <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Brak cen do pokazania w historii tej oferty.</div> : <PriceHistoryChart points={observations} />}
    {history.history.length === 0 ? <p className="text-sm text-muted-foreground">Brak zapisanych snapshotów. Wykres pokazuje wyłącznie bieżącą cenę.</p> : <ol className="divide-y rounded-xl border border-border/70 text-sm">{[...history.history].reverse().map((entry) => <li className="flex items-center justify-between gap-4 px-4 py-3" key={entry.capturedAt}><span className="text-muted-foreground">{dateTime(entry.capturedAt)}</span><span className="font-semibold">{currency(entry.price)}</span></li>)}</ol>}
  </div>;
}
function PriceMetric({ label, value, tone = "neutral" }: { label: string; value: string; tone?: "neutral" | "down" | "up" }) { const toneClass = tone === "down" ? "border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-700 dark:text-emerald-300" : tone === "up" ? "border-rose-500/30 bg-rose-500/[0.07] text-rose-700 dark:text-rose-300" : "border-border/70 bg-muted/20"; return <div className={`rounded-xl border p-4 ${toneClass}`}><p className="text-xs text-muted-foreground">{label}</p><p className="type-financial-standard mt-1 text-lg font-bold tracking-tight tabular-nums">{value}</p></div>; }
function PriceHistoryChart({ points }: { points: Array<{ price: number; label: string }> }) { const width = 640; const height = 220; const padding = 28; const prices = points.map((point) => point.price); const min = Math.min(...prices); const max = Math.max(...prices); const range = max - min || 1; const coordinates = points.map((point, index) => ({ ...point, x: points.length === 1 ? width / 2 : padding + index * (width - padding * 2) / (points.length - 1), y: height - padding - (point.price - min) / range * (height - padding * 2) })); const line = coordinates.map((point) => `${point.x},${point.y}`).join(" "); return <section className="ui-chart p-4"><div className="mb-3 flex items-baseline justify-between gap-3"><p className="text-sm font-semibold">Zmiana ceny w czasie</p><p className="text-xs text-muted-foreground">{currency(min)} – {currency(max)}</p></div><svg aria-label="Wykres historii ceny" className="h-auto w-full" role="img" viewBox={`0 0 ${width} ${height}`}><line stroke="currentColor" className="text-border" strokeWidth="1" x1={padding} x2={width - padding} y1={height - padding} y2={height - padding} /><polyline fill="none" points={line} stroke="currentColor" className="text-primary" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" />{coordinates.map((point) => <circle className="fill-primary stroke-card" cx={point.x} cy={point.y} key={`${point.label}-${point.x}`} r="5" strokeWidth="3"><title>{`${point.label}: ${currency(point.price)}`}</title></circle>)}</svg><div className="mt-2 flex justify-between gap-4 text-xs text-muted-foreground"><span>{points[0]?.label}</span><span>{points.at(-1)?.label}</span></div></section>; }
function CalculatorInput({ label, value, onChange }: { label: string; value: number; onChange: (value: string) => void }) { return <label className="block"><span className="mb-1.5 block text-xs font-medium text-muted-foreground">{label}</span><div className="relative"><Input className="h-10 rounded-lg bg-background pr-10 text-sm" min="0" onChange={(event) => onChange(event.target.value)} step="any" type="number" value={value || ""} /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">zł</span></div></label>; }
function CalculatorComputed({ label, value }: { label: string; value: string }) { return <div><span className="mb-1.5 block text-xs font-medium text-muted-foreground">{label}</span><div className="flex h-10 items-center rounded-lg border border-border/70 bg-muted/50 px-3 text-sm font-semibold">{value}</div></div>; }
function CalculatorResult({ label, value, tone = "neutral" }: { label: string; value: string; tone?: "neutral" | "negative" | "warning" | "positive" }) { const toneClass = tone === "positive" ? "border-emerald-500/20 bg-emerald-500/[0.07] text-emerald-200" : tone === "negative" ? "border-red-500/20 bg-red-500/[0.07] text-red-200" : tone === "warning" ? "border-amber-500/20 bg-amber-500/[0.07] text-amber-100" : "border-border/70 bg-surface-elevated/55 text-foreground"; return <div className={`min-w-0 rounded-xl border p-3 ${toneClass}`}><p className="text-xs font-medium text-muted-foreground">{label}</p><p className="type-financial-standard mt-1">{value}</p></div>; }
function AnalysisList({ label, values, empty, accent }: { label: string; values: string[]; empty: string; accent: "emerald" | "amber" | "rose" | "gold" }) { const accentClass = accent === "emerald" ? "border-success/20 bg-success/[0.05]" : accent === "amber" ? "border-warning/20 bg-warning/[0.05]" : accent === "rose" ? "border-danger/20 bg-danger/[0.05]" : "border-gold/20 bg-gold/[0.05]"; return <section className={`rounded-2xl border p-4 ${accentClass}`}><h3 className="text-sm font-bold">{label}</h3><ul className="mt-3 space-y-2 text-sm leading-5 text-foreground/80">{values.length ? values.map((value) => <li className="flex gap-2" key={value}><span className="mt-2 size-1.5 shrink-0 rounded-full bg-current/70" />{value}</li>) : <li className="text-muted-foreground">{empty}</li>}</ul></section>; }
function SourceCount({ label, testId, active, onClick }: { label: string; testId: string; active: boolean; onClick: () => void }) { return <button aria-pressed={active} className={`min-w-0 max-w-full flex-[1_1_16rem] whitespace-normal break-words [overflow-wrap:anywhere] rounded-xl border px-3 py-2 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary ${active ? "bg-primary text-primary-foreground" : "bg-card"}`} data-testid={testId} onClick={onClick} type="button">{label}</button>; }
function Metric({ label, value }: { label: string; value: string }) { return <div className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-0.5 truncate font-medium">{value}</p></div>; }
function OpportunityFinancialMetric({ label, value }: { label: string; value: string }) { return <div className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="type-financial-standard mt-0.5 text-foreground" title={value}>{value}</p></div>; }
function DetailList({ label, values, empty }: { label: string; values: string[]; empty: string }) { return <div className="mt-4 text-sm"><p className="font-medium">{label}</p><p className="mt-1 text-muted-foreground">{values.length ? values.join(", ") : empty}</p></div>; }
// Specific, real reasons only — "review" and "unknown_*" are internal
// bookkeeping markers the "Do weryfikacji" list already covers, and a bare
// reason code (e.g. "max_price_per_sqm") tells an operator nothing on its
// own. filterDecision (server-computed, see filter-results.ts) is always a
// FRESH evaluation against the filter's current criteria, so these reasons
// can never be stale leftovers from a previous, different threshold.
function realRejectionReasons(result: FilterResult, filter: SearchFilter): string[] {
  const realReasons = result.matchReasons.filter((reason) => reason !== "review" && !reason.startsWith("unknown_"));
  return realReasons.map((reason) => describeRejectionReason(reason, result, filter));
}
function SourceBadge({ source }: { source: FilterResult["source"] }) { return <span className="rounded-full border border-border/60 bg-background/90 px-2.5 py-1 text-xs font-semibold shadow-sm backdrop-blur">{({ otodom: "Otodom", olx: "OLX", morizon: "Morizon", facebook: "Facebook", gratka: "Gratka", nieruchomosci_online: "Nieruchomosci-online.pl", domiporta: "Domiporta", sprzedajemy: "Sprzedajemy.pl", adresowo: "Adresowo.pl", oferty_net: "Oferty.net", szybko: "Szybko.pl", bezposrednio: "Bezposrednio.net.pl", domy: "Domy.pl", allegro_lokalnie: "Allegro Lokalnie", official_cooperative: "Spółdzielnie Łódź", official_uml: "UMŁ/BIP Łódź", official_auction: "Licytacje i syndycy" } as const)[source]}</span>; }
function StatusBadge({ status }: { status: FilterResult["listingStatus"] }) { return <span className="type-badge inline-flex items-center gap-1.5 rounded-full border border-success/25 bg-success/10 px-2.5 py-1 text-success"><span className="size-1.5 rounded-full bg-success" />{status === "active" ? "Aktywna" : status === "removed" ? "Usunięta" : status === "sold" ? "Sprzedana" : "Obserwowana"}</span>; }
function Badge({ label }: { label: string }) { return <span className="rounded-full bg-background/90 px-2.5 py-1 text-xs font-semibold text-foreground shadow-sm backdrop-blur">{label}</span>; }
function LifecycleBadge({ status }: { status: FilterResult["lifecycleStatus"] }) { const label = status === "REVIEW" ? "DO OCENY" : status === "STALE" ? "NIEAKTUALNA" : status === "ARCHIVED" ? "ARCHIWALNA" : status === "REJECTED" ? "ODRZUCONA" : "AKTYWNA"; return <span className="rounded-full border border-border/60 bg-background/90 px-2.5 py-1 text-xs font-semibold shadow-sm backdrop-blur">{label}</span>; }
function ReviewBucket({ label, count }: { label: string; count: number }) { return <span className="rounded-full border border-border/60 bg-muted/30 px-2 py-1">{label}: {count}</span>; }
function reviewCounts(results: FilterResult[]): Record<"TOP" | "HIGH" | "MEDIUM" | "LOW", number> {
  return results.reduce((counts, result) => {
    const priority = result.opportunityPriority ?? "LOW";
    counts[priority] += 1;
    return counts;
  }, { TOP: 0, HIGH: 0, MEDIUM: 0, LOW: 0 });
}
function calculatorCurrency(value: number): string { return new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN", maximumFractionDigits: 0 }).format(value); }
function signedCurrency(value: number): string { return `${value > 0 ? "+" : ""}${calculatorCurrency(value)}`; }
function percentage(value: number): string { return `${new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 }).format(value)}%`; }
function decisionLabelForUi(value: string | null | undefined): string { return ({ HOT: "BARDZO DOBRA", GOOD: "DOBRA", REVIEW: "DO OCENY", TOO_EXPENSIVE: "ZA DROGA", REJECT: "ODRZUĆ" } as Record<string, string>)[value ?? ""] ?? "DO ANALIZY"; }
function signedPercentage(value: number): string { return `${value > 0 ? "+" : ""}${percentage(value)}`; }
function roiTone(value: number): "negative" | "warning" | "positive" { return value < 10 ? "negative" : value <= 20 ? "warning" : "positive"; }
function currency(value: number | null): string { return typeof value === "number" && Number.isFinite(value) && value > 0 ? new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN", maximumFractionDigits: 0 }).format(value) : "—"; }
function currencyPerSqm(value: number | null): string { const formatted = currency(value); return formatted === "—" ? formatted : `${formatted}/m²`; }
function measure(value: number | null, unit: string): string { return typeof value === "number" && Number.isFinite(value) && value > 0 ? `${new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 }).format(value)} ${unit}` : "—"; }
function dateTime(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("pl-PL", { dateStyle: "short", timeStyle: "short" }).format(date); }
async function readJson(response: Response): Promise<unknown> { try { return await response.json(); } catch { return null; } }
function readMessage(value: unknown, fallback: string): string { return value !== null && typeof value === "object" && "message" in value && typeof value.message === "string" && value.message.trim() ? value.message : fallback; }
function isDeletedHistoryResponse(value: unknown): value is { deletedListings: number } { return value !== null && typeof value === "object" && "deletedListings" in value && typeof value.deletedListings === "number"; }
function isUpdatedPropertyImport(value: unknown): boolean { return value !== null && typeof value === "object" && "status" in value && value.status === "updated"; }
function isPropertyImportResponse(value: unknown): value is { status: "created" | "updated"; propertyId: string } { return value !== null && typeof value === "object" && "status" in value && (value.status === "created" || value.status === "updated") && "propertyId" in value && typeof value.propertyId === "string" && value.propertyId.trim().length > 0; }
function isPriceHistoryResponse(value: unknown): value is PriceHistoryResponse { return value !== null && typeof value === "object" && "listingId" in value && typeof value.listingId === "string" && "currentPrice" in value && (value.currentPrice === null || typeof value.currentPrice === "number") && "history" in value && Array.isArray(value.history) && value.history.every((entry) => entry !== null && typeof entry === "object" && "price" in entry && (entry.price === null || typeof entry.price === "number") && "capturedAt" in entry && typeof entry.capturedAt === "string"); }
function isMarketIntelligence(value: unknown): value is MarketIntelligence { return value !== null && typeof value === "object" && "listingId" in value && typeof value.listingId === "string" && "comparableCount" in value && typeof value.comparableCount === "number" && "comparables" in value && Array.isArray(value.comparables) && "currentPricePerSqm" in value && (value.currentPricePerSqm === null || typeof value.currentPricePerSqm === "number"); }
function isResultsResponse(value: unknown): value is ResultsResponse { return value !== null && typeof value === "object" && "filter" in value && "results" in value && Array.isArray(value.results) && "total" in value && typeof value.total === "number" && "newMatches" in value && typeof value.newMatches === "number" && "lastScan" in value && "sourceScans" in value && Array.isArray(value.sourceScans) && (!("buildingVerificationResults" in value) || Array.isArray(value.buildingVerificationResults)); }
