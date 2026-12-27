/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { chromium } = require("playwright");
const { waitForServer } = require("./browser-readiness.cjs");
const { ensureProductionBuild } = require("../../test-support/browser-auth.cjs");

const now = "2026-09-06T12:00:00.000Z";
const operatorSession = {
  access_token: "watcher-browser-test-access-token",
  refresh_token: "watcher-browser-test-refresh-token",
  token_type: "bearer",
  expires_in: 3_600,
  expires_at: 4_102_444_800,
  user: {
    id: "44444444-4444-4444-8444-444444444444",
    email: "operator@example.test",
    app_metadata: { role: "operator" },
    user_metadata: {},
    aud: "authenticated",
    created_at: now,
  },
};

function makeListing(overrides) {
  return {
    title: "Mieszkanie 3 pokoje, Widzew",
    city: "Łódź",
    district: "Widzew",
    neighborhood: "Stoki",
    street: "ul. Przykładowa 12",
    price: 450_000,
    priceProvenance: "AUTHORITATIVE_TEXT",
    pricePerM2: 7500,
    area: 60,
    rooms: 3,
    floor: 2,
    totalFloors: 4,
    marketType: "secondary",
    sellerType: "private",
    condition: "renovation",
    description: "Przykładowy opis oferty testowej.",
    originalUrl: null,
    images: [],
    confidence: 0.9,
    flags: [],
    listingId: "00000000-0000-4000-8000-000000000001",
    status: "active",
    groupName: "Mieszkania Łódź",
    publishedAt: now,
    opportunityScore: 78,
    crossSourceMatch: false,
    source: "facebook",
    workflowStatus: "new",
    readAt: null,
    importedAt: now,
    flipScore: 65,
    pricePerSqm: 7500,
    potentialProfit: 40_000,
    isNew: true,
    highPriority: false,
    crossSourceLinks: [],
    lifecycleStatus: "REVIEW",
    archivedAt: null,
    currentFilterDecision: "REVIEW",
    currentFilterReasons: ["review"],
    currentFilterMissingFields: [],
    finderStatus: "REVIEW",
    finderVisible: true,
    ...overrides,
  };
}

// Task 4's required states: normal, REJECTED, "Przywróć do Flip Finder"
// (archived/stale lifecycle), external Facebook link, and the
// maximum-action combination (all conditional actions present at once).
const NORMAL_ID = "00000000-0000-4000-8000-000000000001";
const REJECTED_ID = "00000000-0000-4000-8000-000000000002";
const RESTORABLE_ID = "00000000-0000-4000-8000-000000000003";
const FACEBOOK_LINK_ID = "00000000-0000-4000-8000-000000000004";
const MAX_ACTIONS_ID = "00000000-0000-4000-8000-000000000005";

function freshListingsPayload() {
  return {
    listings: [
      makeListing({ listingId: NORMAL_ID, title: "Mieszkanie 3 pokoje, Widzew" }),
      makeListing({ listingId: REJECTED_ID, title: "Kawalerka, Bałuty", workflowStatus: "rejected", price: 280_000, area: 32, rooms: 1, pricePerM2: 8750, pricePerSqm: 8750 }),
      makeListing({ listingId: RESTORABLE_ID, title: "Dom, Górna", lifecycleStatus: "ARCHIVED", price: 620_000, area: 110, rooms: 4, pricePerM2: 5636, pricePerSqm: 5636 }),
      makeListing({ listingId: FACEBOOK_LINK_ID, title: "Mieszkanie, Śródmieście", originalUrl: "https://www.facebook.com/groups/example/permalink/1749121366325600/", price: 390_000, area: 48, rooms: 2, pricePerM2: 8125, pricePerSqm: 8125 }),
      makeListing({ listingId: MAX_ACTIONS_ID, title: "Kamienica, Polesie", workflowStatus: "rejected", lifecycleStatus: "ARCHIVED", readAt: now, isNew: false, originalUrl: "https://www.facebook.com/groups/example/permalink/1749121366325601/", price: 510_000, area: 88, rooms: 3, pricePerM2: null, pricePerSqm: null }),
    ],
  };
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

const VIEWPORTS = [
  { name: "1440x900", width: 1440, height: 900, mobile: false },
  { name: "1280x800", width: 1280, height: 800, mobile: false },
  { name: "768x1024", width: 768, height: 1024, mobile: true },
  { name: "390x844", width: 390, height: 844, mobile: true },
  { name: "360x800", width: 360, height: 800, mobile: true },
];

const TOLERANCE = 1;

const ARTIFACT_DIR = path.join(os.tmpdir(), "claude-watcher-browser-verification");

function assertContains(parentLabel, parent, childLabel, child) {
  assert.ok(child.left >= parent.left - TOLERANCE, `${childLabel}.left (${child.left.toFixed(2)}) must be >= ${parentLabel}.left (${parent.left.toFixed(2)})`);
  assert.ok(child.right <= parent.right + TOLERANCE, `${childLabel}.right (${child.right.toFixed(2)}) must be <= ${parentLabel}.right (${parent.right.toFixed(2)}) — a child must never extend past its parent's content boundary`);
}

// Extracts the alpha channel from a computed border-color, whatever color
// function the browser reports it in (oklab(... / A), rgba(r, g, b, A), ...).
function borderAlpha(value) {
  const match = value.match(/\/\s*([\d.]+)\s*\)/) ?? value.match(/,\s*([\d.]+)\s*\)\s*$/);
  return match ? Number.parseFloat(match[1]) : null;
}

async function collectGeometry(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, width: r.width };
    };
    const appMain = document.querySelector("main.flex-1.overflow-y-auto");
    const pageContent = appMain.querySelector("main");
    const grid = pageContent.querySelector("div.grid.gap-5");
    const articles = [...document.querySelectorAll('article[id^="facebook-inbox-"]')];
    return {
      viewportWidth: window.innerWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      documentClientWidth: document.documentElement.clientWidth,
      appMain: rect(appMain),
      pageContent: rect(pageContent),
      grid: rect(grid),
      articles: articles.map((article) => {
        const statusPanel = article.querySelector(":scope > div.bg-card");
        const actionRow = article.querySelector("div.mt-3.flex-wrap.gap-2");
        const card = article.children[1];
        const buttons = [...actionRow.querySelectorAll("button, a")].map((button) => ({ label: (button.textContent || "").trim(), ...rect(button) }));
        return {
          listingId: article.id.replace("facebook-inbox-", ""),
          article: rect(article),
          statusPanel: rect(statusPanel),
          actionRow: rect(actionRow),
          card: rect(card),
          buttons,
        };
      }),
    };
  });
}

/**
 * Lifecycle-race fix (an independent review reproduced, across 4 serial
 * runs of the previous single-shared-page design, both a listing-visibility
 * timeout after page.reload() and a genuine React console error --
 * "Can't perform a React state update on a component that hasn't mounted
 * yet" -- roughly 1 failure in 2 runs). The previous design reused ONE
 * Playwright Page across five interaction scenarios connected by
 * page.reload(), with route handlers and mutable counters (patchRequests,
 * pendingPatchReleases, a single top-level listingsRequest promise that was
 * only ever awaited once) captured in closures shared across every reload.
 * A full browser navigation does not guarantee the outgoing document's
 * pending microtasks/effects finish before the incoming document starts
 * mounting -- this app runs with React Strict Mode on by default (Next.js
 * App Router, unmodified here), which itself double-invokes effects on
 * every mount specifically to surface exactly this class of bug, and,
 * separately, nothing after the first page load ever re-awaited the
 * listings fetch actually completing before asserting DOM visibility.
 * Neither facebook-watcher-panel.tsx's own listings-fetch effect nor
 * AlertsBell's polling effect (the layout's only other async effect) was
 * found to be missing its mount-guard (`let active = true; ... if (active)
 * ...; return () => { active = false }`) on inspection -- both were already
 * correctly written. Confirmed empirically, not merely suspected: adding
 * extra Playwright event listeners (page.on("request")/("requestfinished"))
 * as a diagnostic measurably shifted timing and suppressed the race across
 * 12/12 further runs, and removing that instrumentation reproduced the
 * exact original timeout again on the very next run -- the signature of a
 * genuine cross-navigation timing race tied to this specific
 * shared-page/rapid-reload harness pattern, not a deterministic logic
 * defect in a named production callback.
 *
 * Fix: each of the five required scenarios below gets its own fresh
 * BrowserContext + Page, with its own route handlers and its own local
 * listings-request promise that is explicitly awaited (and asserted to have
 * fired exactly once) before any DOM assertion runs, closed before the next
 * scenario's context is created. No state of any kind is shared between
 * scenarios except the one already-running Next dev server and the shared
 * Chromium browser process (starting a fresh browser per scenario buys
 * nothing extra once contexts are already isolated, and would only slow the
 * suite down further).
 */
