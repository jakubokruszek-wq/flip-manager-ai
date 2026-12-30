"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Coins, Copy, DoorOpen, MapPin, Pause, Pencil, Play, Radio, Ruler, SlidersHorizontal, Trash2, XIcon } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";

import {
  canRunManualScan,
  waitForCollectorBootstrap,
  summarizeStartTrace,
  dashboardCount,
  filterResultsHref,
  NO_SCANS_MESSAGE,
  scanNoOffersMessage,
} from "@/features/flip-finder/dashboard";
import { OTODOM_AUTOMATION_BLOCKED_MESSAGE } from "@/features/flip-finder/otodom-search-response";
import type {
  SearchFilterListItem,
  SearchFilterListResponse,
  SearchFilterScan,
} from "@/features/flip-finder/search-filter-contract";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { MetricCard } from "@/components/ui/metric-card";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InlineFilterResults } from "@/features/flip-finder/components/inline-filter-results";
import { ScanProgressPanel, VisionCostPanel } from "@/features/flip-finder/components/scan-progress-panel";
import { hasActiveBackendWork, hasQueuedOrRunningFacebookWork, isAwaitingContinuation, type ScanProgressResponse } from "@/features/flip-finder/scan-progress";
import { fetchScanProgress, waitUntilScanTerminal } from "@/features/flip-finder/scan-progress-client";
import { observeFinderRuns } from "@/features/flip-finder/finder-run-observer";
import { facebookAccountingUiTotals, type FacebookScanAccounting } from "@/features/facebook-worker/scan-accounting";
import { activeFilterSources } from "@/features/flip-finder/source-availability";
import { listingScanStatsGroups, olxSourceResultsFromProgress, type ListingScanStats } from "@/features/flip-finder/olx-batch";

type ScanResponse = {
  runId?: string;
  status?: "queued" | "running" | "completed" | "partial" | "failed";
  scannedCount: number;
  matchedCount: number;
  newCount: number;
  updatedCount: number;
  priceDropCount: number;
  matchDiagnostics?: MatchDiagnostics;
  rejectionBreakdown?: RejectionBreakdown;
  warnings?: string[];
  partialReason?: string | null;
  exactCount?: number;
  sellPropertyCount?: number;
  persistedCount?: number;
  search?: { tilesSeen: number; expectedQueries?: number; queriesExecuted?: number; parentVerified?: number; parentUnverified?: number };
  mainFeed?: { collected: number; identityExact: number; identityUnverified: number; sellProperty: number; rentProperty: number; otherExact: number; matched: number; review: number; hardRejectedUnique: number };
  hardRejectReasons?: Record<string, number>;
  accounting?: FacebookScanAccounting | null;
  accountingMode?: "AUTHORITATIVE" | "LEGACY";
  accountingError?: "FACEBOOK_ACCOUNTING_INVARIANT_FAILED" | null;
  sourceResults?: Array<{
    source: string;
    status: "pending" | "completed" | "failed";
    fetched?: number;
    normalized?: number;
    rejected?: number;
    matched?: number;
    warnings?: string[];
    errorMessage: string | null;
    matchDiagnostics?: MatchDiagnostics;
    /** OLX worker path: source data and filter outcome counted separately. */
    stats?: ListingScanStats;
  }>;
};

type RejectionBreakdown = {
  identityUnverified?: number;
  searchParentUnverified?: number;
  buildingTypeUnverified?: number;
  rent?: number;
  ageCutoff?: number;
  outsideLodz?: number;
  tenement?: number;
  duplicate?: number;
  other?: number;
};

type MatchDiagnostics = {
  rejectedByPrice: number;
  rejectedByPricePerSqm: number;
  rejectedByRooms: number;
  rejectedByDistrict: number;
  rejectedByArea: number;
  rejectedByBuildingType: number;
  matched: number;
};

type CollectorValidationCheck = { ok: boolean; status?: string; error?: string; [key: string]: unknown };
type CollectorValidation = {
  ok: boolean;
  pairing: CollectorValidationCheck;
  heartbeat: CollectorValidationCheck;
  backendReadiness: CollectorValidationCheck;
  backgroundToContentScript: CollectorValidationCheck;
  contentScriptResponse: CollectorValidationCheck;
  firstFailedHop: string | null;
  error: string | null;
};

