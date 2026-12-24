/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { chromium } = require("playwright");

const listingId = "db82d135-62ea-468f-a264-acdc0d138129";
const postId = "1749121366325600";
const filterId = "11111111-1111-4111-8111-111111111111";
const now = "2026-09-06T12:00:00.000Z";
const operatorSession = {
  access_token: "browser-test-access-token",
  refresh_token: "browser-test-refresh-token",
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

const filter = {
  id: filterId,
  name: "Browser gallery test",
  sources: ["facebook"],
  city: "Łódź",
  districts: [],
  priceMin: null,
  priceMax: null,
  areaMin: null,
  areaMax: null,
  rooms: [],
  floorMin: null,
  floorMax: null,
  excludeGroundFloor: false,
  excludeTopFloor: false,
  buildingTypes: [],
  ownershipTypes: [],
  marketType: null,
  privateOnly: false,
  maxPricePerSqm: 12_000,
  requiredKeywords: [],
  excludedKeywords: [],
  minFlipScore: null,
  minEstimatedProfit: null,
  maxEstimatedRenovationCost: null,
  scanIntervalMinutes: 60,
  isActive: true,
  lastScannedAt: now,
  createdAt: now,
  updatedAt: now,
  totalMatches: 0,
  newMatches: 0,
  lastScan: null,
};

const result = {
  id: listingId,
  title: "Real Facebook review fixture",
  description: "Mieszkanie do oceny",
  price: 300_000,
  area: 44,
  rooms: 2,
  floor: "2",
  totalFloors: "4",
  buildingType: null,
  ownership: null,
  images: [],
  pricePerSqm: 6818,
  locationText: "Łódź",
  address: null,
  city: "Łódź",
  district: null,
  thumbnailUrl: null,
  originalUrl: `https://www.facebook.com/groups/example/permalink/${postId}/`,
  source: "facebook",
  listingStatus: "active",
  isActive: true,
  firstSeenAt: now,
  lastSeenAt: now,
  firstMatchedAt: now,
  lastMatchedAt: now,
  previousPrice: null,
  currentPrice: 300_000,
  isNew: false,
  hasPriceDrop: false,
  priceDropAmount: null,
  matchReasons: [],
  unknownFields: ["buildingType"],
  decisionBucket: "REVIEW",
  lifecycleStatus: "REVIEW",
  reviewReason: "BUILDING_UNVERIFIED",
  missingFields: ["buildingType"],
  manualDecision: null,
  galleryStatus: "NOT_REQUESTED",
  galleryJobId: null,
  galleryTotal: 0,
  galleryPersistedCount: 0,
  galleryError: null,
};

const listPayload = {
  filters: [filter],
  latestScan: null,
  summary: { activeFilters: 1, pausedFilters: 0, listingsCount: 1, activeListings: 0, removedListings: 0, newMatches: 0 },
};

const resultsPayload = {
  filter,
  results: [],
  reviewResults: [result],
  archivedResults: [],
  counts: { active: 0, review: 1, archived: 0 },
  total: 0,
  newMatches: 0,
  lastScan: null,
  sourceScans: [],
};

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

async function waitForServer(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ready = await new Promise((resolve) => {
      const request = http.get(url, (response) => {
        response.resume();
        resolve((response.statusCode ?? 500) < 500);
      });
      request.setTimeout(1_500, () => request.destroy());
      request.once("error", () => resolve(false));
    });
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Local Next server did not become ready within 60 seconds");
}

test("Finder navigation keeps context on phones and desktop", { timeout: 600_000 }, async (t) => {
  const port = await freePort();
  const authPort = await freePort();
  const root = path.resolve(__dirname, "../../..");
  const nextBin = require.resolve("next/dist/bin/next");
  const authServer = http.createServer((request, response) => {
    if (request.url === "/auth/v1/user") { response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify(operatorSession.user)); return; }
    if (request.url?.startsWith("/rest/v1/")) { response.writeHead(200, { "content-type": "application/json" }); response.end("[]"); return; }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "not found" }));
  });
  await new Promise((resolve, reject) => { authServer.once("error", reject); authServer.listen(authPort, "127.0.0.1", resolve); });
  t.after(() => authServer.close());
  const offlinePreload = path.resolve(root, "features/test-support/offline-next.cjs");
  const childEnv = {
    PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: process.env.LOCALAPPDATA, APPDATA: process.env.APPDATA,
    NODE_ENV: "test",
    NODE_OPTIONS: `--use-system-ca --require=${offlinePreload}`,
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${authPort}`,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "browser-test-publishable-key",
  };
  await new Promise((resolve, reject) => {
    const build = spawn(process.execPath, [nextBin, "build", "--webpack"], { cwd: root, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    let buildOutput = "";
    build.stdout.on("data", (chunk) => { buildOutput = `${buildOutput}${chunk}`.slice(-8_000); });
    build.stderr.on("data", (chunk) => { buildOutput = `${buildOutput}${chunk}`.slice(-8_000); });
    build.once("error", reject);
    build.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`next build failed with exit code ${code}; output: ${buildOutput}`))));
  });
  const server = spawn(process.execPath, [nextBin, "start", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: root, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", () => {});
  server.stderr.on("data", () => {});
  t.after(() => { if (!server.killed) server.kill(); });
  await waitForServer(`http://127.0.0.1:${port}/flip-finder`);
  // CI installs Playwright's own Chromium; a sandbox may provide another build at a fixed path.
  const executablePath = process.env.FINDER_TEST_CHROMIUM_PATH || undefined;
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  const baseUrl = `http://127.0.0.1:${port}`;


  const cards = Array.from({ length: 25 }, (_, index) => ({ ...result, id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, title: `Mieszkanie nawigacja ${index + 1}`, decisionBucket: "MATCHED", lifecycleStatus: "ACTIVE", missingFields: [], reviewReason: null }));
  for (const width of [390, 1280]) {
    await t.test(`Back closes preview; filter, source, sort and position survive Deal Room return (${width}px)`, async () => {
      const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 600, hasTouch: width < 600 });
      await context.addCookies([{ name: "sb-127-auth-token", value: JSON.stringify(operatorSession), url: baseUrl, httpOnly: true, sameSite: "Lax" }]);
      const page = await context.newPage();
      const errors = [];
      const removed = new Set();
      let removeCalls = 0;
      let failRemoval = true;
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/api/flip-finder/**", async route => {
        const pathname = new URL(route.request().url()).pathname;
        let payload = { ok: true };
        let status = 200;
        if (pathname === "/api/flip-finder/search-filters") payload = listPayload;
        else if (pathname.endsWith("/results")) payload = { ...resultsPayload, results: cards.filter(card => !removed.has(card.id)), reviewResults: [], counts: { active: cards.length - removed.size, review: 0, archived: removed.size }, total: cards.length - removed.size };
        else if (pathname.endsWith("/availability")) payload = { result: "temporary_failure", checkedAt: new Date().toISOString(), reason: "browser_verification" };
        else if (pathname.endsWith("/clear-results")) {
          removeCalls++;
          const body = route.request().postDataJSON();
          assert.deepEqual(body, { listingId: cards[9].id, includeLinkedCopies: true });
          if (failRemoval) { status = 409; payload = { message: "Trwa skan. Ponów po zakończeniu." }; }
          else { removed.add(body.listingId); payload = { ok: true, archivedCount: 1 }; }
        }
        else if (pathname.endsWith("/latest-run")) payload = { runId: null };
        else if (pathname.endsWith("/investment")) { status = 404; payload = { code: "NOT_COMPUTED" }; }
        await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) });
      });
      await page.goto(`${baseUrl}/flip-finder?activeFilter=${filterId}`);
      const query = page.getByRole("searchbox", { name: "Szukaj ofert" });
      await query.waitFor();
      await query.fill("nawigacja");
      await page.getByLabel("Sortowanie", { exact: false }).selectOption("price_asc");
      assert.equal(await page.getByTestId("finder-source-details").getAttribute("open"), null);
      await page.getByTestId("finder-source-details").locator("summary").click();
      await page.getByTestId("finder-source-count-facebook").click();
      const card = page.locator("article").filter({ has: page.getByRole("button", { name: /Mieszkanie nawigacja 10/ }) }).first();
      await card.getByRole("button", { name: /Mieszkanie nawigacja 10/ }).scrollIntoViewIfNeeded();
      const previewPosition = await page.evaluate(() => window.scrollY);
      await card.getByRole("button", { name: /Mieszkanie nawigacja 10/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await page.waitForFunction(() => Boolean(history.state?.finderPreview));
      const routeBeforeBack = page.url();
      // A real history traversal, equivalent to Android's Back gesture.
      await page.evaluate(() => history.back());
      await dialog.waitFor({ state: "hidden" });
      assert.equal(page.url(), routeBeforeBack, "Back must leave the user in Finder");
      await page.waitForFunction(position => Math.abs(window.scrollY - position) < 80, previewPosition);
      await card.getByRole("button", { name: /Mieszkanie nawigacja 10/ }).click();
      await dialog.waitFor();
      // Overlay must intercept bottom navigation coordinates, even while scrolling.
      if (width < 600) {
        const protectedNav = await page.evaluate(() => {
          const nav = document.querySelector('[aria-label="Nawigacja mobilna"]');
          const r = nav.getBoundingClientRect();
          const at = document.elementFromPoint(r.x + 25, r.y + 25);
          return !at?.closest('[aria-label="Nawigacja mobilna"]');
        });
        assert.equal(protectedNav, true, "modal must cover module navigation");
      }
      await dialog.getByRole("button", { name: "Zamknij", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.waitForFunction(() => !history.state?.finderPreview);
      await card.scrollIntoViewIfNeeded();
      const before = await page.evaluate(() => window.scrollY);
      assert.ok(before > 300, "fixture needs a meaningful list scroll");
      await card.getByRole("link", { name: "Otwórz Deal Room", exact: true }).click();
      await page.waitForURL(/\/deals\//);
      const back = page.getByRole("link", { name: "Wróć do Flip Findera" });
      await back.waitFor();
      assert.ok((await back.getAttribute("href")).includes(`activeFilter=${filterId}`));
      await back.click();
      await page.waitForURL(/\/flip-finder\?/);
      await page.waitForFunction(() => document.querySelector('input[aria-label="Szukaj ofert"]')?.value === "nawigacja");
      assert.equal(await page.getByLabel("Sortowanie", { exact: false }).inputValue(), "price_asc");
      await page.waitForFunction(({ before }) => Math.abs(window.scrollY - before) < 80, { before });
      assert.equal(await page.getByTestId("finder-source-count-facebook").getAttribute("aria-pressed"), "true");
      assert.equal(await page.getByTestId("finder-source-details").evaluate(el => el.open), true, "portal expansion survives return without moving card layout");
      // Browser/Android Back from a full route must also restore after async data loads.
      await card.getByRole("link", { name: "Otwórz Deal Room", exact: true }).click();
      await page.waitForURL(/\/deals\//);
      await page.getByRole("link", { name: "Wróć do Flip Findera" }).waitFor();
      await page.goBack();
      await query.waitFor();
      await page.waitForFunction(({ before }) => Math.abs(window.scrollY - before) < 80, { before });
      // A TOP notification must reveal its exact listing without overwriting
      // the browsing filters that were deliberately narrowed beforehand.
      await query.fill("nawigacja 10");
      await page.waitForFunction(filterId => JSON.parse(sessionStorage.getItem(`finder-view:${filterId}`) || "{}").query === "nawigacja 10", filterId);
      await page.goto(`${baseUrl}/flip-finder?activeFilter=${filterId}&listing=${cards[0].id}`);
      await dialog.getByRole("heading", {name:"Mieszkanie nawigacja 1",exact:true}).waitFor();
      assert.equal(await page.locator('input[aria-label="Szukaj ofert"]').inputValue(), "");
      assert.equal(await page.evaluate(filterId => JSON.parse(sessionStorage.getItem(`finder-view:${filterId}`)).query, filterId), "nawigacja 10");
      await dialog.getByRole("button", {name:"Zamknij",exact:true}).click();
      await dialog.waitFor({state:"hidden"});
      await page.goto(`${baseUrl}/flip-finder?activeFilter=${filterId}`);
      await page.waitForFunction(() => document.querySelector('input[aria-label="Szukaj ofert"]')?.value === "nawigacja 10");
      const match = page.getByTestId("finder-card").filter({ hasText: "Mieszkanie nawigacja 10" });
      const details = match.getByTestId("finder-offer-details");
      assert.equal(await details.getAttribute("open"), null, "extra dates and investment numbers are collapsed");
      await details.locator("summary").click();
      await details.getByText(/Odczyt w skanie nie jest potwierdzeniem/).waitFor();
      await details.locator("summary").click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no horizontal overflow");
      await match.getByRole("button", { name: "Sprawdź aktualność", exact: true }).click();
      await match.getByRole("status").filter({ hasText: "Źródło zwróciło weryfikację przeglądarki" }).waitFor();
      assert.equal(await match.getByRole("link", { name: "Otwórz źródło", exact: true }).getAttribute("href"), result.originalUrl);
      page.once("dialog", dialog => dialog.dismiss());
      await match.getByRole("button", { name: "Usuń z dopasowań", exact: true }).click();
      assert.equal(removeCalls, 0, "cancel does not mutate");
      page.once("dialog", dialog => dialog.accept());
      await match.getByRole("button", { name: "Usuń z dopasowań", exact: true }).click();
      await match.getByRole("alert").filter({ hasText: "Trwa skan" }).waitFor();
      assert.equal(removed.size, 0, "failure keeps the card");
      failRemoval = false;
      page.once("dialog", dialog => dialog.accept());
      await match.getByRole("button", { name: "Usuń z dopasowań", exact: true }).click();
      await match.waitFor({ state: "detached" });
      assert.equal(removed.size, 1);
      assert.equal(await query.inputValue(), "nawigacja 10", "removal preserves browsing context");
      await page.reload();
      await query.waitFor();
      assert.equal(await page.getByTestId("finder-card").count(), 0, "removed card stays out after reload");
      await query.fill("");
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="finder-card"]').length === 24);
      assert.deepEqual(errors, [], "no client errors during round trip");
      await context.close();
    });
  }
});