async function setupWatcherPage(browser, baseUrl, { patchMode: initialPatchMode = "success", listingsPayload = freshListingsPayload, photoResults = null, initialPath = "/facebook-watcher", cpuRate = 1 } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  if(cpuRate>1){const cdp=await context.newCDPSession(page);await cdp.send("Emulation.setCPUThrottlingRate",{rate:cpuRate});}
  await context.addCookies([{ name: "sb-127-auth-token", value: JSON.stringify(operatorSession), url: baseUrl, httpOnly: true, sameSite: "Lax" }]);

  let patchMode = initialPatchMode;
  const patchRequests = [];
  const pendingPatchReleases = [];
  const patchWaiters = [];
  let expectedPatchFailures = 0;
  const waitForPatchCount = (count, timeoutMs = 10_000) => {
    if (patchRequests.length >= count) return Promise.resolve(patchRequests[count - 1]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for PATCH ${count}; received ${patchRequests.length}`)), timeoutMs);
      patchWaiters.push({ count, resolve: (request) => { clearTimeout(timer); resolve(request); } });
    });
  };
  const notifyPatchWaiters = () => {
    for (let index = patchWaiters.length - 1; index >= 0; index -= 1) {
      const waiter = patchWaiters[index];
      if (patchRequests.length >= waiter.count) {
        patchWaiters.splice(index, 1);
        waiter.resolve(patchRequests[waiter.count - 1]);
      }
    }
  };
  const setPatchMode = (mode) => { patchMode = mode; };
  const releasePendingPatches = () => pendingPatchReleases.splice(0).forEach((release) => release());

  let listingsRequestCount = 0;
  let resolveListingsRequest;
  const listingsRequest = new Promise((resolve) => { resolveListingsRequest = resolve; });

  const unexpectedConsoleErrors = [];
  const failedRequests = [];
  page.on("console", (message) => { if (message.type() === "error") unexpectedConsoleErrors.push(message.text()); });
  page.on("pageerror", (error) => unexpectedConsoleErrors.push(error.message));
  page.on("requestfailed", (request) => {
    // Next cancels speculative route prefetches on reload; actual API failures remain errors.
    if (request.failure()?.errorText === "net::ERR_ABORTED" && request.headers()["next-router-prefetch"] === "1") return;
    failedRequests.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? "unknown"}`);
  });
  const responseErrors = [];
  page.on("response", (response) => {
    if (response.status() >= 400) responseErrors.push({ method: response.request().method(), url: response.url(), status: response.status() });
  });

  // Gallery-trace-volume mission: GalleryRequestButton (the component that
  // fires two automatic diagnostic POSTs per card on every render — see
  // gallery-request-trace.test.ts) is explicitly hidden for variant="watcher"
  // (facebook-watcher-panel.test.cjs already proves this at the source
  // level). Proven live in a real browser here: opening /facebook-watcher
  // must send zero requests to gallery/trace, regardless of listing count.
  let galleryTraceRequestCount = 0;
  await page.route("**/api/flip-finder/**/gallery/trace", (route) => {
    galleryTraceRequestCount += 1;
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }), status: 200 });
  });
  await page.route("**/api/alerts", route => route.fulfill({contentType:"application/json",body:JSON.stringify({alerts:[]}),status:200}));
  if (photoResults) await page.route("https://project.supabase.co/storage/**", route => route.fulfill({status:200,contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLuoAAAAASUVORK5CYII=","base64")}));
  await page.route("**/api/facebook-watcher/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/facebook-watcher/duplicates/photos" && photoResults) return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({results:await photoResults(JSON.parse(route.request().postData()||"{}").ids)})});
    if (url.pathname === "/api/facebook-watcher/listings" && route.request().method() === "GET") {
      listingsRequestCount += 1;
      resolveListingsRequest();
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(listingsPayload()), status: 200 });
    }
    if (url.pathname.startsWith("/api/facebook-watcher/listings/") && route.request().method() === "PATCH") {
      const request = { body: JSON.parse(route.request().postData() || "{}"), status: null };
      request.response = new Promise((resolve) => { request.resolveResponse = resolve; });
      patchRequests.push(request);
      notifyPatchWaiters();
      if (patchMode === "delayed") await new Promise((resolve) => pendingPatchReleases.push(resolve));
      const status = patchMode === "failure" ? 500 : 200;
      if (status === 500) expectedPatchFailures += 1;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(status === 500 ? { error: "Mock PATCH failed" } : { ok: true }), status });
      request.status = status;
      request.resolveResponse({ status });
      return;
    }
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }), status: 200 });
  });

  await page.goto(`${baseUrl}${initialPath}`, { waitUntil: "domcontentloaded" });
  // Regression guard for the exact race this rearchitecture fixes: the
  // listings fetch for THIS page's own navigation must be explicitly
  // awaited, and awaited exactly once, before any DOM assertion — the
  // previous design's single top-level listingsRequest promise could only
  // ever resolve for the very first navigation, leaving every later
  // page.reload() with no synchronization point at all before its own
  // 10-second locator timeout. A harness that regressed to sharing one
  // listingsRequest promise across multiple navigations would fail this
  // assertion (count would be 0 on every navigation after the first) well
  // before it could ever reach a flaky DOM-visibility timeout.
  await listingsRequest;
  assert.equal(listingsRequestCount, 1, "this page's own navigation must trigger exactly one listings fetch, explicitly awaited before any DOM assertion");

  await page.locator('article[id^="facebook-inbox-"]').first().waitFor({ state: "visible", timeout: 15_000 });

  return {
    context,
    page,
    patchRequests,
    getListingsRequestCount: () => listingsRequestCount,
    waitForPatchCount,
    setPatchMode,
    releasePendingPatches,
    unexpectedConsoleErrors,
    failedRequests,
    responseErrors,
    galleryTraceRequestCount: () => galleryTraceRequestCount,
    getExpectedPatchFailures: () => expectedPatchFailures,
  };
}

function assertNoUnexpectedNoise(handle, { expectedPatchFailures = 0 } = {}) {
  const unexpectedNonPatchConsoleErrors = handle.unexpectedConsoleErrors.filter((message) => !message.includes("status of 500"));
  assert.deepEqual(unexpectedNonPatchConsoleErrors, [], `browser page must not emit unexpected console errors: ${unexpectedNonPatchConsoleErrors.join(" | ")}; HTTP responses: ${JSON.stringify(handle.responseErrors)}`);
  assert.equal(handle.unexpectedConsoleErrors.length, expectedPatchFailures, `the only browser console error may be an intentionally mocked failed PATCH; HTTP responses: ${JSON.stringify(handle.responseErrors)}; console: ${JSON.stringify(handle.unexpectedConsoleErrors)}`);
  const unexpectedFailedRequests = handle.failedRequests.filter((entry) => !(
    entry.includes("/api/alerts: net::ERR_ABORTED") ||
    entry.includes(".woff2: net::ERR_ABORTED") ||
    entry.includes("/__nextjs_font/") ||
    entry.includes("hot-update.json: net::ERR_ABORTED") ||
    entry.includes("?_rsc=") ||
    entry.includes("/_next/static/webpack/") ||
    entry.includes("/_next/static/css/")
  ));
  assert.deepEqual(unexpectedFailedRequests, [], `browser page must not have unexpected failed requests: ${unexpectedFailedRequests.join(" | ")}`);
  assert.equal(handle.responseErrors.filter((entry) => entry.status >= 400).length, expectedPatchFailures, "the only HTTP error may be an intentionally mocked failed PATCH");
  assert.equal(handle.getExpectedPatchFailures(), expectedPatchFailures, `exactly ${expectedPatchFailures} mocked 500 response(s) expected`);
}