export function FlipFinderPage() {
  const searchParams = useSearchParams();
  const requestedFilterId = searchParams.get("activeFilter");
  const deepLinkListingId = searchParams.get("listing");
  const [data, setData] = useState<SearchFilterListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryFilterId, setRetryFilterId] = useState<string | null>(null);
  const [scanningFilterIds, setScanningFilterIds] = useState<Set<string>>(new Set());
  const [resultsRevision, setResultsRevision] = useState(0);
  const [lastScanDiagnostics, setLastScanDiagnostics] = useState<{ filter: SearchFilterListItem; response: ScanResponse } | null>(null);
  const [scanProgress, setScanProgress] = useState<ScanProgressResponse | null>(null);
  const [activeScanRunId, setActiveScanRunId] = useState<string | null>(null);
  const [progressFilterId, setProgressFilterId] = useState<string | null>(null);
  const [observedRun, setObservedRun] = useState<{ filterId: string; progress: ScanProgressResponse | null } | null>(null);
  const [observationError, setObservationError] = useState<{ filterId: string; message: string } | null>(null);
  const [startTrace, setStartTrace] = useState<StartTrace | null>(null);
  const [validatingCollector, setValidatingCollector] = useState(false);
  const [collectorValidation, setCollectorValidation] = useState<{ requestId: string; pageBootstrap: boolean; bootstrapBackground: boolean; result: CollectorValidation | null; error: string | null } | null>(null);
  const [externalPingResult, setExternalPingResult] = useState<{ requestId: string; ok: boolean; error?: string } | null>(null);
  const [clearResultsOpen, setClearResultsOpen] = useState(false);
  const [filterSettingsOpen, setFilterSettingsOpen] = useState(false);
  const [clearingResults, setClearingResults] = useState(false);
  const [clearResultsError, setClearResultsError] = useState<string | null>(null);
  const scanningFilterIdsRef = useRef(new Set<string>());
  const clearingResultsRef = useRef(false);
  // Cancels only the client's own progress polling on unmount -- the
  // background worker this run id refers to keeps running server-side
  // regardless, exactly as it must.
  const pollingAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => pollingAbortRef.current?.abort();
  }, []);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/flip-finder/search-filters", { cache: "no-store" });
      const payload: unknown = await readJson(response);

      if (!response.ok || !isSearchFilterListResponse(payload)) {
        throw new Error(readMessage(payload, "Nie udało się pobrać danych Flip Findera."));
      }

      setData(payload);
      setError(null);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Nie udało się pobrać danych Flip Findera.",
      );
    }
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void load();
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [load]);

  const activeFilter = data?.filters.find((filter) => filter.id === requestedFilterId) ?? data?.filters.find((filter) => filter.isActive) ?? data?.filters[0] ?? null;
  const selectedFilterId = activeFilter?.id ?? null;
  const manualMonitoring = selectedFilterId !== null && scanningFilterIds.has(selectedFilterId);
  useEffect(() => {
    if (!selectedFilterId || manualMonitoring) return;
    const controller = new AbortController();
    void observeFinderRuns(selectedFilterId, controller.signal, {
      onProgress: (progress) => {
        // A manual click may happen while an observation GET is in flight,
        // before React runs the effect cleanup. Never overwrite that run.
        if (scanningFilterIdsRef.current.has(selectedFilterId)) return;
        setObservedRun({ filterId: selectedFilterId, progress });
      },
      onError: (message) => {
        if (!scanningFilterIdsRef.current.has(selectedFilterId)) setObservationError(message ? { filterId: selectedFilterId, message } : null);
      },
    });
    return () => controller.abort();
  }, [selectedFilterId, manualMonitoring]);

  const scanFilter = async (filter: SearchFilterListItem) => {
    if (
      !canRunManualScan(filter.isActive, scanningFilterIdsRef.current.has(filter.id)) ||
      scanningFilterIdsRef.current.has(filter.id)
    ) {
      return;
    }

    scanningFilterIdsRef.current.add(filter.id);
    setScanningFilterIds((current) => new Set(current).add(filter.id));
    setError(null);
    setNotice(null);
    setRetryFilterId(null);
    setActiveScanRunId(null);
    setProgressFilterId(filter.id);
    setObservedRun(null);
    setScanProgress(null);
    pollingAbortRef.current?.abort();
    pollingAbortRef.current = new AbortController();
    const scanSignal = pollingAbortRef.current.signal;
    const requestId = crypto.randomUUID();
    traceStage(requestId, "BUTTON_CLICKED", "PASS");

    let waitingForWorker = false;
    try {
      traceStage(requestId, "POST_SCAN_SENT", "PASS");
      const response = await fetchWithTimeout(`/api/flip-finder/search-filters/${filter.id}/scan`, {
        method: "POST",
        signal: scanSignal,
      }, 20_000);
      traceStage(requestId, "POST_SCAN_RESPONSE", response.ok ? "PASS" : "FAIL", response.ok ? undefined : `HTTP_${response.status}`);
      const payload: unknown = await readJson(response);
      scanSignal.throwIfAborted();

      if (response.status === 429) {
        throw new Error("Skan tego filtra już trwa.");
      }

      if (!response.ok || !isScanResponse(payload)) {
        throw new Error(scanErrorMessage(response.status, payload));
      }

      setLastScanDiagnostics({ filter, response: payload });
      let initialProgress: ScanProgressResponse | null = null;
      if (payload.runId) {
        traceStage(requestId, "NEW_SCAN_RUN_ID", "PASS");
        setActiveScanRunId(payload.runId);
        initialProgress = await fetchScanProgress(payload.runId, { signal: scanSignal }).catch(() => null);
        scanSignal.throwIfAborted();
        if (initialProgress) setScanProgress(initialProgress);
      }

      if (payload.status === "running" && payload.runId) {
        if (initialProgress && !hasActiveBackendWork(initialProgress) && !isAwaitingContinuation(initialProgress)) {
          setNotice(`Skan zakończony. Znaleziono ${formatNumber(initialProgress.totals.matched)} dopasowań.`);
          await load();
          setResultsRevision((current) => current + 1);
          return;
        }
        waitingForWorker = true;
        if (initialProgress && hasQueuedOrRunningFacebookWork(initialProgress)) {
          setNotice("Facebook Watcher zbiera jeszcze nowe oferty w tle. Pozostałe źródła zakończyły swój bieżący przebieg.");
        }
        void monitorScanRun(filter.id, payload.runId);
        await load();
        setResultsRevision((current) => current + 1);
        return;
      }

      if (payload.status === "partial") {
        const failures = payload.sourceResults?.filter((result) => result.status === "failed") ?? [];
        if (failures.length) {
          setNotice(`Skan zakończył się częściowo. Zapisano oferty z działających źródeł. Błąd: ${failures.map((result) => `${result.source}${result.errorMessage ? ` — ${result.errorMessage}` : ""}`).join("; ")}`);
        } else {
        setNotice("Skan zakończył się częściowo. Część ofert została zapisana.");
        }
      } else {
        setNotice(
          `Skan zakończony. Znaleziono ${formatNumber(payload.newCount)} nowych dopasowań ` +
            `(${formatNumber(payload.scannedCount)} sprawdzonych, ` +
            `${formatNumber(payload.updatedCount)} zaktualizowanych, ` +
            `${formatNumber(payload.priceDropCount)} obniżek).`,
        );
      }

      await load();
      setResultsRevision((current) => current + 1);
    } catch (reason) {
      if (scanSignal.aborted) return;
      const scanMessage = reason instanceof Error ? reason.message : "";
      traceStage(requestId, "START_FAILED", "FAIL", safeTraceError(scanMessage));
      setStartTrace(readStartTrace());
      setRetryFilterId(
        scanMessage === OTODOM_AUTOMATION_BLOCKED_MESSAGE ? filter.id : null,
      );
      setError(reason instanceof Error ? reason.message : "Nie udało się wykonać skanu.");
    } finally {
      if (!waitingForWorker) finishScanning(filter.id);
    }
  };

  const validateCollector = async (filter: SearchFilterListItem) => {
    if (validatingCollector) return;
    setValidatingCollector(true);
    setCollectorValidation(null);
    setError(null);
    setNotice("Łączenie z Flip Collectorem i sprawdzanie gotowości...");
    const requestId = crypto.randomUUID();
    traceStage(requestId, "VALIDATE_CLICKED", "PASS");
    if (!filter.sources.includes("facebook")) {
      setCollectorValidation({ requestId, pageBootstrap: false, bootstrapBackground: false, result: null, error: "FILTER_HAS_NO_FACEBOOK_SOURCE" });
      setNotice("Collector nie jest gotowy do skanu.");
      setValidatingCollector(false);
      return;
    }
    try {
      const bootstrap = await requestCollectorBridgePing(requestId);
      if (!bootstrap.ok) {
        setCollectorValidation({ requestId, pageBootstrap: false, bootstrapBackground: false, result: null, error: bootstrap.error || "BOOTSTRAP_NOT_READY" });
        setNotice("Collector nie jest gotowy do skanu.");
        return;
      }
      const response = await requestCollectorMessage("FLIP_COLLECTOR_VALIDATE_REQUEST", "FLIP_COLLECTOR_VALIDATE_RESULT", requestId, {}, "COLLECTOR_VALIDATION_RESPONSE", 30_000);
      const validation = response.validation || null;
      const ready = response.ok === true && validation?.ok === true;
      setCollectorValidation({ requestId, pageBootstrap: true, bootstrapBackground: response.ok === true, result: validation, error: ready ? null : validation?.error || response.error || "COLLECTOR_VALIDATION_FAILED" });
      setNotice(ready ? "Collector gotowy do skanu." : "Collector nie jest gotowy do skanu.");
    } catch (reason) {
      setCollectorValidation({ requestId, pageBootstrap: true, bootstrapBackground: false, result: null, error: reason instanceof Error ? reason.message : "COLLECTOR_VALIDATION_FAILED" });
      setNotice("Collector nie jest gotowy do skanu.");
    } finally {
      setValidatingCollector(false);
    }
  };

  const testDirectExternalChannel = async () => {
    const requestId = crypto.randomUUID();
    const runtime = (globalThis as typeof globalThis & { chrome?: { runtime?: { sendMessage?: (id: string, message: unknown, callback: (response?: { ok?: boolean; requestId?: string; error?: string }) => void) => void } } }).chrome?.runtime;
    if (!runtime?.sendMessage) { setExternalPingResult({ requestId, ok: false, error: "EXTERNAL_RUNTIME_UNAVAILABLE" }); return; }
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(() => { setExternalPingResult({ requestId, ok: false, error: "EXTERNAL_PING_TIMEOUT" }); resolve(); }, 3_000);
      runtime.sendMessage!("koaaacaocmeohmajkpmblkmleedjeeih", { type: "FLIP_COLLECTOR_EXTERNAL_PING", requestId }, (response) => {
        window.clearTimeout(timer);
        setExternalPingResult({ requestId, ok: response?.ok === true && response.requestId === requestId, error: response?.ok === true ? undefined : response?.error || "EXTERNAL_PING_FAILED" });
        resolve();
      });
    });
  };
  void validateCollector;
  void testDirectExternalChannel;

  const finishScanning = (filterId: string) => {
    scanningFilterIdsRef.current.delete(filterId);
    setScanningFilterIds((current) => {
      const next = new Set(current);
      next.delete(filterId);
      return next;
    });
  };

  const stopScan = async (filter: SearchFilterListItem) => {
    const runId = activeScanRunId;
    if (!runId || !scanningFilterIdsRef.current.has(filter.id)) return;
    pollingAbortRef.current?.abort();
    setNotice("Zatrzymywanie…");
    try {
      const response = await fetch(`/api/flip-finder/scans/${runId}/cancel`, { method: "POST" });
      const payload: unknown = await readJson(response);
      if (!response.ok) throw new Error(readMessage(payload, "Nie udało się zatrzymać skanu."));
      setNotice("Zatrzymano");
      finishScanning(filter.id);
      const progress = await fetchScanProgress(runId).catch(() => null);
      if (progress) setScanProgress(progress);
      await load();
      setResultsRevision((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Nie udało się zatrzymać skanu.");
    }
  };

  const clearResults = async (filter: SearchFilterListItem) => {
    if (clearingResultsRef.current) return;
    clearingResultsRef.current = true;
    setClearingResults(true);
    setClearResultsError(null);
    try {
      const response = await apiFetch(`/api/flip-finder/search-filters/${filter.id}/clear-results`, { method: "POST", credentials: "same-origin" });
      const payload: unknown = await readJson(response);
      if (!response.ok) throw new Error(readMessage(payload, "Nie udało się wyczyścić wyników."));
      const archivedCount = isRecordWithArchivedCount(payload) ? payload.archivedCount : 0;
      const bySource = isRecordWithArchivedCount(payload) && payload.bySource ? Object.entries(payload.bySource).map(([source, count]) => `${source}: ${count}`).join(", ") : "";
      setNotice(archivedCount > 0 ? `Wyniki ukryto. Ukryte oferty: ${archivedCount}${bySource ? ` (${bySource})` : ""}. Historia i CRM pozostają zachowane.` : "Brak ofert do wyczyszczenia.");
      setClearResultsOpen(false);
      setResultsRevision((current) => current + 1);
      // Deliberately NOT reset here (unlike the catch branch below): resetting
      // this ref immediately re-arms the guard before React has necessarily
      // re-rendered and removed the dialog/confirm button from the DOM, so a
      // rapid extra click landing in that window could still reach a fresh
      // clearResults() call and fire a genuine second mutation even though
      // the operation already succeeded -- reproduced live (not assumed):
      // a real Playwright click immediately after the success toast appeared
      // intermittently sent a second POST before this fix. The guard now
      // only ever resets on failure (where the dialog stays open and a retry
      // must be possible) or when the dialog is explicitly reopened.
      clearingResultsRef.current = true;
      setClearingResults(false);
    } catch (reason) {
      setClearResultsError(reason instanceof Error ? reason.message : "Nie udało się wyczyścić wyników.");
      clearingResultsRef.current = false;
      setClearingResults(false);
    }
  };

  const monitorScanRun = async (filterId: string, runId: string) => {
    const signal = pollingAbortRef.current?.signal;
    if (!signal) return;
    try {
      const payload = await waitUntilScanTerminal(runId, signal, 1_000, (progress) => {
        setScanProgress(progress);
        if (isAwaitingContinuation(progress)) setNotice(progress.continuation?.ready ? "Wznawianie pozostałych źródeł tego samego skanu…" : "Skan oczekuje na kontynuację lub upłynięcie retry/backoff.");
      });
      if (signal.aborted) return;
      setNotice(payload.status === "partial" || payload.status === "failed" ? "Skan zakończył się z błędami. Zapisane oferty pozostają dostępne." : `Skan zakończony. Znaleziono ${formatNumber(payload.totals.matched)} dopasowań.`);
      await load();
      setResultsRevision((current) => current + 1);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : "Nie udało się odczytać postępu skanu.");
    } finally {
      finishScanning(filterId);
    }
  };

  const manageFilter = async (filter: SearchFilterListItem, action: "toggle" | "duplicate" | "delete") => {
    setError(null);
    setNotice(null);
    const endpoint = action === "delete"
      ? `/api/flip-finder/search-filters/${filter.id}`
      : `/api/flip-finder/search-filters/${filter.id}/${action}`;
    const response = await fetch(endpoint, { method: action === "delete" ? "DELETE" : "POST" });
    const payload: unknown = response.status === 204 ? null : await readJson(response);

    if (!response.ok) {
      throw new Error(readMessage(payload, "Nie udało się wykonać operacji na filtrze."));
    }

    await load();
    setNotice(
      action === "delete"
        ? "Filtr został usunięty."
        : action === "duplicate"
          ? "Utworzono kopię filtra."
          : filter.isActive
            ? "Filtr został wstrzymany."
            : "Filtr został wznowiony.",
    );
  };

  if (data === null && error === null) {
    return <DashboardLoadingState />;
  }

  if (data === null) {
    return <DashboardErrorState message={error ?? "Nie udało się pobrać danych Flip Findera."} onRetry={load} />;
  }

  // Both manual ACKs and GET discovery identify Finder-owned runs explicitly.
  // The legacy lastScan row can belong to Watcher and is never followed.
  const manualProgress = progressFilterId === selectedFilterId && scanProgress?.runId === activeScanRunId ? scanProgress : null;
  const visibleScanProgress = manualMonitoring ? manualProgress : observedRun?.filterId === selectedFilterId ? observedRun.progress : manualProgress;
  const latestProgressResponse = activeFilter && visibleScanProgress
    ? scanResponseFromProgress(visibleScanProgress)
    : null;
  const displayedScanResult = latestProgressResponse && activeFilter
    ? { filter: activeFilter, response: latestProgressResponse }
    : lastScanDiagnostics?.filter.id === selectedFilterId ? lastScanDiagnostics : null;
  void collectorValidation;
  void externalPingResult;

  return (
    <div className="space-y-6 sm:space-y-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-heading text-3xl font-semibold tracking-tight">Flip Finder</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Oferty są wyszukiwane wyłącznie według zapisanych filtrów.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button nativeButton={false} render={<Link href="/facebook-watcher/groups" />} variant="outline">
            Dodaj grupę Facebook
          </Button>
          <Button nativeButton={false} render={<Link href="/flip-finder/filters/new" />}>
            Nowy filtr
          </Button>
        </div>
      </header>

      {activeFilter ? (
        <Card className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold">{activeFilter.name}</h2>
                <FilterStatusBadge isActive={activeFilter.isActive} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                className="h-11 px-5 text-sm"
                disabled={!canRunManualScan(activeFilter.isActive, scanningFilterIds.has(activeFilter.id))}
                onClick={() => void scanFilter(activeFilter)}
              >
                {scanningFilterIds.has(activeFilter.id) ? "Skanowanie…" : "Skanuj oferty"}
              </Button>
              {scanningFilterIds.has(activeFilter.id) ? <Button className="h-11" onClick={() => void stopScan(activeFilter)} variant="destructive">Zatrzymaj skanowanie</Button> : null}
              <Button className="h-11" onClick={() => { clearingResultsRef.current = false; setClearResultsError(null); setClearResultsOpen(true); }} type="button" variant="outline">Wyczyść wyniki</Button>
              <Button aria-haspopup="dialog" className="h-11" onClick={() => setFilterSettingsOpen(true)} type="button" variant="outline">
                <SlidersHorizontal aria-hidden className="text-gold" />
                Ustawienia filtra
              </Button>
            </div>
          </div>
          {observationError?.filterId === activeFilter.id ? <p role="alert" className="text-sm text-destructive">{observationError.message} Ostatni odczyt może być nieaktualny.</p> : null}
          {visibleScanProgress ? <ScanProgressPanel progress={visibleScanProgress} /> : null}
          <InlineFilterResults deepLinkListingId={deepLinkListingId} key={`${activeFilter.id}-${resultsRevision}`} filterId={activeFilter.id} />
          {visibleScanProgress ? <details className="rounded-xl border border-border/60 p-3"><summary className="cursor-pointer text-sm font-medium text-muted-foreground">Koszty analizy zdjęć</summary><div className="mt-3"><VisionCostPanel progress={visibleScanProgress} /></div></details> : null}
          <FilterSettingsDialog filter={activeFilter} onAction={manageFilter} onOpenChange={setFilterSettingsOpen} open={filterSettingsOpen} />
          <Dialog onOpenChange={(open) => { if (!clearingResults) setClearResultsOpen(open); }} open={clearResultsOpen}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Wyczyścić aktualne wyniki?</DialogTitle>
                <DialogDescription>
                  Oferty zostaną ukryte w aktywnych wynikach tego filtra ze wszystkich portali. Karta łącząca kopie z kilku portali (np. OLX i Otodom) zostanie ukryta razem ze wszystkimi kopiami. Nic nie zostanie trwale usunięte; historia cen, zdjęcia i dane CRM pozostaną zachowane.
                </DialogDescription>
              </DialogHeader>
              {clearResultsError ? <p className="text-sm text-destructive">{clearResultsError}</p> : null}
              <DialogFooter>
                <Button disabled={clearingResults} onClick={() => setClearResultsOpen(false)} variant="outline">
                  Anuluj
                </Button>
                <Button disabled={clearingResults} onClick={() => void clearResults(activeFilter)} variant="destructive">
                  {clearingResults ? "Wyczyszczam…" : "Wyczyść"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </Card>
      ) : (
        <section className="rounded-xl border border-dashed bg-card p-6 text-center">
          <h2 className="font-semibold">Utwórz pierwszy filtr wyszukiwania</h2>
          <p className="mt-2 text-sm text-muted-foreground">Po zapisaniu filtra w tym miejscu pojawią się dopasowane oferty.</p>
        </section>
      )}

      {notice ? (
        <p
          aria-live="polite"
          className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300"
        >
          {notice}
        </p>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <p>{error}</p>
          {startTrace ? <details className="mt-3 text-xs"><summary className="cursor-pointer font-semibold">Szczegóły diagnostyczne</summary><StartTraceSummary trace={startTrace} /></details> : null}
          {retryFilterId ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                disabled={scanningFilterIds.has(retryFilterId)}
                onClick={() => {
                  const filter = data.filters.find((item) => item.id === retryFilterId);
                  if (filter) {
                    void scanFilter(filter);
                  }
                }}
                size="sm"
                variant="outline"
              >
                Spróbuj ponownie
              </Button>
              <Button
                nativeButton={false}
                render={<Link href="/properties/new" />}
                size="sm"
                variant="outline"
              >
                Importuj ofertę z linku
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {displayedScanResult ? (
        <ScanResultPanel filter={displayedScanResult.filter} response={displayedScanResult.response} />
      ) : null}

      <section aria-label="Statystyki Flip Findera" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <StatisticCard label="Aktywne filtry" value={data.summary.activeFilters ?? 0} />
        <StatisticCard label="Wstrzymane filtry" value={data.summary.pausedFilters ?? 0} />
        <StatisticCard label="Baza ofert — aktywne" value={data.summary.activeListings ?? 0} />
        <StatisticCard label="Usunięte / nieaktywne" value={data.summary.removedListings ?? 0} />
        <StatisticCard label="Łączna historia" value={data.summary.listingsCount ?? 0} />
        <StatisticCard label="Nowe w ostatnim skanie" value={data.summary.newMatches ?? 0} />
      </section>

      <LatestScanPanel progress={visibleScanProgress} filter={activeFilter} />

      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold">Ostatnie filtry</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Skanuj zapisane konfiguracje i przejdź do dopasowanych ofert.
            </p>
          </div>
          <Button
            nativeButton={false}
            size="sm"
            variant="outline"
            render={<Link href="/flip-finder/filters" />}
          >
            Zarządzaj filtrami
          </Button>
        </div>

        {data.filters.length === 0 ? (
          <EmptyFiltersState />
        ) : (
          <ul className="mt-5 space-y-3">
            {data.filters.slice(0, 5).map((filter) => {
              const scanning = scanningFilterIds.has(filter.id);
              const canScan = canRunManualScan(filter.isActive, scanning);

              return (
                <li key={filter.id} className="rounded-xl border bg-muted/20 p-4">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-medium">{filter.name}</h3>
                        <FilterStatusBadge isActive={filter.isActive} />
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {formatFilterLocation(filter)}
                      </p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        {filter.priceMax !== null ? (
                          <span>Maks. cena: {formatCurrency(filter.priceMax)}</span>
                        ) : null}
                        {filter.minPricePerSqm != null ? <span>Min. cena/m²: {formatCurrency(filter.minPricePerSqm)}</span> : null}
                        {filter.maxPricePerSqm !== null ? (
                          <span>Maks. cena/m²: {formatCurrency(filter.maxPricePerSqm)}</span>
                        ) : null}
                        {filter.countsError ? (
                          <span className="text-destructive" role="alert">Nie udało się policzyć ofert: {filter.countsError}</span>
                        ) : (
                          <span>Widoczne oferty: {formatNumber(filter.totalMatches ?? 0)}</span>
                        )}
                        {filter.visibleCounts && !filter.countsError ? (
                          <span>Dopasowane: {formatNumber(filter.visibleCounts.matched)} · Do oceny: {formatNumber(filter.visibleCounts.review)} · Weryfikacja budynku: {formatNumber(filter.visibleCounts.buildingVerification)}</span>
                        ) : null}
                        <span>Nowe w ostatnim skanie: {formatNumber(filter.newMatches ?? 0)}</span>
                      </div>
                      {/* filter.lastScannedAt (search_filters.last_scanned_at) is
                          written exclusively by Finder's own runManualOtodomScan,
                          never by the Watcher's scheduler -- unlike filter.lastScan
                          (the most recent source_scans row for this filter from ANY
                          origin), this can never surface a Watcher-owned run's
                          timestamp under a label that reads as Finder's own. */}
                      <p className="text-xs text-muted-foreground">
                        {filter.lastScannedAt
                          ? `Ostatnie przeliczenie zapisanych ofert: ${formatDateTime(filter.lastScannedAt)}`
                          : "Przeliczenie nie zostało jeszcze uruchomione."}
                      </p>
                      {!filter.isActive ? (
                        <p className="text-xs text-muted-foreground">
                          Wstrzymany filtr nie może zostać uruchomiony.
                        </p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        disabled={!canScan}
                        onClick={() => void scanFilter(filter)}
                        size="sm"
                      >
                        {scanning ? "Skanowanie…" : "Skanuj teraz"}
                      </Button>
                      <Button
                        nativeButton={false}
                        render={<Link href={filterResultsHref(filter.id)} />}
                        size="sm"
                        variant="outline"
                      >
                        Zobacz wyniki
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

function ScanDiagnosticsPanel({ filter, response }: { filter: SearchFilterListItem; response: ScanResponse }) {
  const diagnostics = response.matchDiagnostics;
  if (!diagnostics) return null;

  const analyzed = response.scannedCount;
  const reasons = [
    { key: "price", label: "Cena", count: diagnostics.rejectedByPrice },
    { key: "pricePerSqm", label: "Cena/m²", count: diagnostics.rejectedByPricePerSqm },
    { key: "rooms", label: "Pokoje", count: diagnostics.rejectedByRooms },
    { key: "area", label: "Metraż", count: diagnostics.rejectedByArea },
    { key: "district", label: "Dzielnica", count: diagnostics.rejectedByDistrict },
    { key: "buildingType", label: "Typ budynku", count: diagnostics.rejectedByBuildingType },
  ];
  const restrictiveReason = reasons.find((reason) => percentage(reason.count, analyzed) > 80);

  return (
    <Card aria-label="Diagnostyka dopasowania ofert" className="overflow-hidden border-gold/20 bg-gradient-to-br from-gold/[0.07] via-card to-card p-5 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-gold">Diagnostyka filtra</p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">Dlaczego oferty odpadły?</h2>
          <p className="mt-2 text-sm text-muted-foreground">Raport z ostatniego zakończonego skanu filtra „{filter.name}”.</p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:min-w-64">
          <DiagnosticMetric label="Analizowane oferty" value={analyzed} />
          <DiagnosticMetric label="Dopasowane" value={diagnostics.matched} tone="gold" />
        </div>
      </div>

      {restrictiveReason ? (
        <div className="mt-5 rounded-xl border border-warning/25 bg-warning/10 p-4 text-sm">
          <p className="font-semibold text-warning">Ten filtr jest bardzo restrykcyjny.</p>
          {restrictiveReason.key === "pricePerSqm" && filter.minPricePerSqm == null && filter.maxPricePerSqm !== null ? (
            <p className="mt-1 text-muted-foreground">{restrictiveReason.count} z {analyzed} ofert odpadło przez limit {formatNumber(filter.maxPricePerSqm)} zł/m².</p>
          ) : (
            <p className="mt-1 text-muted-foreground">Warunek „{restrictiveReason.label}” odrzucił {formatPercent(restrictiveReason.count, analyzed)} analizowanych ofert.</p>
          )}
          <Link className={buttonVariants({ className: "mt-3", size: "sm", variant: "outline" })} href={`/flip-finder/filters/${filter.id}/edit?returnTo=%2Fflip-finder&activeFilter=${filter.id}`}>Edytuj ten limit</Link>
        </div>
      ) : null}

      <div className="mt-6 space-y-3">
        {reasons.map((reason) => <DiagnosticBar analyzed={analyzed} count={reason.count} key={reason.key} label={reason.label} />)}
      </div>

      <div className="mt-6 border-t border-border/60 pt-5">
        <h3 className="text-sm font-semibold">Diagnostyka per źródło</h3>
        <div className="mt-3 grid gap-3 lg:grid-cols-3">
          {(response.sourceResults ?? []).map((source) => <SourceDiagnosticCard key={source.source} source={source} />)}
        </div>
      </div>
    </Card>
  );
}
void ScanDiagnosticsPanel;

function ScanResultPanel({ filter, response }: { filter: SearchFilterListItem; response: ScanResponse }) {
  const funnel = scanFunnel(response);
  const status = response.status === "partial" ? "PARTIAL" : response.status === "failed" ? "FAILED" : response.status === "queued" ? "QUEUED" : response.status === "running" ? "RUNNING" : "COMPLETED";
  const partialReason = response.partialReason || response.warnings?.[0] || response.sourceResults?.find((source) => source.status === "failed")?.errorMessage;
  const noOffers = funnel.matched === 0 && funnel.collected > 0;
  return <Card aria-label="Wynik ostatniego skanu" className="overflow-hidden border-gold/20 bg-card/95 p-5 sm:p-6">
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div><p className="type-caption font-semibold uppercase tracking-[0.16em] text-gold">WYNIK OSTATNIEGO SKANU</p><h2 className="type-section-title mt-1">{filter.name}</h2></div><span className={`ui-badge ${status === "PARTIAL" ? "border-warning/30 bg-warning/10 text-warning" : status === "FAILED" ? "border-danger/20 bg-danger/10 text-danger" : status === "RUNNING" || status === "QUEUED" ? "border-gold/30 bg-gold/10 text-gold" : "border-success/20 bg-success/10 text-success"}`}>{scanRunStatusLabel(status)}</span></div>
    {status === "PARTIAL" || status === "FAILED" ? <div className="mt-4 rounded-xl border border-warning/25 bg-warning/10 p-4 text-sm"><p className="font-semibold text-warning">{status === "PARTIAL" ? "Częściowo zakończony" : "Skan zakończony błędem"}</p><p className="mt-1 text-muted-foreground">{partialReason || "Nie wszystkie źródła zakończyły pracę."}</p></div> : null}
    {/* Compact funnel: readable at a glance, each step a strict subset of the one before it — Zebrane -> Tożsamość OK -> Sprzedaż mieszkań -> Odrzucone twardo -> Do oceny -> Dopasowane. */}
    <div className="mt-5 flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm" aria-label="Lejek skanu">
      <FunnelStep label="Zebrane" value={funnel.collected} /><FunnelArrow />
      <FunnelStep label="Tożsamość OK" value={funnel.exact} /><FunnelArrow />
      <FunnelStep label="Sprzedaż mieszkań" value={funnel.sell} /><FunnelArrow />
      <FunnelStep label="Odrzucone twardo" value={funnel.rejected} /><FunnelArrow />
      <FunnelStep label="Do oceny" value={funnel.review} /><FunnelArrow />
      <FunnelStep label="Dopasowane" tone="gold" value={funnel.matched} />
    </div>
    {response.accountingMode === "AUTHORITATIVE" && response.accounting ? <AuthoritativeAccountingPanel accounting={response.accounting} /> : <p className="mt-4 text-xs text-muted-foreground">Dane historyczne — starszy format diagnostyki</p>}
    {noOffers ? <p className="mt-4 rounded-lg border border-border/60 bg-surface-elevated/50 p-3 text-sm text-muted-foreground">{scanNoOffersMessage(funnel.saved, funnel.topRejection)}</p> : null}
    <RejectionDiagnostics funnel={funnel} response={response} />
  </Card>;
}

// Presentation only, per the mission: every counter/value below is the same
// one ScanResultPanel already computed (funnel, response.sourceResults,
// response.matchDiagnostics) -- nothing here recomputes or changes a
// decision. Collapsed by default, a single real <button> (native keyboard
// support: Enter/Space) drives one aria-expanded/aria-controls pair over
// the one panel holding everything previously spread across the technical-
// loss/business-exclusion grid, "Dlaczego odrzucone?", "Wyniki
// wyszukiwania", and the old separate "Szczegóły diagnostyczne" <details>.
function RejectionDiagnostics({ funnel, response }: { funnel: ScanFunnel; response: ScanResponse }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className="mt-6 border-t border-border/60 pt-5">
      <button
        aria-controls={panelId}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <h3 className="text-sm font-semibold">Diagnoza odrzuceń</h3>
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div className="mt-4 space-y-6" id={panelId}>
          {/* Technical losses (never a business decision) and business exclusions (a deliberate rule), kept visually separate from the funnel above and from each other. */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <DiagnosticMetric label="Tożsamość niezweryfikowana" value={funnel.identityUnverified} />
            <DiagnosticMetric label="Błędy ekstrakcji" value={funnel.extractionFailed} />
            <DiagnosticMetric label="Oferty najmu" value={funnel.rent} />
            <DiagnosticMetric label="Inny typ / bez sprzedaży" value={funnel.otherExact} />
          </div>
          <div><h4 className="text-sm font-semibold">Dlaczego odrzucone?</h4><p className="mt-1 text-xs text-muted-foreground">Unikalne rekordy: {formatNumber(funnel.rejected)}. Jedna oferta może mieć więcej niż jeden powód, więc suma poniższych liczb może przekraczać liczbę odrzuconych ofert.</p><div className="mt-3 space-y-3">{funnel.rejections.map((reason) => <DiagnosticBar analyzed={Math.max(1, funnel.rejected)} count={reason.count} key={reason.key} label={reason.label} />)}</div></div>
          {funnel.searchTiles > 0 || funnel.searchQueriesPlanned > 0 ? <div><h4 className="type-card-title">Wyniki wyszukiwania</h4><p className="mt-1 text-xs text-muted-foreground">Osobny mianownik — {formatNumber(funnel.searchQueriesExecuted)}/{formatNumber(funnel.searchQueriesPlanned)} zapytań, {formatNumber(funnel.searchTiles)} kafelków.</p><div className="mt-3"><DiagnosticBar analyzed={Math.max(1, funnel.searchTiles)} count={funnel.searchParentUnverified} label="Wyniki bez potwierdzonego posta" /></div></div> : null}
          <div><h4 className="text-sm font-semibold">Szczegóły diagnostyczne</h4><p className="mt-1 text-xs text-muted-foreground">Statusy źródeł i techniczne kody są dostępne tutaj; nie wpływają na decyzję filtra.</p><div className="mt-3 grid gap-3 lg:grid-cols-3">{(response.sourceResults ?? []).map((source) => <SourceDiagnosticCard key={source.source} source={source} />)}</div>{response.matchDiagnostics ? <div className="mt-3 space-y-3">{technicalDiagnosticBars(response.matchDiagnostics, funnel.collected).map((reason) => <DiagnosticBar analyzed={funnel.collected} count={reason.count} key={reason.key} label={reason.label} />)}</div> : null}</div>
        </div>
      ) : null}
    </div>
  );
}

function scanRunStatusLabel(status: string): string { return ({ PARTIAL: "Częściowo zakończony", FAILED: "Błąd", QUEUED: "W kolejce", RUNNING: "W toku", COMPLETED: "Zakończony" } as Record<string, string>)[status] ?? "Do sprawdzenia"; }

function scanResponseFromProgress(progress: ScanProgressResponse): ScanResponse {
  const collector = progress.collector;
  return {
    runId: progress.runId,
    status: progress.status,
    scannedCount: collector?.collected ?? progress.totals.scanned,
    matchedCount: collector?.mainFeed.matched ?? progress.totals.matched,
    newCount: collector?.listingsCreated ?? progress.totals.created,
    updatedCount: collector?.listingsUpdated ?? progress.totals.updated,
    priceDropCount: progress.totals.priceDrops,
    exactCount: collector?.exact,
    sellPropertyCount: collector?.sellProperty,
    persistedCount: (collector?.listingsCreated ?? progress.totals.created) + (collector?.listingsUpdated ?? progress.totals.updated),
    rejectionBreakdown: collector?.rejections,
    search: collector ? { tilesSeen: collector.search.queries.reduce((total, query) => total + query.tilesSeen, 0), expectedQueries: collector.search.queriesPlanned, queriesExecuted: collector.search.queriesExecuted, parentVerified: collector.search.queries.reduce((total, query) => total + query.verifiedParentPosts, 0), parentUnverified: collector.search.queries.reduce((total, query) => total + query.tilesUnverified, 0) } : undefined,
    mainFeed: collector?.mainFeed,
    hardRejectReasons: collector?.hardRejectReasons,
    accounting: collector?.accounting ?? null,
    accountingMode: collector?.accountingMode ?? "LEGACY",
    accountingError: collector?.accountingError ?? null,
    partialReason: progress.partialReason,
    // OLX completes asynchronously; its stored result reaches the source diagnostic card only through progress.
    sourceResults: olxSourceResultsFromProgress(progress.olx),
  };
}

type ScanFunnel = { collected: number; exact: number; identityUnverified: number; extractionFailed: number; sell: number; rent: number; otherExact: number; review: number; rejected: number; matched: number; saved: number; searchTiles: number; searchParentUnverified: number; searchQueriesExecuted: number; searchQueriesPlanned: number; topRejection: string; rejections: Array<{ key: string; label: string; count: number }> };

function scanFunnel(response: ScanResponse): ScanFunnel {
  if (response.accountingMode === "AUTHORITATIVE" && response.accounting && !response.accountingError) {
    const accounting = response.accounting;
    const totals = facebookAccountingUiTotals(accounting);
    const rejections = accountingReasonBars(accounting);
    const top = rejections.filter((reason) => reason.count > 0).sort((a, b) => b.count - a.count)[0];
    return {
      ...totals,
      saved: response.persistedCount ?? 0,
      searchTiles: 0,
      searchParentUnverified: 0,
      searchQueriesExecuted: 0,
      searchQueriesPlanned: 0,
      topRejection: top ? `${top.label} — ${formatNumber(top.count)}` : "Brak danych o twardych odrzuceniach",
      rejections,
    };
  }
  const raw = response as ScanResponse & Record<string, unknown>;
  const breakdown = isRecord(raw.rejectionBreakdown) ? raw.rejectionBreakdown as Record<string, unknown> : {};
  const collected = Math.max(0, response.scannedCount);
  const matched = Math.max(0, response.matchedCount || response.matchDiagnostics?.matched || 0);
  const canonical = isRecord(raw.mainFeed) ? raw.mainFeed as Record<string, unknown> : {};
  const rejected = numberFromAny(canonical, ["hardRejectedUnique"], numberFrom(raw.rejected, 0));
  const searchTiles = numberFromAny(breakdown, ["searchTiles", "tilesSeen", "tiles_seen"], numberFrom((response as ScanResponse).search?.tilesSeen, 0));
  const searchParentUnverified = numberFromAny((isRecord(raw.search) ? raw.search : {}) as Record<string, unknown>, ["parentUnverified"], numberFromAny(breakdown, ["searchParentUnverified", "search_parent_unverified"]));
  // hardRejectReasons (the canonical, per-post-decision-derived breakdown) and
  // rejectionBreakdown (an older, differently-keyed shape some response
  // sources still populate) can each be the only one present depending on
  // where this ScanResponse came from. Checking both naming conventions for
  // every canonical reason — rather than picking exactly one source and
  // silently getting zero counts from the other — is what keeps "Dlaczego
  // odrzucone?" from ever showing a meaningless "no data" placeholder while
  // real reason data exists under the other shape.
  const hardReasons = isRecord(raw.hardRejectReasons) ? raw.hardRejectReasons as Record<string, unknown> : {};
  const canonicalRejections = [
    ["outsideLocation", "Poza Łodzią", ["outsideLodz", "outside_lodz"]],
    ["districtMismatch", "Dzielnica poza filtrem", ["district"]],
    ["areaBelowMin", "Powierzchnia poniżej minimum", ["area_min"]],
    ["areaAboveMax", "Powierzchnia powyżej maksimum", ["area_max"]],
    ["pricePerSqmAboveMax", "Cena/m² powyżej limitu", ["max_price_per_sqm"]],
    ["roomsMismatch", "Liczba pokoi", ["rooms"]],
    ["excludedBuildingType", "Wykluczony typ budynku", ["buildingTypeUnverified", "building_type_unverified", "tenement", "kamienica"]],
    ["duplicate", "Duplikat", ["duplicates"]],
    ["ageCutoff", "Limit wieku", ["age_cutoff"]],
    ["rent", "Najem", ["rent_listing"]],
    ["other", "Inne", []],
  ].map(([key, label, aliases]) => ({ key: String(key), label: String(label), count: numberFromAny(hardReasons, [key as string, ...(aliases as string[])], numberFromAny(breakdown, [key as string, ...(aliases as string[])], 0)) }));
  const rejections = canonicalRejections;
  const exact = numberFromAny(canonical, ["identityExact"], numberFromAny(raw, ["exactCount", "verifiedExact", "identityExact"]));
  const sell = numberFromAny(canonical, ["sellProperty"], numberFromAny(raw, ["sellPropertyCount", "sellProperty", "sell"]));
  const identityUnverified = numberFromAny(canonical, ["identityUnverified"], numberFromAny(breakdown, ["identityUnverified", "identity_unverified"], Math.max(0, collected - exact)));
  const rent = numberFromAny(canonical, ["rentProperty"], numberFromAny(breakdown, ["rent", "rent_listing"], 0));
  const otherExact = numberFromAny(canonical, ["otherExact"], Math.max(0, exact - sell - rent));
  const review = numberFromAny(canonical, ["review"], 0);
  const saved = numberFrom(raw.persistedCount, Math.max(0, response.newCount + response.updatedCount));
  const search = isRecord(raw.search) ? raw.search as Record<string, unknown> : {};
  // Each thrown-and-caught post failure adds exactly one "Post nie został
  // przetworzony: <code>." warning (see processFacebookPostBatch) — counting
  // them here needs no new API field, only the warnings this response
  // already carries.
  const extractionFailed = (response.warnings ?? []).filter((warning) => warning.startsWith("Post nie został przetworzony:")).length;
  const top = rejections.filter((reason) => reason.count > 0).sort((a, b) => b.count - a.count)[0];
  return { collected, exact, identityUnverified, extractionFailed, sell, rent, otherExact, review, rejected, matched, saved, searchTiles, searchParentUnverified, searchQueriesExecuted: numberFromAny(search, ["queriesExecuted"], 0), searchQueriesPlanned: numberFromAny(search, ["expectedQueries", "queriesPlanned"], 0), topRejection: top ? `${top.label} — ${formatNumber(top.count)}` : "Brak danych o twardych odrzuceniach", rejections };
}

function AuthoritativeAccountingPanel({ accounting }: { accounting: FacebookScanAccounting }) {
  const primary = accounting.byOutcome;
  const secondary = accountingReasonBars(accounting).filter((reason) => reason.count > 0);
  return <div className="mt-4 rounded-xl border border-border/60 bg-surface-elevated/50 p-4" aria-label="Rozliczenie terminalne skanu">
    <p className="text-sm font-semibold">Zebrane unikalne: {formatNumber(accounting.uniqueCaptured)}</p>
    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
      <DiagnosticMetric label="Tożsamość niezweryfikowana" value={primary.IDENTITY_UNVERIFIED} />
      <DiagnosticMetric label="Błąd ekstrakcji" value={primary.EXTRACTION_FAILED} />
      <DiagnosticMetric label="Stare / poza limitem" value={primary.STALE_POST} />
      <DiagnosticMetric label="Najem" value={primary.RENTAL} />
      <DiagnosticMetric label="Inny zamiar" value={primary.NON_SALE} />
      <DiagnosticMetric label="Inny typ nieruchomości" value={primary.UNSUPPORTED_PROPERTY_TYPE} />
      <DiagnosticMetric label="Twardy filtr" value={primary.HARD_FILTER_REJECT} />
      <DiagnosticMetric label="Do oceny" value={primary.REVIEW} />
      <DiagnosticMetric label="Dopasowane" value={primary.MATCHED} tone="gold" />
    </div>
    <p className="mt-3 text-xs text-muted-foreground">Suma głównych wyników: {formatNumber(Object.values(primary).reduce((sum, count) => sum + count, 0))} = zebrane unikalne. Powody poniżej są wtórne i mogą się nakładać.</p>
    {secondary.length > 0 ? <div className="mt-4 border-t border-border/60 pt-3"><p className="text-sm font-semibold">Dlaczego odrzucone?</p><div className="mt-2 space-y-2">{secondary.map((reason) => <DiagnosticBar analyzed={Math.max(1, primary.HARD_FILTER_REJECT)} count={reason.count} key={reason.key} label={reason.label} />)}</div></div> : null}
  </div>;
}

function accountingReasonBars(accounting: FacebookScanAccounting): Array<{ key: string; label: string; count: number }> {
  const reasonLabels: Array<[string, string, string[]]> = [
    ["outsideLocation", "Poza Łodzią", ["outside_lodz", "outsideLocation"]],
    ["districtMismatch", "Dzielnica poza filtrem", ["districtMismatch", "district"]],
    ["areaBelowMin", "Powierzchnia poniżej minimum", ["area_min", "areaBelowMin"]],
    ["areaAboveMax", "Powierzchnia powyżej maksimum", ["area_max", "areaAboveMax"]],
    ["pricePerSqmAboveMax", "Cena/m² powyżej limitu", ["max_price_per_sqm", "pricePerSqmAboveMax"]],
    ["roomsMismatch", "Liczba pokoi", ["rooms", "roomsMismatch"]],
    ["excludedBuildingType", "Wykluczony typ budynku", ["building_type_excluded", "kamienica", "excludedBuildingType"]],
    ["duplicate", "Duplikat", ["duplicate", "duplicates"]],
    ["ageCutoff", "Limit wieku", ["stale_post", "age_cutoff", "ageCutoff"]],
    ["rent", "Najem", ["rent_request", "rent_listing"]],
    ["other", "Inne", ["non_sale_post", "buy_request", "non_apartment_property", "insufficient_text", "unclassified_skip"]],
  ];
  const knownCodes = new Set(reasonLabels.flatMap(([, , codes]) => codes));
  const mapped = reasonLabels.map(([key, label, codes]) => ({ key, label, count: codes.reduce((total, code) => total + (accounting.reasonCounts[code] ?? 0), 0) }));
  const extra = Object.entries(accounting.reasonCounts)
    .filter(([code]) => !knownCodes.has(code))
    .map(([code, count]) => ({ key: `accounting-${code}`, label: code.startsWith("unknown_") ? `Brak: ${code.slice("unknown_".length)}` : code, count }));
  return [...mapped, ...extra];
}

function technicalDiagnosticBars(diagnostics: MatchDiagnostics, analyzed: number) { return [{ key: "price", label: "Cena", count: diagnostics.rejectedByPrice }, { key: "pricePerSqm", label: "Cena/m²", count: diagnostics.rejectedByPricePerSqm }, { key: "rooms", label: "Pokoje", count: diagnostics.rejectedByRooms }, { key: "area", label: "Metraż", count: diagnostics.rejectedByArea }, { key: "district", label: "Dzielnica", count: diagnostics.rejectedByDistrict }, { key: "buildingType", label: "Typ budynku", count: diagnostics.rejectedByBuildingType }].map((item) => ({ ...item, count: Math.min(analyzed, Math.max(0, item.count)) })); }
function numberFrom(value: unknown, fallback: number): number { return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : fallback; }
function numberFromAny(value: Record<string, unknown>, keys: string[], fallback = 0): number { for (const key of keys) { if (typeof value[key] === "number" && Number.isFinite(value[key])) return Math.max(0, value[key] as number); } return fallback; }
function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }

function DiagnosticMetric({ label, value, tone }: { label: string; value: number; tone?: "gold" }) {
  return <div className="rounded-xl border border-border/60 bg-surface-elevated/70 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-1 tabular-nums text-2xl font-semibold ${tone === "gold" ? "text-gold" : ""}`}>{formatNumber(value)}</p></div>;
}

function FunnelStep({ label, value, tone }: { label: string; value: number; tone?: "gold" }) {
  return <div className="flex flex-col items-center rounded-xl border border-border/60 bg-surface-elevated/70 px-3 py-2 text-center"><span className="text-[11px] text-muted-foreground">{label}</span><span className={`tabular-nums text-lg font-semibold ${tone === "gold" ? "text-gold" : ""}`}>{formatNumber(value)}</span></div>;
}

function FunnelArrow() {
  return <span aria-hidden="true" className="text-muted-foreground">→</span>;
}

function DiagnosticBar({ analyzed, count, label }: { analyzed: number; count: number; label: string }) {
  const value = percentage(count, analyzed);
  return <div><div className="mb-1.5 flex items-center justify-between gap-4 text-sm"><span className="text-muted-foreground">{label}</span><span className="tabular-nums"><strong className="text-foreground">{formatNumber(count)}</strong><span className="ml-3 text-muted-foreground">{formatPercent(count, analyzed)}</span></span></div><div className="h-2 overflow-hidden rounded-full bg-surface-muted"><div className="h-full rounded-full bg-gold transition-[width] duration-500" style={{ width: `${value}%` }} /></div></div>;
}

/** Source records (stored whatever the filter says) apart from the filter outcome (Finder sections). */
function SourceScanStatsList({ stats }: { stats: ListingScanStats }) {
  return <div className="mt-3 space-y-2">{listingScanStatsGroups(stats).map((group) => <div key={group.title}><p className="text-xs font-semibold text-muted-foreground">{group.title}</p><dl className="mt-1 grid grid-cols-3 gap-2 text-xs">{group.items.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="tabular-nums font-semibold">{formatNumber(value)}</dd></div>)}</dl></div>)}</div>;
}

function SourceDiagnosticCard({ source }: { source: NonNullable<ScanResponse["sourceResults"]>[number] }) {
  const reason = mainDiagnosticReason(source.matchDiagnostics);
  if (source.status === "pending") return <div className="rounded-xl border border-gold/20 bg-gold/[0.05] p-4"><p className="font-semibold">{sourceDisplayLabel(source.source)}</p><p className="mt-3 text-sm text-muted-foreground">{sourceDisplayLabel(source.source)}: oczekuje na lokalny worker</p></div>;
  return <div className="rounded-xl border border-border/60 bg-surface-elevated/60 p-4"><div className="flex items-center justify-between gap-3"><p className="font-semibold">{sourceDisplayLabel(source.source)}</p><span className={`ui-badge ${source.status === "failed" ? "border-danger/20 bg-danger/10 text-danger" : "border-success/20 bg-success/10 text-success"}`}>{source.status === "failed" ? "Błąd" : "Zakończony"}</span></div>{source.status === "failed" ? <p className="mt-3 text-sm text-danger">{source.errorMessage ?? "Źródło nie zakończyło skanu."}</p> : <><dl className="mt-3 grid grid-cols-2 gap-3 text-sm"><div><dt className="text-xs text-muted-foreground">Sprawdzone</dt><dd className="mt-0.5 tabular-nums font-semibold">{formatNumber(source.fetched ?? 0)}</dd></div><div><dt className="text-xs text-muted-foreground">Znormalizowane</dt><dd className="mt-0.5 tabular-nums font-semibold">{formatNumber(source.normalized ?? 0)}</dd></div><div><dt className="text-xs text-muted-foreground">Dopasowane</dt><dd className="mt-0.5 tabular-nums font-semibold text-gold">{formatNumber(source.matched ?? source.matchDiagnostics?.matched ?? 0)}</dd></div><div><dt className="text-xs text-muted-foreground">Odrzucone</dt><dd className="mt-0.5 tabular-nums font-semibold">{formatNumber(source.rejected ?? Math.max(0, (source.fetched ?? 0) - (source.normalized ?? 0)))}</dd></div><div className="col-span-2"><dt className="text-xs text-muted-foreground">Główny powód odrzucenia</dt><dd className="mt-0.5 font-medium">{reason}</dd></div></dl>{source.stats ? <SourceScanStatsList stats={source.stats} /> : null}{source.warnings?.length ? <div className="mt-3 rounded-lg border border-warning/20 bg-warning/[0.06] p-3"><p className="text-xs font-semibold text-warning">Diagnostyka normalizacji</p><ul className="mt-1 space-y-1 text-xs text-muted-foreground">{source.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></div> : null}</>}</div>;
}

function mainDiagnosticReason(diagnostics: MatchDiagnostics | undefined): string {
  if (!diagnostics) return "Brak danych";
  const reasons = [
    ["Cena/m²", diagnostics.rejectedByPricePerSqm], ["Cena", diagnostics.rejectedByPrice], ["Pokoje", diagnostics.rejectedByRooms], ["Metraż", diagnostics.rejectedByArea], ["Dzielnica", diagnostics.rejectedByDistrict], ["Typ budynku", diagnostics.rejectedByBuildingType],
  ] as const;
  const main = reasons.reduce((current, reason) => reason[1] > current[1] ? reason : current, reasons[0]);
  return main[1] > 0 ? `${main[0]} · ${formatNumber(main[1])}` : "Brak odrzuceń";
}

function percentage(value: number, total: number): number { return total > 0 ? Math.min(100, Math.max(0, value / total * 100)) : 0; }
function formatPercent(value: number, total: number): string { return `${percentage(value, total).toLocaleString("pl-PL", { maximumFractionDigits: 1 })}%`; }
// Never "Facebook Watcher" here: this label renders a Finder scan's OWN
// source-result card, and for facebook that card is always
// reconcileFacebookFromCanonicalListings's output (manual-scan.ts) --
// Finder re-evaluates canonical listings the Watcher already saved, it
// never scans Facebook groups/posts itself. A label implying live Watcher
// activity misled operators into thinking a scan/scroll/collect step had
// just run on Facebook.
function sourceDisplayLabel(value: string): string { return value === "otodom" ? "Otodom" : value === "olx" ? "OLX" : value === "morizon" ? "Morizon" : value === "facebook" ? "Facebook — przeliczono z zapisanych ofert" : value; }

type FilterAction = "toggle" | "duplicate" | "delete";

/**
 * "Ustawienia filtra": a centred dialog, not a dropdown anchored to the
 * trigger. The old absolute panel (right-0, 92vw) was aligned to a narrow
 * button and ran off the left edge of a phone screen.
 */
function FilterSettingsDialog({ filter, onAction, open, onOpenChange }: { filter: SearchFilterListItem; onAction: (filter: SearchFilterListItem, action: FilterAction) => Promise<void>; open: boolean; onOpenChange: (open: boolean) => void }) {
  const sources = activeFilterSources(filter.sources);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        className="block max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-x-hidden overflow-y-auto overscroll-contain p-0 sm:max-w-xl"
        data-testid="filter-settings-dialog"
        showCloseButton={false}
      >
        <div className="sticky top-0 z-10 flex items-start gap-3 border-b border-border/80 bg-popover/95 px-5 pt-5 pb-4 backdrop-blur-xl">
          <span aria-hidden className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl border border-gold/30 bg-gold/10 text-gold">
            <SlidersHorizontal className="size-4" />
          </span>
          <DialogHeader className="min-w-0 flex-1 gap-1">
            <p className="text-[11px] font-bold tracking-[0.16em] text-gold uppercase">Ustawienia filtra</p>
            <DialogTitle className="text-lg leading-snug font-semibold [overflow-wrap:anywhere]">{filter.name}</DialogTitle>
            <div className="flex flex-wrap items-center gap-2">
              <FilterStatusBadge isActive={filter.isActive} />
              <DialogDescription className="text-xs">Kryteria wyszukiwania i zarządzanie filtrem.</DialogDescription>
            </div>
          </DialogHeader>
          <DialogClose render={<Button className="-mt-1 -mr-2 size-11 shrink-0" size="icon-sm" variant="ghost" />}>
            <XIcon />
            <span className="sr-only">Zamknij</span>
          </DialogClose>
        </div>
        <dl className="grid gap-3 px-5 py-5 sm:grid-cols-2">
          <FilterSetting className="sm:col-span-2" icon={<MapPin />} label="Lokalizacja">{formatFilterLocation(filter)}</FilterSetting>
          <FilterSetting icon={<Coins />} label="Min. cena za m²">{filter.minPricePerSqm != null ? formatCurrency(filter.minPricePerSqm) : "Nie ustawiono"}</FilterSetting>
          <FilterSetting icon={<Coins />} label="Maks. cena za m²">{filter.maxPricePerSqm !== null ? formatCurrency(filter.maxPricePerSqm) : "Nie ustawiono"}</FilterSetting>
          <FilterSetting icon={<Ruler />} label="Powierzchnia">{formatAreaRange(filter)}</FilterSetting>
          <FilterSetting icon={<DoorOpen />} label="Liczba pokoi">{filter.rooms.length ? filter.rooms.join(", ") : "Nie ustawiono"}</FilterSetting>
          <FilterSetting icon={<DoorOpen />} label="Rok budowy od">{filter.yearBuiltMin ?? "Nie ustawiono"}</FilterSetting>
          <FilterSetting className="sm:col-span-2" icon={<Radio />} label="Aktywne źródła ogłoszeń">
            {sources.length ? (
              <ul aria-label="Aktywne źródła ogłoszeń" className="mt-1 flex flex-wrap gap-1.5">
                {sources.map((source) => <li className="max-w-full rounded-full border border-gold/25 bg-gold/[0.08] px-2.5 py-1 text-xs font-medium text-foreground [overflow-wrap:anywhere]" key={source}>{sourceLabel(source)}</li>)}
              </ul>
            ) : "brak"}
          </FilterSetting>
        </dl>
        <div className="border-t border-border/80 bg-surface/70 px-5 py-4">
          <FilterActions filter={filter} onAction={onAction} onDeleted={() => onOpenChange(false)} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FilterSetting({ icon, label, className = "", children }: { icon: ReactNode; label: string; className?: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 rounded-xl border border-border/70 bg-surface-elevated/60 p-3.5 ${className}`}>
      <dt className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-gold">{icon}{label}</dt>
      <dd className="mt-1.5 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** All four actions stay directly visible, also on phones (no "more" menu). */
function FilterActions({ filter, onAction, onDeleted }: { filter: SearchFilterListItem; onAction: (filter: SearchFilterListItem, action: FilterAction) => Promise<void>; onDeleted?: () => void }) {
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const run = async (action: FilterAction) => {
    setBusy(true);
    setActionError(null);
    try {
      await onAction(filter, action);
      setConfirmationOpen(false);
      if (action === "delete") onDeleted?.();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Nie udało się wykonać operacji.");
    } finally {
      setBusy(false);
    }
  };
  const editHref = `/flip-finder/filters/${filter.id}/edit?returnTo=%2Fflip-finder&activeFilter=${filter.id}`;

  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Button className="h-11 w-full" nativeButton={false} render={<Link href={editHref} />} variant="outline"><Pencil aria-hidden />Edytuj filtr</Button>
        <Button className="h-11 w-full" disabled={busy} onClick={() => void run("toggle")} variant="outline">{filter.isActive ? <Pause aria-hidden /> : <Play aria-hidden />}{filter.isActive ? "Wstrzymaj" : "Wznów"}</Button>
        <Button className="h-11 w-full" disabled={busy} onClick={() => void run("duplicate")} variant="outline"><Copy aria-hidden />Duplikuj</Button>
        <Button className="h-11 w-full" disabled={busy} onClick={() => { setActionError(null); setConfirmationOpen(true); }} variant="destructive"><Trash2 aria-hidden />Usuń</Button>
      </div>
      {actionError && !confirmationOpen ? <p className="mt-3 text-sm text-destructive [overflow-wrap:anywhere]" role="alert">{actionError}</p> : null}
      <Dialog open={confirmationOpen} onOpenChange={setConfirmationOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Usunąć filtr?</DialogTitle><DialogDescription>Tej operacji nie można cofnąć.</DialogDescription></DialogHeader>
          {actionError ? <p className="text-sm text-destructive">{actionError}</p> : null}
          <DialogFooter><Button disabled={busy} onClick={() => void run("delete")} variant="destructive">{busy ? "Usuwanie…" : "Usuń filtr"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StatisticCard({ label, value }: { label: string; value: number | null | undefined }) {
  return (
    <MetricCard label={label} value={formatNumber(dashboardCount(value ?? 0))} />
  );
}

function LatestScanPanel({ progress, filter }: { progress: ScanProgressResponse | null; filter: SearchFilterListItem | null }) {
  if (!progress) return <section className="rounded-xl border border-dashed bg-card p-5"><h2 className="type-section-title">Skanowanie ofert</h2><p className="mt-2 text-sm text-muted-foreground">{NO_SCANS_MESSAGE}</p></section>;
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="type-section-title">Ostatni skan Findera</h2><p className="mt-1 text-sm text-muted-foreground">Filtr: {filter?.name}</p></div>
      </div>
      <dl className="mt-5 grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <ScanDetail label="Rozpoczęcie" value={formatDateTime(progress.startedAt)} />
        {progress.finishedAt ? <ScanDetail label="Zakończenie" value={formatDateTime(progress.finishedAt)} /> : null}
        <ScanDetail label="Etapy" value={`${progress.overall.completedUnits}/${progress.overall.totalUnits}`} />
        <ScanDetail label="Sprawdzone oferty" value={formatNumber(progress.totals.scanned)} />
        <ScanDetail label="Dopasowania" value={formatNumber(progress.totals.matched)} />
        <ScanDetail label="Globalnie nowe oferty" value={formatNumber(progress.totals.created)} />
        <ScanDetail label="Aktualizacje" value={formatNumber(progress.totals.updated)} />
        <ScanDetail label="Obniżki cen" value={formatNumber(progress.totals.priceDrops)} />
        <ScanDetail label="Błędy etapów" value={formatNumber(progress.overall.failedUnits)} />
      </dl>
    </Card>
  );
}

function ScanDetail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-medium">{value}</dd>
    </div>
  );
}

function FilterStatusBadge({ isActive }: { isActive: boolean }) {
  return (
    <span
      className={
        isActive
          ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300"
          : "rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
      }
    >
      {isActive ? "Aktywny" : "Wstrzymany"}
    </span>
  );
}

function EmptyFiltersState() {
  return (
    <div className="mt-5 rounded-lg border border-dashed p-5 text-sm text-muted-foreground">
      <p>Nie masz jeszcze zapisanych filtrów wyszukiwania.</p>
      <Button
        nativeButton={false}
        className="mt-3"
        render={<Link href="/flip-finder/filters/new" />}
        size="sm"
      >
        Utwórz pierwszy filtr
      </Button>
    </div>
  );
}

function DashboardLoadingState() {
  return (
    <div className="space-y-6" role="status">
      <Skeleton className="h-16" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-48" />
    </div>
  );
}

function DashboardErrorState({ message, onRetry }: { message: string; onRetry: () => Promise<void> }) {
  return (
    <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-5">
      <h1 className="font-semibold">Flip Finder</h1>
      <p className="mt-2 text-sm text-destructive">{message}</p>
      <Button className="mt-4" onClick={() => void onRetry()} size="sm" variant="outline">
        Spróbuj ponownie
      </Button>
    </div>
  );
}

function formatFilterLocation(filter: SearchFilterListItem): string {
  const city = filter.city?.trim() || "Nie ustawiono miasta";
  const districts = filter.districts.filter(Boolean).join(", ");

  return districts ? `${city} · ${districts}` : city;
}

function formatAreaRange(filter: SearchFilterListItem): string {
  if (filter.areaMin !== null && filter.areaMax !== null) {
    return `${filter.areaMin}–${filter.areaMax} m²`;
  }

  if (filter.areaMin !== null) {
    return `od ${filter.areaMin} m²`;
  }

  if (filter.areaMax !== null) {
    return `do ${filter.areaMax} m²`;
  }

  return "Nie ustawiono";
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("pl-PL").format(dashboardCount(value));
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("pl-PL", {
    style: "currency",
    currency: "PLN",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatDateTime(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Nie ustawiono";
  }

  return new Intl.DateTimeFormat("pl-PL", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function sourceLabel(source: SearchFilterScan["source"]): string {
  return ({ otodom: "Otodom", olx: "OLX", morizon: "Morizon", facebook: "Facebook", gratka: "Gratka", nieruchomosci_online: "Nieruchomosci-online.pl", domiporta: "Domiporta", sprzedajemy: "Sprzedajemy.pl", adresowo: "Adresowo.pl", oferty_net: "Oferty.net", szybko: "Szybko.pl", bezposrednio: "Bezposrednio.net.pl", domy: "Domy.pl", allegro_lokalnie: "Allegro Lokalnie", official_cooperative: "Spółdzielnie Łódź", official_uml: "UMŁ/BIP Łódź", official_auction: "Licytacje i syndycy" } as const)[source];
}

function scanErrorMessage(status: number, payload: unknown): string {
  const apiMessage = readMessage(payload, "");

  if (apiMessage === OTODOM_AUTOMATION_BLOCKED_MESSAGE) {
    return apiMessage;
  }

  if (status === 429) {
    return "Skan tego filtra już trwa.";
  }

  if (status === 409) {
    return "Nie można uruchomić skanu dla wstrzymanego filtra.";
  }

  if (status === 404) {
    return "Nie znaleziono wybranego filtra.";
  }

  if (status === 400) {
    return readMessage(payload, "Filtr nie zawiera obsługiwanego źródła ofert.");
  }

  if (status === 502 || status === 504) {
    return "Nie udało się połączyć ze źródłem ofert. Spróbuj ponownie później.";
  }

  return readMessage(payload, "Nie udało się wykonać skanu.");
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** A start request must never leave the button latched when the platform or
 * network stops responding before it can return the run id. Once a 202 start
 * response arrives, progress is read from the backend run until terminal. */
async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw new Error("Uruchomienie skanu przekroczyło limit czasu. Odśwież status przed ponowną próbą.");
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

type CollectorBridgeResult = { ok: boolean; accepted?: boolean; heartbeatUpdated?: boolean; validation?: CollectorValidation; status?: string; label?: string; error?: string };
type StartTraceStage = { requestId: string; stage: string; timestamp: string; status: "PASS" | "FAIL" | "TIMEOUT"; errorCode?: string; attempt?: number };
type StartTrace = { requestId: string; stages: StartTraceStage[] };
const START_TRACE_KEY = "flip-finder-start-trace";

async function requestCollectorBridgePing(requestId: string): Promise<CollectorBridgeResult> {
  traceStage(requestId, "BOOTSTRAP_PING_SENT", "PASS");
  let pongReceived = false;
  const eventName = collectorDomEventName("FLIP_COLLECTOR_BOOTSTRAP_PONG");
  function listener(event: Event) {
    const detail = (event as CustomEvent).detail;
    if (event.target !== document || detail?.type !== "FLIP_COLLECTOR_BOOTSTRAP_PONG") return;
    if (detail.requestId !== requestId) {
      traceStage(requestId, "BOOTSTRAP_PONG_RECEIVED", "FAIL", "REQUEST_ID_MISMATCH");
      return;
    }
    pongReceived = true;
    traceStage(requestId, "PAGE_PONG_RECEIVED", "PASS");
  }
  document.addEventListener(eventName, listener);
  const bootstrap = await waitForCollectorBootstrap({
    readMarker: () => document.documentElement?.getAttribute("data-flip-collector-bootstrap") ?? null,
    ping: () => {
      traceStage(requestId, "PAGE_EVENT_DISPATCHED", "PASS");
      document.dispatchEvent(new CustomEvent(collectorDomEventName("FLIP_COLLECTOR_BOOTSTRAP_PING"), { detail: { type: "FLIP_COLLECTOR_BOOTSTRAP_PING", requestId } }));
      return pongReceived;
    },
  }).finally(() => document.removeEventListener(eventName, listener));
  traceStage(requestId, "BOOTSTRAP_SCRIPT_EXECUTED", bootstrap.ok ? "PASS" : "TIMEOUT", bootstrap.error);
  if (!bootstrap.ok) {
    traceStage(requestId, "BOOTSTRAP_PONG_RECEIVED", "TIMEOUT", "BOOTSTRAP_START_TIMEOUT");
    return { ok: false, error: "Nie udało się uruchomić Flip Collectora przed upływem limitu czasu." };
  }
  if (bootstrap.source === "pong") traceStage(requestId, "BOOTSTRAP_PONG_RECEIVED", "PASS");
  traceStage(requestId, "BRIDGE_PING_SENT", "PASS");
  return requestCollectorMessage("FLIP_COLLECTOR_BRIDGE_PING", "FLIP_COLLECTOR_BRIDGE_PONG", requestId, {}, "BRIDGE_PONG_RECEIVED", 3_000);
}

function requestCollectorMessage(requestType: string, responseType: string, requestId: string, payload: Record<string, unknown>, responseStage: string, timeoutMs = 5_000): Promise<CollectorBridgeResult> {
  return new Promise((resolve) => {
    const eventName = collectorDomEventName(responseType);
    const timeout = window.setTimeout(() => { document.removeEventListener(eventName, listener); const timeoutCode = responseStage === "BOOTSTRAP_PONG_RECEIVED" ? "BOOTSTRAP_NO_RESPONSE" : responseStage === "BRIDGE_PONG_RECEIVED" ? "BRIDGE_NOT_INJECTED_OR_INACTIVE" : responseStage === "HEALTH_REFRESH_RESPONSE" ? "COLLECTOR_HEALTH_REFRESH_FAILED" : responseStage === "COLLECTOR_VALIDATION_RESPONSE" ? "COLLECTOR_VALIDATION_TIMEOUT" : "COLLECTOR_BRIDGE_NO_RESPONSE"; traceStage(requestId, responseStage, "TIMEOUT", timeoutCode); resolve({ ok: false, error: timeoutCode }); }, timeoutMs);
    function listener(event: Event) {
      const detail = (event as CustomEvent).detail;
      if (event.target !== document || detail?.type !== responseType) return;
      if (detail.requestId !== requestId) { traceStage(requestId, responseStage, "FAIL", "REQUEST_ID_MISMATCH"); return; }
      window.clearTimeout(timeout);
      document.removeEventListener(eventName, listener);
      traceStage(requestId, responseStage, detail.ok === true ? "PASS" : "FAIL", detail.ok === true ? undefined : safeTraceError(String(detail.error || "READY_FAILED")));
      resolve({ ok: detail.ok === true, accepted: detail.accepted === true, heartbeatUpdated: detail.heartbeatUpdated === true, validation: isCollectorValidation(detail.validation) ? detail.validation : undefined, status: typeof detail.status === "string" ? detail.status : undefined, label: typeof detail.label === "string" ? detail.label : undefined, error: typeof detail.error === "string" ? detail.error : undefined });
    }
    document.addEventListener(eventName, listener);
    traceStage(requestId, "PAGE_EVENT_DISPATCHED", "PASS");
    document.dispatchEvent(new CustomEvent(eventNameForRequest(requestType), { detail: { type: requestType, requestId, ...payload } }));
  });
}

function collectorDomEventName(type: string): string { return `flip-collector-${type.replace(/^FLIP_COLLECTOR_/, "").toLowerCase().replaceAll("_", "-")}`; }
function eventNameForRequest(type: string): string { return collectorDomEventName(type); }

function traceStage(requestId: string, stage: string, status: StartTraceStage["status"], errorCode?: string, attempt?: number): void {
  try {
    const current = JSON.parse(window.sessionStorage.getItem(START_TRACE_KEY) || "null") as StartTrace | null;
    const trace = current?.requestId === requestId ? current : { requestId, stages: [] };
    trace.stages.push({ requestId, stage, timestamp: new Date().toISOString(), status, ...(errorCode ? { errorCode: safeTraceError(errorCode) } : {}), ...(attempt ? { attempt } : {}) });
    window.sessionStorage.setItem(START_TRACE_KEY, JSON.stringify({ requestId, stages: trace.stages.slice(-80) }));
  } catch { /* diagnostics must never block scan start */ }
}
function safeTraceError(value: string): string { return value.replace(/token|secret|cookie|hmac/gi, "redacted").slice(0, 120).replace(/[^A-Za-z0-9_.:-]/g, "_"); }

function readStartTrace(): StartTrace | null {
  try { return JSON.parse(window.sessionStorage.getItem(START_TRACE_KEY) || "null") as StartTrace | null; } catch { return null; }
}

function StartTraceSummary({ trace }: { trace: StartTrace }) {
  const summary = summarizeStartTrace(trace.stages);
  const last = trace.stages.at(-1);
  return <div className="mt-2 rounded border p-2 text-xs"><div>requestId: {trace.requestId}</div><div>Last stage: {last?.stage || "—"}</div><div>Last successful real stage: {summary.lastSuccessful || "—"}</div><div>First failed/missing: {summary.firstFailed || summary.firstMissing || "—"}</div><div>Error: {summary.errorCode || "—"}</div><div>Diagnosis: {traceDiagnosis(summary.firstFailed || summary.firstMissing || undefined, summary.errorCode || undefined)}</div></div>;
}

function CollectorValidationPanel({ validation }: { validation: { requestId: string; pageBootstrap: boolean; bootstrapBackground: boolean; result: CollectorValidation | null; error: string | null } }) {
  const result = validation.result;
  const checks = [
    ["PAGE -> BOOTSTRAP", validation.pageBootstrap],
    ["BOOTSTRAP -> BACKGROUND", validation.bootstrapBackground],
    ["PAIRING", result?.pairing.ok === true],
    ["HEARTBEAT", result?.heartbeat.ok === true],
    ["BACKEND READINESS", result?.backendReadiness.ok === true],
    ["BACKGROUND -> CONTENT SCRIPT", result?.backgroundToContentScript.ok === true],
    ["CONTENT SCRIPT RESPONSE", result?.contentScriptResponse.ok === true],
  ] as const;
  const firstFailed = !validation.pageBootstrap ? "PAGE -> BOOTSTRAP" : !validation.bootstrapBackground ? "BOOTSTRAP -> BACKGROUND" : result?.firstFailedHop || checks.find(([, ok]) => !ok)?.[0] || null;
  return <div className="rounded-lg border bg-muted/20 p-4 text-sm" aria-live="polite">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">COLLECTOR VALIDATION</h3><span className={result?.ok === true ? "text-emerald-600" : "text-destructive"}>{result?.ok === true ? "READY FOR SCAN" : "NOT READY"}</span></div>
    <div className="mt-3 grid gap-1 sm:grid-cols-2">{checks.map(([label, ok]) => <div key={label} className="flex justify-between gap-3"><span>{label}</span><span className={ok ? "text-emerald-600" : "text-destructive"}>{ok ? "PASS" : "FAIL"}</span></div>)}</div>
    {firstFailed ? <div className="mt-3 border-t pt-3 text-xs"><div>FIRST FAILED HOP: {firstFailed}</div><div>ERROR: {result?.error || validation.error || "UNKNOWN"}</div><div>requestId: {validation.requestId}</div></div> : null}
    {result?.contentScriptResponse.href ? <div className="mt-2 text-xs text-muted-foreground">Test tab: {String(result.contentScriptResponse.href)}</div> : null}
  </div>;
}
void CollectorValidationPanel;

function isCollectorValidation(value: unknown): value is CollectorValidation {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  const hasCheck = (key: string) => {
    const check = item[key];
    return Boolean(check && typeof check === "object" && typeof (check as Record<string, unknown>).ok === "boolean");
  };
  return typeof item.ok === "boolean"
    && (item.firstFailedHop === null || typeof item.firstFailedHop === "string")
    && (item.error === null || typeof item.error === "string")
    && ["pairing", "heartbeat", "backendReadiness", "backgroundToContentScript", "contentScriptResponse"].every(hasCheck);
}
function traceDiagnosis(stage?: string, errorCode?: string): string {
  if (errorCode === "REQUEST_ID_MISMATCH") return "REQUEST_ID_MISMATCH";
  if (stage === "BUTTON_CLICKED") return "BUTTON_HANDLER_FAILED";
  if (stage === "READY_REQUEST_SENT") return "BRIDGE_NOT_INJECTED";
  if (stage === "BRIDGE_PONG_RECEIVED") return "BRIDGE_NOT_INJECTED_OR_INACTIVE";
  if (stage === "PAGE_RECEIVED_READY") return "READY_RESPONSE_TIMEOUT";
  if (stage === "HEALTH_REFRESH_RESPONSE" || stage === "HEARTBEAT_UPDATED") return "COLLECTOR_HEALTH_REFRESH_FAILED";
  if (stage === "POST_SCAN_RESPONSE") return "POST_SCAN_FAILED";
  if (stage === "SCAN_COMMAND_SENT" || stage === "PAGE_RECEIVED_SCAN_COMMAND") return "SCAN_COMMAND_NOT_RECEIVED";
  return "COLLECTOR_START_FAILED";
}

function readMessage(value: unknown, fallback: string): string {
  if (
    value &&
    typeof value === "object" &&
    "message" in value &&
    typeof value.message === "string" &&
    value.message.trim()
  ) {
    return value.message;
  }

  return fallback;
}

function isSearchFilterListResponse(value: unknown): value is SearchFilterListResponse {
  return (
    value !== null &&
    typeof value === "object" &&
    "filters" in value &&
    Array.isArray(value.filters) &&
    "summary" in value &&
    "latestScan" in value
  );
}

function isRecordWithArchivedCount(value: unknown): value is { archivedCount: number; bySource?: Record<string, number> } {
  return value !== null && typeof value === "object" && "archivedCount" in value && typeof value.archivedCount === "number";
}

function isScanResponse(value: unknown): value is ScanResponse {
  return (
    value !== null &&
    typeof value === "object" &&
    "scannedCount" in value &&
    typeof value.scannedCount === "number" &&
    "matchedCount" in value &&
    typeof value.matchedCount === "number" &&
    "newCount" in value &&
    typeof value.newCount === "number" &&
    "updatedCount" in value &&
    typeof value.updatedCount === "number" &&
    "priceDropCount" in value &&
    typeof value.priceDropCount === "number"
  );
}