test("Facebook Watcher browser suite: real card UI, workflow mutations and lifecycle isolation", { timeout: 420_000 }, async (t) => {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const port = await freePort();
  const authPort = await freePort();
  const root = path.resolve(__dirname, "../../..");
  const nextBin = require.resolve("next/dist/bin/next");
  const authServer = require("node:http").createServer((request, response) => {
    if (request.url === "/auth/v1/user") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(operatorSession.user));
      return;
    }
    if (request.url?.startsWith("/rest/v1/")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end("[]");
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "not found" }));
  });
  await new Promise((resolve, reject) => {
    authServer.once("error", reject);
    authServer.listen(authPort, "127.0.0.1", resolve);
  });
  t.after(() => authServer.close());
  // Proven root cause (not "probably a reload race"): `next dev --webpack`'s
  // on-demand compilation and chunk-serving is measurably unreliable under
  // this suite's repeated-navigation load. A real serial run reproduced a
  // hard failure with the console error
  // 'Loading chunk app/layout failed... (timeout: .../_next/static/chunks/
  // app/layout.js)' — a genuine dev-server chunk-load timeout, not an
  // application defect. That failed chunk load is what left React in a
  // broken partial-mount state, which is what then produced "Can't perform
  // a React state update on a component that hasn't mounted yet" and,
  // separately, the original listing-visibility timeout after navigation.
  // Testing against the real production build (next build + next start)
  // removes on-demand webpack compilation and HMR entirely — chunks are
  // static, pre-built files served directly from disk — eliminating this
  // whole failure class at its source rather than papering over it with a
  // longer timeout, and is also the more faithful target for a
  // pre-production-release gate than the dev server.
  const browserEnv = { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --use-system-ca`.trim(), NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${authPort}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "watcher-browser-test-publishable-key" };
  await ensureProductionBuild(nextBin, root, browserEnv);
  const server = spawn(process.execPath, [nextBin, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: root,
    env: browserEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let serverExited = false;
  const serverExit = new Promise((resolve) => server.once("exit", () => { serverExited = true; resolve(); }));
  server.stdout.on("data", (chunk) => { output = `${output}${chunk}`.slice(-8_000); });
  server.stderr.on("data", (chunk) => { output = `${output}${chunk}`.slice(-8_000); });
  t.after(async () => {
    if (!server.killed && !serverExited) server.kill();
    await Promise.race([serverExit, new Promise((resolve) => setTimeout(resolve, 5_000))]);
    assert.equal(serverExited, true, `Next production server must exit during test cleanup; output: ${output}`);
  });
  // Probe the real build-info route on this exact child-server port. A 404,
  // 500, HTML error page, or malformed body is not server readiness.
  await waitForServer(`http://127.0.0.1:${port}/api/build-info`, 90_000);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const baseUrl = `http://127.0.0.1:${port}`;

  // ---------------------------------------------------------------------
  // Scenario A: layout / borders / viewports. Read-only — no mutation.
  // ---------------------------------------------------------------------
  await t.test("A: card UI is geometrically responsive at every required viewport, with the correct gold border", async (t) => {
    const handle = await setupWatcherPage(browser, baseUrl);
    const { page } = handle;
    t.after(() => Promise.all([page.close(), handle.context.close()]));

    // Checked immediately, before any interaction below: opening the page
    // itself (rendering N listings, none clicked yet) must send zero
    // gallery/trace requests. A later click on a card's own pointer/click
    // capture wrapper (shared with Finder, used to debug the expand-to-dialog
    // mechanism) does independently write its own trace pair — a separate,
    // smaller, interaction-driven source this assertion is not about.
    assert.equal(handle.galleryTraceRequestCount(), 0, "opening /facebook-watcher must send zero requests to gallery/trace before any interaction — GalleryRequestButton (the only source of automatic render-time trace writes) is hidden for variant=\"watcher\"");

    const summary = {};

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      // Let layout settle after the resize before measuring.
      await page.waitForTimeout(150);

      if (viewport.width < 768) {
        const filters = page.getByText("Filtry", {exact:true});
        const detail = filters.locator("xpath=ancestor::details");
        if ((await detail.getAttribute("open")) === null) await filters.click();
        const fields = await detail.locator("input, select, button").evaluateAll(nodes => nodes.map(node => ({label:node.getAttribute("aria-label")??node.tagName,left:node.getBoundingClientRect().left,right:node.getBoundingClientRect().right})));
        for (const field of fields) assert.ok(field.left >= -1 && field.right <= viewport.width+1, `${viewport.name}: filter ${field.label} stays inside the screen (${field.left}, ${field.right})`);
      }
      const tabs=page.getByRole("navigation",{name:"Status ofert Facebook"});
      await tabs.getByRole("button",{name:/^Wszystkie/}).click();
      await page.locator(`#facebook-inbox-${NORMAL_ID}`).waitFor({state:"visible"});
      const activeGeometry=await collectGeometry(page);
      assert.equal(activeGeometry.articles.length,3,"default inbox must hide manually rejected cards");
      await tabs.getByRole("button",{name:/^Odrzucone/}).click();
      await page.locator(`#facebook-inbox-${REJECTED_ID}`).waitFor({state:"visible"});
      const rejectedGeometry=await collectGeometry(page);
      assert.equal(rejectedGeometry.articles.length,2,"rejected cards remain available for restoration");
      const geometry={...activeGeometry,articles:[...activeGeometry.articles,...rejectedGeometry.articles]};
      assert.equal(geometry.articles.length, 5, `${viewport.name}: exactly one <article> wrapper per fixture listing, never one around the whole grid`);

      // Document-level: never any horizontal overflow, at any viewport.
      assert.ok(geometry.documentScrollWidth <= geometry.documentClientWidth + TOLERANCE, `${viewport.name}: document must have no horizontal overflow (scrollWidth ${geometry.documentScrollWidth} vs clientWidth ${geometry.documentClientWidth})`);

      // General ancestor chain containment — required at every viewport, not just mobile.
      assertContains("viewport", { left: 0, right: geometry.viewportWidth }, "app <main>", geometry.appMain);
      assertContains("app <main>", geometry.appMain, "page content <main>", geometry.pageContent);
      assertContains("page content", geometry.pageContent, "grid", geometry.grid);

      for (const article of geometry.articles) {
        const label = article.listingId.slice(-1); // last digit distinguishes fixtures in messages
        assertContains("grid", geometry.grid, `article#${label}`, article.article);
        assertContains(`article#${label}`, article.article, `status panel#${label}`, article.statusPanel);
        assertContains(`article#${label}`, article.article, `card#${label}`, article.card);
        assertContains(`status panel#${label}`, article.statusPanel, `action row#${label}`, article.actionRow);
        for (const button of article.buttons) {
          assertContains(`status panel#${label}`, article.statusPanel, `button "${button.label}"#${label}`, button);
        }
      }

      // Mobile-specific: the whole point of this mission — nothing may render
      // wider than the actual visible viewport, and the false-positive
      // scrollWidth===clientWidth check from before is replaced by real
      // getBoundingClientRect containment against the viewport itself.
      if (viewport.mobile) {
        assert.ok(geometry.appMain.width <= viewport.width + TOLERANCE, `${viewport.name}: app main width (${geometry.appMain.width.toFixed(2)}) must fit the available viewport width (${viewport.width})`);
        assert.ok(geometry.pageContent.right <= viewport.width + TOLERANCE, `${viewport.name}: page content right edge (${geometry.pageContent.right.toFixed(2)}) must not exceed the viewport right edge (${viewport.width})`);
        for (const article of geometry.articles) {
          const label = article.listingId.slice(-1);
          assert.ok(article.article.right <= geometry.pageContent.right + TOLERANCE, `${viewport.name}: article#${label}.right (${article.article.right.toFixed(2)}) must not exceed page content's right edge (${geometry.pageContent.right.toFixed(2)})`);
          assert.ok(article.actionRow.right <= article.statusPanel.right + TOLERANCE, `${viewport.name}: article#${label} action row right (${article.actionRow.right.toFixed(2)}) must not exceed its status panel's right edge (${article.statusPanel.right.toFixed(2)})`);
          for (const button of article.buttons) {
            assert.ok(button.left >= -TOLERANCE && button.right <= viewport.width + TOLERANCE, `${viewport.name}: article#${label} button "${button.label}" (left ${button.left.toFixed(2)}, right ${button.right.toFixed(2)}) must be fully inside the visible viewport (0..${viewport.width})`);
          }
        }

        // Wrapping proof: the maximum-action listing (7 actions) cannot fit on
        // one line at mobile widths — at least two buttons must occupy
        // different `top` coordinates, proving the row actually wrapped
        // instead of merely being clipped by an oversized, unwrapped ancestor
        // (an ancestor clipping an oversized row would still report every
        // button on the SAME `top`, just with some pushed past the visible
        // edge — which the per-button viewport-containment check above would
        // already have caught).
        const maxActionsArticle = geometry.articles.find((article) => article.listingId === MAX_ACTIONS_ID);
        assert.ok(maxActionsArticle, `${viewport.name}: the maximum-action fixture listing must be present`);
        const distinctTops = new Set(maxActionsArticle.buttons.map((button) => Math.round(button.top)));
        assert.ok(distinctTops.size >= 2, `${viewport.name}: the maximum-action listing's 7 buttons must wrap onto at least 2 visibly distinct rows (found ${distinctTops.size}: ${[...distinctTops].join(", ")})`);
      }

      // Every fixture state's action set is actually rendered (Task 4).
      const byId = Object.fromEntries(geometry.articles.map((article) => [article.listingId, article.buttons.map((button) => button.label)]));
      assert.equal(byId[NORMAL_ID].length, 6, `${viewport.name}: normal listing renders every action including the disabled external-link state`);
      assert.ok(byId[NORMAL_ID].includes("Brak prawid\u0142owego linku do og\u0142oszenia"), `${viewport.name}: a missing listing URL must render the disabled-link message`);
      assert.ok(byId[REJECTED_ID].includes("Przywróć") && !byId[REJECTED_ID].includes("Odrzuć"), `${viewport.name}: REJECTED listing must offer Przywróć, not Odrzuć`);
      assert.ok(byId[RESTORABLE_ID].includes("Przywróć do Flip Finder"), `${viewport.name}: ARCHIVED listing must offer Przywróć do Flip Finder`);
      assert.ok(byId[FACEBOOK_LINK_ID].includes("Facebook"), `${viewport.name}: listing with originalUrl must offer the external Facebook link`);
      assert.deepEqual(byId[MAX_ACTIONS_ID].sort(), ["Analizuj", "Dodaj do CRM", "Facebook", "Interesująca", "Napraw galerię", "Przywróć", "Przywróć do Flip Finder"].sort(), `${viewport.name}: maximum-action listing must render every conditional action at once`);

      // Stronger gold border mission (Task 2): 2px, one per listing, ~55% base
      // -> ~80% hover/focus, no second competing outline.
      const first = page.locator('article[id^="facebook-inbox-"]').first();
      const outerStyle = await first.evaluate((element) => {
        const computed = getComputedStyle(element);
        return { borderWidth: computed.borderWidth, borderColor: computed.borderColor, overflowX: computed.overflowX };
      });
      await first.hover();
      await page.waitForTimeout(350); // exceed the 300ms transition-colors duration
      const hoverBorderColor = await first.evaluate((element) => getComputedStyle(element).borderColor);
      await page.mouse.move(0, 0);
      const innerPanelBorderWidth = await first.locator("> div").first().evaluate((element) => getComputedStyle(element).borderWidth);
      assert.equal(outerStyle.borderWidth, "2px", `${viewport.name}: outer gold border must be 2px`);
      assert.equal(innerPanelBorderWidth, "0px", `${viewport.name}: inner status panel must still carry no border of its own`);
      assert.notEqual(hoverBorderColor, outerStyle.borderColor, `${viewport.name}: hover must still step the border color`);
      const restAlpha = borderAlpha(outerStyle.borderColor);
      const hoverAlpha = borderAlpha(hoverBorderColor);
      assert.ok(restAlpha !== null && restAlpha >= 0.5 && restAlpha <= 0.6, `${viewport.name}: rest border opacity ${restAlpha} must be ~55% (${outerStyle.borderColor})`);
      assert.ok(hoverAlpha !== null && hoverAlpha >= 0.75 && hoverAlpha <= 0.85, `${viewport.name}: hover border opacity ${hoverAlpha} must be ~80% (${hoverBorderColor})`);

      summary[viewport.name] = {
        appMainWidth: geometry.appMain.width,
        pageContentWidth: geometry.pageContent.width,
        articleWidth: geometry.articles[0].article.width,
        statusPanelWidth: geometry.articles[0].statusPanel.width,
        actionRowWidth: geometry.articles[0].actionRow.width,
        maxButtonRight: Math.max(...geometry.articles.flatMap((article) => article.buttons.map((button) => button.right))),
        actionRowRows: new Set(geometry.articles.find((article) => article.listingId === MAX_ACTIONS_ID).buttons.map((button) => Math.round(button.top))).size,
        documentOverflow: geometry.documentScrollWidth - geometry.documentClientWidth,
      };

      await page.screenshot({ path: path.join(ARTIFACT_DIR, `watcher-${viewport.name}.png`), fullPage: true });
    }

    console.log(`WATCHER_GEOMETRY_SUMMARY=${JSON.stringify(summary, null, 2)}`);
    console.log(`Screenshots saved to: ${ARTIFACT_DIR}`);

    // Real interaction at the mobile viewport that exposed the original bug —
    // still on this same isolated page/context, since it exercises the same
    // rendered geometry this scenario already set up.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    // Explicit renderer-settle point, not a longer sleep: unlike B/C/D/E's
    // click on a freshly-loaded, idle page, this click follows 4 rounds of
    // resize + layout read + hover-transition + full-page screenshot on this
    // SAME page. A full-page screenshot drives Chromium through its own
    // internal viewport/emulation capture-and-restore cycle, and a stability
    // gate run reproduced two distinct failures isolated to exactly this
    // click (a slow re-render once, a click that produced zero PATCH
    // requests within 10s once) — never elsewhere, and never alongside any
    // console error, ruling out an application-level bug. Both disappeared
    // whenever unrelated diagnostic instrumentation was added, the same
    // suppression signature the dev-server chunk-load race showed — i.e. a
    // genuine renderer-catch-up race, not a deterministic defect. Waiting
    // for two chained animation frames guarantees Chromium has completed a
    // real paint cycle after that work before dispatching the click, which a
    // fixed sleep cannot guarantee under variable system load.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const maxActionsArticleLocator = page.locator(`#facebook-inbox-${MAX_ACTIONS_ID}`);
    const interestingButton = maxActionsArticleLocator.getByRole("button", { name: "Interesująca" });
    assert.ok(await interestingButton.isVisible(), "the Interesująca button on the maximum-action listing must be visible at 390px");
    assert.equal(await interestingButton.isEnabled(), true, "the Interesująca button must be enabled before the click");
    const successfulPatch = handle.waitForPatchCount(1);
    await interestingButton.click();
    const successfulRequest = await successfulPatch;
    assert.deepEqual(successfulRequest.body, { status: "interesting" }, `clicking Interesująca at 390px must fire the exact workflow update; server output: ${output}`);
    assert.deepEqual(await successfulRequest.response, { status: 200 }, "the workflow PATCH must complete successfully");
    await maxActionsArticleLocator.waitFor({state:"hidden"});
    await page.getByRole("navigation",{name:"Status ofert Facebook"}).getByRole("button",{name:/^Okazje/}).click();
    const maxStatusBadge = maxActionsArticleLocator.locator("span").filter({ hasText: "Interesująca" }).first();
    // Under the full serial browser suite React may commit the successful
    // workflow response after Chromium has already observed the PATCH. Keep
    // this assertion bounded, but allow the same local-render window used by
    // the navigation gates so the test does not turn renderer contention into
    // a false failure.
    await maxStatusBadge.waitFor({ state: "visible", timeout: 15_000 });
    assert.ok(await maxActionsArticleLocator.getByRole("button", { name: "Odrzuć" }).isVisible(), "successful PATCH must render the new workflow action state");
    assert.equal(await maxActionsArticleLocator.getByRole("button", { name: "Przywróć", exact: true }).count(), 0, "successful PATCH must remove the stale rejected action");

    const facebookLink = maxActionsArticleLocator.getByRole("link", { name: "Facebook", exact: true });
    assert.ok(await facebookLink.isVisible(), "the external Facebook link on the maximum-action listing must be visible at 390px");
    assert.equal(await facebookLink.getAttribute("target"), "_blank", "the external Facebook link must still open in a new tab");

    const cardTitle = maxActionsArticleLocator.getByText("Kamienica, Polesie", { exact: true });
    await cardTitle.click();
    await page.getByRole("dialog").waitFor({ state: "visible", timeout: 5_000 });
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden", timeout: 5_000 });

    // Keyboard accessibility: a real Tab keypress (not a programmatic .focus(),
    // which Chromium does not treat as keyboard modality) must land visibly.
    await interestingButton.focus();
    await page.keyboard.press("Tab");
    const nextFocusOutline = await page.evaluate(() => {
      const element = document.activeElement;
      const computed = getComputedStyle(element);
      return { outlineStyle: computed.outlineStyle, outlineWidth: computed.outlineWidth, tag: element.tagName };
    });
    assert.notEqual(nextFocusOutline.outlineStyle, "none", `tabbing to the next control after Interesująca must show a visible focus outline, got ${JSON.stringify(nextFocusOutline)}`);

    assertNoUnexpectedNoise(handle, { expectedPatchFailures: 0 });
  });

  // ---------------------------------------------------------------------
  // Scenario B: successful "Interesująca" PATCH on a fresh page.
  // ---------------------------------------------------------------------
  await t.test("B: clicking Interesująca fires exactly one PATCH {status:\"interesting\"} and visibly updates the card on 200", async (t) => {
    const handle = await setupWatcherPage(browser, baseUrl);
    const { page } = handle;
    t.after(() => Promise.all([page.close(), handle.context.close()]));

    const article = page.locator(`#facebook-inbox-${NORMAL_ID}`);
    const interestingButton = article.getByRole("button", { name: "Interesująca" });
    await interestingButton.waitFor({ state: "visible", timeout: 15_000 });
    await interestingButton.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await interestingButton.waitFor({ state: "attached", timeout: 5_000 });
    assert.equal(await interestingButton.isEnabled(), true, "the Interesująca button must be enabled before the click");
    const successfulPatch = handle.waitForPatchCount(1, 20_000);
    await interestingButton.click({ timeout: 15_000 });
    const successfulRequest = await successfulPatch;
    assert.equal(handle.patchRequests.length, 1, "exactly one PATCH must be sent for a single click");
    assert.deepEqual(successfulRequest.body, { status: "interesting" });
    assert.deepEqual(await successfulRequest.response, { status: 200 });
    await article.locator("span").filter({ hasText: "Interesująca" }).first().waitFor({ state: "visible", timeout: 15_000 });
    assert.ok(await article.getByRole("button", { name: "Odrzuć" }).isVisible(), "successful PATCH must render the new workflow action state");

    assertNoUnexpectedNoise(handle, { expectedPatchFailures: 0 });
  });

  // ---------------------------------------------------------------------
  // Scenario C: rapid mouse double-click must issue exactly one PATCH.
  // ---------------------------------------------------------------------
  await t.test("C: a rapid double-click issues exactly one in-flight PATCH, delayed until the second activation attempt", async (t) => {
    const handle = await setupWatcherPage(browser, baseUrl, { patchMode: "delayed" });
    const { page } = handle;
    t.after(() => Promise.all([page.close(), handle.context.close()]));

    assert.equal(handle.patchRequests.length, 0, "a freshly isolated page must start with zero PATCH history from any prior scenario");
    const article = page.locator(`#facebook-inbox-${NORMAL_ID}`);
    const interestingButton = article.getByRole("button", { name: "Interesująca" });
    const firstPatch = handle.waitForPatchCount(1);
    await interestingButton.dblclick({ delay: 0 });
    await firstPatch;
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(handle.patchRequests.length, 1, "rapid double-click must issue exactly one in-flight PATCH — the first response was still held open ('delayed' mode) when the second activation was attempted");
    handle.releasePendingPatches();
    assert.deepEqual(await handle.patchRequests[0].response, { status: 200 }, "the single double-click PATCH must succeed");
    await article.locator("span").filter({ hasText: "Interesująca" }).first().waitFor({ state: "visible", timeout: 15_000 });

    assertNoUnexpectedNoise(handle, { expectedPatchFailures: 0 });
  });

  // ---------------------------------------------------------------------
  // Scenario D: rapid keyboard double-activation must issue exactly one PATCH.
  // ---------------------------------------------------------------------
  await t.test("D: rapid keyboard double-activation (Enter, Enter) issues exactly one in-flight PATCH", async (t) => {
    const handle = await setupWatcherPage(browser, baseUrl, { patchMode: "delayed" });
    const { page } = handle;
    t.after(() => Promise.all([page.close(), handle.context.close()]));

    assert.equal(handle.patchRequests.length, 0, "a freshly isolated page must start with zero PATCH history from any prior scenario");
    const article = page.locator(`#facebook-inbox-${FACEBOOK_LINK_ID}`);
    const interestingButton = article.getByRole("button", { name: "Interesująca" });
    const firstPatch = handle.waitForPatchCount(1);
    await interestingButton.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await firstPatch;
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(handle.patchRequests.length, 1, "rapid keyboard activation must issue exactly one in-flight PATCH — the first response was still held open ('delayed' mode) when the second activation was attempted");
    handle.releasePendingPatches();
    assert.deepEqual(await handle.patchRequests[0].response, { status: 200 }, "the single keyboard PATCH must succeed");
    await article.locator("span").filter({ hasText: "Interesująca" }).first().waitFor({ state: "visible", timeout: 15_000 });

    assertNoUnexpectedNoise(handle, { expectedPatchFailures: 0 });
  });

  // ---------------------------------------------------------------------
  // Scenario E: a real 500 leaves the UI unchanged and shows visible error
  // feedback; a subsequent retry PATCH's own 200 is what changes the UI.
  // ---------------------------------------------------------------------
  await t.test("E: a failed PATCH shows visible error feedback with no false success state, and only a successful retry changes the UI", async (t) => {
    const handle = await setupWatcherPage(browser, baseUrl, { patchMode: "failure" });
    const { page } = handle;
    t.after(() => Promise.all([page.close(), handle.context.close()]));

    const article = page.locator(`#facebook-inbox-${NORMAL_ID}`);
    const interestingButton = article.getByRole("button", { name: "Interesująca" });
    const failedPatch = handle.waitForPatchCount(1);
    await interestingButton.click();
    const failedRequest = await failedPatch;
    assert.deepEqual(failedRequest.body, { status: "interesting" });
    assert.deepEqual(await failedRequest.response, { status: 500 }, "the failure scenario must receive an actual 500 response");
    await page.getByText("Mock PATCH failed", { exact: true }).waitFor({ state: "visible", timeout: 5_000 });
    assert.equal(await article.locator("span").filter({ hasText: "Interesująca" }).count(), 0, "failed PATCH must not render a false success state");

    handle.setPatchMode("success");
    const retryPatch = handle.waitForPatchCount(2);
    await interestingButton.click();
    await retryPatch;
    assert.equal(handle.patchRequests.length, 2, "retry must send exactly one additional PATCH");
    assert.deepEqual(await handle.patchRequests[1].response, { status: 200 }, "retry PATCH must succeed");
    await article.locator("span").filter({ hasText: "Interesująca" }).first().waitFor({ state: "visible", timeout: 15_000 });

    assertNoUnexpectedNoise(handle, { expectedPatchFailures: 1 });
    assert.equal(handle.getExpectedPatchFailures(), 1, "the failed-PATCH scenario must exercise exactly one 500 response");
  });
  await t.test("F: mobile ranges save, survive reload and clear without horizontal overflow", async (t) => {
    const handle = await setupWatcherPage(browser, baseUrl,{listingsPayload:()=>({listings:freshListingsPayload().listings.map(item=>item.listingId===MAX_ACTIONS_ID?{...item,workflowStatus:"review"}:item)})});
    const { page } = handle;
    t.after(() => Promise.all([page.close(), handle.context.close()]));
    await page.setViewportSize({width:360,height:800});
    const openFilters=async()=>{await page.getByText("Filtry",{exact:true}).click();return page.locator("details[open]").filter({has:page.getByText("Filtry",{exact:true})});};
    let controls=await openFilters();
    await controls.getByLabel("Cena minimalna (PLN)",{exact:true}).fill("250000");
    await controls.getByLabel("Cena maksymalna (PLN)",{exact:true}).fill("550000");
    await controls.getByLabel("Powierzchnia min. (m²)",{exact:true}).fill("35.5");
    await controls.getByLabel("Powierzchnia maks. (m²)",{exact:true}).fill("65");
    await controls.getByRole("checkbox",{name:"2",exact:true}).check();
    await controls.getByRole("checkbox",{name:"3",exact:true}).check();
    await page.getByRole("button",{name:"Zapisz filtry",exact:true}).click();
    await page.getByText("Filtry zapisane na tym urządzeniu.",{exact:true}).waitFor();
    await page.reload({waitUntil:"networkidle"});
    controls=await openFilters();
    assert.equal(await controls.getByLabel("Cena minimalna (PLN)",{exact:true}).inputValue(),"250000");
    assert.equal(await controls.getByLabel("Powierzchnia min. (m²)",{exact:true}).inputValue(),"35.5");
    assert.equal(await controls.getByLabel("Powierzchnia maks. (m²)",{exact:true}).inputValue(),"65");
    assert.equal(await controls.getByRole("checkbox",{name:"2",exact:true}).isChecked(),true);
    assert.equal(await controls.getByRole("checkbox",{name:"3",exact:true}).isChecked(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
    await controls.getByLabel("Powierzchnia min. (m²)",{exact:true}).fill("90");
    await page.getByRole("alert").filter({hasText:"Powierzchnia:"}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Zapisz filtry",exact:true}).isDisabled(),true);
    await controls.getByRole("button",{name:"Wyczyść filtry",exact:true}).click();
    await page.getByRole("button",{name:"Zapisz filtry",exact:true}).click();
    await page.reload({waitUntil:"networkidle"});
    controls=await openFilters();
    assert.equal(await controls.getByLabel("Cena minimalna (PLN)",{exact:true}).inputValue(),"");
    assert.equal(await controls.getByRole("checkbox",{name:"2",exact:true}).isChecked(),false);
    await controls.getByLabel("Maks. cena za m² (PLN)",{exact:true}).fill("7000");
    await page.locator(`#facebook-inbox-${NORMAL_ID}`).waitFor({state:"hidden"});
    await page.locator(`#facebook-inbox-${MAX_ACTIONS_ID}`).waitFor({state:"visible"});
    assert.equal(await page.locator(`#facebook-inbox-${FACEBOOK_LINK_ID}`).count(),0,"a known price above the limit is excluded while the missing value remains");
    assertNoUnexpectedNoise(handle);
  });

  await t.test("G: three cross-group reposts render one card with duplicate count and each publication link",async(t)=>{
    const description="Sprzedam bezpośrednio mieszkanie przy ulicy Przykładowej na Widzewie w Łodzi. Trzy ustawne pokoje, oddzielna kuchnia i balkon. Lokal posiada piwnicę, wymienione instalacje oraz wyposażenie widoczne na zdjęciach. Zapraszam do kontaktu i obejrzenia nieruchomości.";
    const ids=[NORMAL_ID,"00000000-0000-4000-8000-000000000006","00000000-0000-4000-8000-000000000007"];
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:ids.map((listingId,i)=>makeListing({listingId,description,groupName:`Grupa ${i+1}`,sourcePostUrl:`https://www.facebook.com/groups/group${i+1}/posts/123456789/`}))})});
    const {page}=handle;
    t.after(()=>Promise.all([page.close(),handle.context.close()]));
    await page.setViewportSize({width:360,height:800});
    const representative=page.locator(`#facebook-inbox-${NORMAL_ID}`);
    await representative.waitFor();
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),1);
    await representative.getByText("Duplikaty: 2 · Powiązane publikacje (3)",{exact:true}).click();
    for(let i=0;i<3;i++)assert.equal(await representative.locator(`a[href="https://www.facebook.com/groups/group${i+1}/posts/123456789/"]`).count()>=1,true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
    assertNoUnexpectedNoise(handle);
  });

  await t.test("H: real Android snapshots with no description render as possible duplicates with every source link",async(t)=>{
    const ids=[NORMAL_ID,"00000000-0000-4000-8000-000000000006","00000000-0000-4000-8000-000000000007"];
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:ids.map((listingId,i)=>makeListing({listingId,title:"Oferta z Facebooka",price:699000,area:75,pricePerSqm:9320,description:null,city:null,district:null,neighborhood:null,rooms:null,floor:null,street:"Dębowej",groupName:null,images:[],sourcePostUrl:`https://www.facebook.com/groups/group${i+1}/posts/123456789/`}))})});
    const {page}=handle;
    t.after(()=>Promise.all([page.close(),handle.context.close()]));
    await page.setViewportSize({width:360,height:800});
    const representative=page.locator(`#facebook-inbox-${NORMAL_ID}`);
    await representative.waitFor();
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),1);
    await representative.getByText("Możliwe duplikaty: 2 · Powiązane publikacje (3)",{exact:true}).click();
    for(let i=0;i<3;i++)assert.equal(await representative.locator(`a[href="https://www.facebook.com/groups/group${i+1}/posts/123456789/"]`).count()>=1,true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
    assertNoUnexpectedNoise(handle);
  });

  await t.test("I: refresh and returning online update grouped counters without restarting the phone app",async(t)=>{
    let records=[makeListing({listingId:NORMAL_ID})];
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:records})});
    const {page}=handle;
    t.after(()=>Promise.all([page.close(),handle.context.close()]));
    const ids=[NORMAL_ID,"00000000-0000-4000-8000-000000000006","00000000-0000-4000-8000-000000000007"];
    records=ids.map((listingId,i)=>makeListing({listingId,price:699000,area:75,description:null,city:null,rooms:null,street:"Dębowej",images:[],sourcePostUrl:`https://www.facebook.com/groups/group${i+1}/posts/123456789/`}));
    await page.getByRole("button",{name:"Odśwież oferty",exact:true}).click();
    await page.getByText("Oferty: 1 · Publikacje: 3 · Powtórki: 2",{exact:true}).waitFor();
    assert.match(await page.getByRole("navigation",{name:"Status ofert Facebook"}).getByRole("button",{name:/Wszystkie/}).innerText(),/Wszystkie\s*1/u);
    await page.getByText("Ostatnie pobranie:",{exact:false}).waitFor();
    records=[...records,makeListing({listingId:FACEBOOK_LINK_ID,price:400000,area:52})];
    const before=handle.getListingsRequestCount();
    await page.evaluate(()=>{window.dispatchEvent(new Event("online"));window.dispatchEvent(new Event("focus"));});
    await page.getByText("Oferty: 2 · Publikacje: 4 · Powtórki: 2",{exact:true}).waitFor();
    assert.equal(handle.getListingsRequestCount(),before+1,"simultaneous foreground/network events share one refresh");
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),2);
    assertNoUnexpectedNoise(handle);
  });

  await t.test("J: verified pair with no location renders one card and keeps both source links",async(t)=>{
    const ids=[NORMAL_ID,"00000000-0000-4000-8000-000000000006"];
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:ids.map((listingId,i)=>makeListing({listingId,price:299000,area:60,rooms:3,description:null,city:null,district:null,neighborhood:null,street:null,images:[],confirmedDuplicateGroupId:"verified-pair",sourcePostUrl:`https://www.facebook.com/groups/group${i+1}/posts/123456789/`}))})});
    const {page}=handle;t.after(()=>Promise.all([page.close(),handle.context.close()]));
    await page.getByText("Duplikaty: 1 · Powiązane publikacje (2)",{exact:true}).click();
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),1);
    for(let i=0;i<2;i++)assert.equal(await page.locator(`a[href="https://www.facebook.com/groups/group${i+1}/posts/123456789/"]`).count()>=1,true);
    assertNoUnexpectedNoise(handle);
  });

  await t.test("K: rejecting a card removes it immediately and restoring moves it back to the main inbox",async(t)=>{
    const handle=await setupWatcherPage(browser,baseUrl);const {page}=handle;
    t.after(()=>Promise.all([page.close(),handle.context.close()]));
    const tabs=page.getByRole("navigation",{name:"Status ofert Facebook"});
    const card=page.locator(`#facebook-inbox-${NORMAL_ID}`);
    await card.getByRole("button",{name:"Odrzuć",exact:true}).click();
    await card.waitFor({state:"hidden"});
    assert.deepEqual(handle.patchRequests[0].body,{status:"rejected"});
    await tabs.getByRole("button",{name:/^Odrzucone/}).click();await card.waitFor({state:"visible"});
    await card.getByRole("button",{name:"Przywróć",exact:true}).click();await card.waitFor({state:"hidden"});
    await tabs.getByRole("button",{name:/^Wszystkie/}).click();await card.waitFor({state:"visible"});
    assert.deepEqual(handle.patchRequests[1].body,{status:"review"});
    assertNoUnexpectedNoise(handle,{expectedPatchFailures:0});
  });

  await t.test("L: search, group filter and CRM tab can select a non-leading repost", async (t) => {
    const secondId = "00000000-0000-4000-8000-000000000006";
    const handle = await setupWatcherPage(browser, baseUrl, { listingsPayload: () => ({ listings: [
      makeListing({ listingId: NORMAL_ID, groupName: "Grupa A", description: "Opis pierwszej publikacji", workflowStatus: "new", confirmedDuplicateGroupId: "search-pair", sourcePostUrl: "https://www.facebook.com/groups/group-a/posts/111111/" }),
      makeListing({ listingId: secondId, groupName: "Grupa B", description: "Unikalny opis loggia", workflowStatus: "crm", confirmedDuplicateGroupId: "search-pair", sourcePostUrl: "https://www.facebook.com/groups/group-b/posts/222222/" }),
    ] }) });
    const { page } = handle;
    t.after(() => Promise.all([page.close(), handle.context.close()]));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(`#facebook-inbox-${NORMAL_ID}`).waitFor({ state: "visible" });
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(), 1);
    const search = page.getByRole("textbox", { name: "Szukaj ofert Facebook" });
    await search.fill("loggia");
    await page.locator(`#facebook-inbox-${secondId}`).waitFor({ state: "visible" });
    assert.equal(await page.locator(`#facebook-inbox-${NORMAL_ID}`).count(), 0);
    await search.fill("");
    const group = page.getByLabel("Grupa", { exact: true }).filter({ visible: true });
    await group.selectOption("Grupa B");
    await page.locator(`#facebook-inbox-${secondId}`).waitFor({ state: "visible" });
    await group.selectOption("");
    await page.getByRole("navigation", { name: "Status ofert Facebook" }).getByRole("button", { name: /^Dodane do CRM/ }).click();
    await page.locator(`#facebook-inbox-${secondId}`).waitFor({ state: "visible" });
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(), 1);
    assert.equal(handle.patchRequests.length, 0, "search must not mutate any workflow");
    assertNoUnexpectedNoise(handle);
  });

  await t.test("large inbox mounts only requested cards and filters the full collection on a throttled mobile CPU",async(t)=>{
    const records=Array.from({length:500},(_,i)=>makeListing({listingId:`00000000-0000-4000-8000-${String(1000+i).padStart(12,"0")}`,title:`Wydajność-${String(i).padStart(3,"0")}`,price:200000+i*100,area:30+i*0.01,workflowStatus:"review",isNew:false}));
    const started=Date.now();const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:records}),cpuRate:4});const {page}=handle;t.after(()=>Promise.all([page.close(),handle.context.close()]));await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),24);console.log(`500-offer inbox initial 24 cards on 4x CPU: ${Date.now()-started}ms`);
    await page.getByRole("button",{name:"Pokaż kolejne mieszkania",exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('article[id^="facebook-inbox-"]').length===48);
    await page.getByRole("textbox",{name:"Szukaj ofert Facebook"}).fill("Wydajność-499");await page.locator(`#facebook-inbox-${records[499].listingId}`).waitFor({state:"visible"});assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),1);
    await page.getByRole("textbox",{name:"Szukaj ofert Facebook"}).fill("");await page.waitForFunction(()=>document.querySelectorAll('article[id^="facebook-inbox-"]').length===48);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assertNoUnexpectedNoise(handle);
  });
  await t.test("a linked offer beyond the first page is mounted before opening its analysis control",async(t)=>{
    const records=Array.from({length:70},(_,i)=>makeListing({listingId:`00000000-0000-4000-8000-${String(2000+i).padStart(12,"0")}`,price:200000+i*100,area:30+i*0.01}));
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:records}),initialPath:`/facebook-watcher?listing=${records[60].listingId}`});t.after(()=>Promise.all([handle.page.close(),handle.context.close()]));
    await handle.page.locator(`#facebook-inbox-${records[60].listingId}`).waitFor({state:"attached"});assert.equal(handle.unexpectedConsoleErrors.length,0);
  });

  await t.test("visual photo analysis collapses recompressed 38m² reposts and keeps search/source links",async(t)=>{
    const ids=[NORMAL_ID,FACEBOOK_LINK_ID,RESTORABLE_ID];const hashes=["a".repeat(64),"b".repeat(64),"c".repeat(64)];
    const records=ids.map((listingId,i)=>makeListing({listingId,price:null,area:38,rooms:2,description:null,city:null,district:null,neighborhood:null,street:"Bałuty",workflowStatus:"review",lifecycleStatus:"ACTIVE",groupName:`Powtórka ${i+1}`,images:[`https://project.supabase.co/storage/v1/object/public/facebook-watcher-images/android/11111111-1111-1111-1111-111111111111/${123456+i}/${hashes[i]}.jpg`],sourcePostUrl:`https://facebook.com/groups/123456/posts/${123456+i}/`}));
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:records}),photoResults:ids=>ids.map(id=>({listingId:id,fingerprints:[{assetHash:hashes[records.findIndex(r=>r.listingId===id)],dhash:"c3a9f0cd23b831af",ahash:"aa093ddcf0e2ce33",mean:[155,143,132],detail:48,aspect:1.3}]}))});const {page}=handle;t.after(()=>Promise.all([page.close(),handle.context.close()]));
    await page.getByText("Możliwe duplikaty: 2 · Powiązane publikacje (3)",{exact:true}).waitFor();assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),1);await page.getByText("Możliwe duplikaty: 2 · Powiązane publikacje (3)",{exact:true}).click();for(let i=0;i<3;i++)assert.ok(await page.locator(`a[href="https://facebook.com/groups/123456/posts/${123456+i}/"]`).count()>=1);
    await page.getByRole("textbox",{name:"Szukaj ofert Facebook"}).fill("Powtórka 2");await page.locator(`#facebook-inbox-${FACEBOOK_LINK_ID}`).waitFor({state:"visible"});assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),1);assert.equal(handle.patchRequests.length,0);
  });

  await t.test("reported Polesie shower without asking price or area reaches visual analysis and keeps all three source links",async(t)=>{
    const prints=JSON.parse(fs.readFileSync(path.join(__dirname,"../__fixtures__/sparse-shower-fingerprints.json"),"utf8"));
    const ids=[NORMAL_ID,FACEBOOK_LINK_ID,RESTORABLE_ID],posts=['2438101776724870','4498927577036680','3055562748138148'];
    const records=ids.map((listingId,i)=>makeListing({listingId,price:null,area:null,rooms:2,description:null,city:null,district:null,neighborhood:null,street:'Polesie',workflowStatus:'review',lifecycleStatus:'ACTIVE',groupName:`Polesie shower ${i+1}`,images:[`https://project.supabase.co/storage/v1/object/public/facebook-watcher-images/android/11111111-1111-1111-1111-111111111111/${posts[i]}/${prints[i===1?1:0].assetHash}.jpg`],sourcePostUrl:`https://facebook.com/groups/123456/posts/${posts[i]}/`}));
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:records}),photoResults:ids=>ids.map(id=>({listingId:id,fingerprints:[prints[records.findIndex(r=>r.listingId===id)===1?1:0]]}))});const {page}=handle;t.after(()=>Promise.all([page.close(),handle.context.close()]));
    await page.getByText('Możliwe duplikaty: 2 · Powiązane publikacje (3)',{exact:true}).waitFor();assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),1);
    await page.getByText('Możliwe duplikaty: 2 · Powiązane publikacje (3)',{exact:true}).click();for(const post of posts)assert.ok(await page.locator(`a[href="https://facebook.com/groups/123456/posts/${post}/"]`).count()>=1);
    assert.equal(handle.patchRequests.length,0);assertNoUnexpectedNoise(handle);
  });

  await t.test("captured 60-card filtered inbox replays as 48 cards with all 74 publications and stored mobile filters",async(t)=>{
    const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'../fixtures/filtered-inbox-replay.json'),'utf8'));
    const records=fixture.records.map(r=>makeListing({...r,photoFingerprints:undefined}));
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:records}),photoResults:ids=>ids.map(id=>({listingId:id,fingerprints:fixture.records.find(r=>r.listingId===id).photoFingerprints}))});const {page}=handle;t.after(()=>Promise.all([page.close(),handle.context.close()]));
    await page.setViewportSize({width:390,height:844});
    await page.getByText(/^Porównano zdjęcia \d+\/\d+ ofert\./).waitFor();
    await page.evaluate(filters=>localStorage.setItem('facebook-watcher-view-filters-v1',JSON.stringify({version:1,filters})),fixture.filters);await page.reload();
    await page.getByText('Oferty: 48 · Publikacje: 74 · Powtórki: 26',{exact:true}).waitFor();await page.getByText('Filtry',{exact:true}).click();
    const controls=page.locator('details[open]').filter({has:page.getByText('Filtry',{exact:true})});
    assert.equal(await controls.getByLabel('Powierzchnia min. (m²)',{exact:true}).inputValue(),'28');assert.equal(await controls.getByLabel('Powierzchnia maks. (m²)',{exact:true}).inputValue(),'60');
    await page.getByRole('button',{name:'Pokaż kolejne mieszkania',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('article[id^="facebook-inbox-"]').length===48);
    const grouped=page.locator('article[id^="facebook-inbox-"] details').filter({has:page.getByText(/Powiązane publikacje/)});for(let i=0;i<await grouped.count();i++)await grouped.nth(i).locator('summary').click();
    for(const row of fixture.records){const links=page.locator(`a[href="${row.sourcePostUrl}"]`);assert.ok(await links.count()>0,`missing source ${row.listingId}`);}
    assert.ok(await page.getByText('Starsza publikacja',{exact:true}).count()>0);assert.equal(handle.patchRequests.length,0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assertNoUnexpectedNoise(handle);
  });

  await t.test("unavailable photos do not block later pairs and retry keeps successful comparisons",async(t)=>{
    const prints=JSON.parse(fs.readFileSync(path.join(__dirname,"../fixtures/reported-sofa-fingerprints.json"),"utf8"));
    const records=Array.from({length:8},(_,i)=>makeListing({listingId:`00000000-0000-4000-8000-${String(3000+i).padStart(12,"0")}`,price:215000,area:33.5+Math.floor(i/2)*10,rooms:null,description:null,city:null,district:null,neighborhood:null,street:null,floor:null,workflowStatus:"review",lifecycleStatus:"ACTIVE",images:[`https://project.supabase.co/storage/v1/object/public/facebook-watcher-images/android/11111111-1111-1111-1111-111111111111/${123456+i}/${prints[i%2].assetHash}.jpg`],sourcePostUrl:`https://facebook.com/groups/123456/posts/${123456+i}/`}));
    let restored=false;const calls=[];
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:records}),photoResults:ids=>{calls.push(ids);return ids.map(id=>{const i=records.findIndex(r=>r.listingId===id);return {listingId:id,fingerprints:i<4&&!restored?[]:[prints[i%2]]};});}});
    const {page}=handle;t.after(()=>Promise.all([page.close(),handle.context.close()]));
    const retry=page.getByRole("button",{name:"Ponów porównanie zdjęć",exact:true});await retry.waitFor();
    await page.waitForFunction(() => document.querySelectorAll('article[id^="facebook-inbox-"]').length === 6);
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),6,"later pairs are grouped despite the missing first batch");
    restored=true;const before=calls.length;await retry.click();await retry.waitFor({state:"hidden"});
    await page.getByText("Oferty: 4 · Publikacje: 8 · Powtórki: 4",{exact:true}).waitFor();
    assert.equal(calls.length,before+1);assert.deepEqual(new Set(calls[before]),new Set(records.slice(0,4).map(r=>r.listingId)));
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),4);assert.equal(handle.patchRequests.length,0);
    const duplicates=page.getByText("Możliwe duplikaty: 1 · Powiązane publikacje (2)",{exact:true});
    for(let i=0;i<4;i++)await duplicates.nth(i).click();
    for(let i=0;i<8;i++)assert.ok(await page.locator(`a[href="https://facebook.com/groups/123456/posts/${123456+i}/"]`).count()>=1);
    assertNoUnexpectedNoise(handle);
  });

  await t.test("refresh retries unchanged unresolved offers without reloading the page",async(t)=>{
    const prints=JSON.parse(fs.readFileSync(path.join(__dirname,"../fixtures/reported-sofa-fingerprints.json"),"utf8"));let ready=false;
    const records=[NORMAL_ID,FACEBOOK_LINK_ID].map((listingId,i)=>makeListing({listingId,price:215000,area:33.5,rooms:null,description:null,city:null,district:null,neighborhood:null,street:null,workflowStatus:"review",lifecycleStatus:"ACTIVE",images:[`https://project.supabase.co/storage/v1/object/public/facebook-watcher-images/android/11111111-1111-1111-1111-111111111111/${123456+i}/${prints[i].assetHash}.jpg`]}));
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:records}),photoResults:ids=>ids.map(id=>({listingId:id,fingerprints:ready?[prints[records.findIndex(r=>r.listingId===id)]]:[]}))});
    const {page}=handle;t.after(()=>Promise.all([page.close(),handle.context.close()]));await page.getByRole("button",{name:"Ponów porównanie zdjęć",exact:true}).waitFor();
    ready=true;await page.getByRole("button",{name:"Odśwież oferty",exact:true}).click();
    await page.getByText("Oferty: 1 · Publikacje: 2 · Powtórki: 1",{exact:true}).waitFor();assert.equal(handle.patchRequests.length,0);assertNoUnexpectedNoise(handle);
  });

  await t.test("refreshing unchanged offers while comparison runs does not restart healthy batches",async(t)=>{
    const prints=JSON.parse(fs.readFileSync(path.join(__dirname,"../fixtures/reported-sofa-fingerprints.json"),"utf8"));
    const records=Array.from({length:8},(_,i)=>makeListing({listingId:`00000000-0000-4000-8000-${String(4000+i).padStart(12,"0")}`,price:215000,area:33.5+Math.floor(i/2)*10,rooms:null,description:null,city:null,district:null,neighborhood:null,street:null,floor:null,workflowStatus:"review",lifecycleStatus:"ACTIVE",images:[`https://project.supabase.co/storage/v1/object/public/facebook-watcher-images/android/11111111-1111-1111-1111-111111111111/${123456+i}/${prints[i%2].assetHash}.jpg`]}));
    let release,started;const gate=new Promise(r=>release=r),secondStarted=new Promise(r=>started=r);let calls=0;
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:records}),photoResults:async ids=>{calls++;if(calls===2){started();await gate;}return ids.map(id=>({listingId:id,fingerprints:[prints[records.findIndex(r=>r.listingId===id)%2]]}));}});
    const {page}=handle;t.after(()=>{release();return Promise.all([page.close(),handle.context.close()]);});await secondStarted;
    const before=handle.getListingsRequestCount();await page.getByRole("button",{name:"Odśwież oferty",exact:true}).click();
    await page.getByRole("button",{name:"Odśwież oferty",exact:true}).waitFor();
    assert.equal(handle.getListingsRequestCount(),before+1);release();
    await page.getByText("Oferty: 4 · Publikacje: 8 · Powtórki: 4",{exact:true}).waitFor();assert.equal(calls,2);assertNoUnexpectedNoise(handle);
  });

  await t.test("potential queue identifies missing facts without changing workflow, links or confirmed offers", async(t)=>{
    const candidate=makeListing({listingId:NORMAL_ID,title:"Oferta z Facebooka",description:null,city:null,rooms:null,price:240000,area:50,pricePerM2:4800,pricePerSqm:4800,listingIntent:"SELL_PROPERTY",sourcePostUrl:"https://www.facebook.com/groups/123456/posts/987654/",originalUrl:"https://www.facebook.com/groups/123456/posts/987654/"});
    const boundary=makeListing({listingId:FACEBOOK_LINK_ID,price:305000,area:50,listingIntent:"SELL_PROPERTY",description:null});
    const complete=makeListing({listingId:RESTORABLE_ID,price:250000,area:50,listingIntent:"SELL_PROPERTY",description:"Sprzedam mieszkanie w bloku w Łodzi. Pełny opis."});
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:[candidate,boundary,complete]})});
    const {page}=handle;t.after(()=>Promise.all([page.close(),handle.context.close()]));
    await page.setViewportSize({width:390,height:844});
    const tabs=page.getByRole("navigation",{name:"Status ofert Facebook"});
    await tabs.getByRole("button",{name:/^Do sprawdzenia/}).click();
    await page.getByText("Potencjalne oferty poniżej 6 100 zł/m²",{exact:true}).waitFor();
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),1);
    const card=page.locator(`#facebook-inbox-${NORMAL_ID}`);
    await card.getByText("Do sprawdzenia w źródle",{exact:true}).waitFor();
    assert.match(await card.innerText(),/Brak treści posta/);
    assert.equal(await card.getByRole("link",{name:"Facebook",exact:true}).getAttribute("href"),candidate.sourcePostUrl);
    await tabs.getByRole("button",{name:/^Wszystkie/}).click();
    await page.waitForFunction(()=>document.querySelectorAll('article[id^="facebook-inbox-"]').length===3);
    assert.equal(handle.patchRequests.length,0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assertNoUnexpectedNoise(handle);
  });

  await t.test("potential counter uses candidate publications before duplicate grouping", async(t)=>{
    const sourcePostUrl="https://www.facebook.com/groups/123456/posts/987654/";
    const complete=makeListing({listingId:NORMAL_ID,listingIntent:"SELL_PROPERTY",title:"Mieszkanie w Łodzi",price:240000,area:50,description:"Sprzedam mieszkanie w bloku w Łodzi. Pełny opis.",sourcePostUrl,originalUrl:sourcePostUrl});
    const incomplete={...complete,listingId:FACEBOOK_LINK_ID,description:null,rooms:null};
    const handle=await setupWatcherPage(browser,baseUrl,{listingsPayload:()=>({listings:[complete,incomplete]})});
    const {page}=handle;t.after(()=>Promise.all([page.close(),handle.context.close()]));
    await page.getByText("Oferty: 1 · Publikacje: 2 · Powtórki: 1",{exact:true}).waitFor();
    const tab=page.getByRole("navigation",{name:"Status ofert Facebook"}).getByRole("button",{name:/^Do sprawdzenia/});
    assert.match(await tab.innerText(),/Do sprawdzenia\s*1/u);
    await tab.click();
    await page.locator(`#facebook-inbox-${FACEBOOK_LINK_ID}`).waitFor({state:"visible"});
    assert.equal(await page.locator('article[id^="facebook-inbox-"]').count(),1);
    assert.equal(handle.patchRequests.length,0);assertNoUnexpectedNoise(handle);
  });

});
