/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { chromium } = require("playwright");

/**
 * Real-browser proof for "Ustawienia filtra" on phones (Samsung report,
 * 14.10.2026): the old dropdown (absolute right-0, w-[min(92vw,34rem)])
 * was aligned to a narrow trigger and ran off the LEFT edge of the screen,
 * and the filter actions hid behind a three-dots menu. The real Next build
 * renders the page; only the Finder API is mocked.
 */

const filterId = "11111111-1111-4111-8111-111111111111";
const now = "2026-10-14T12:00:00.000Z";
const operatorSession = {
  access_token: "browser-test-access-token",
  refresh_token: "browser-test-refresh-token",
  token_type: "bearer",
  expires_in: 3_600,
  expires_at: 4_102_444_800,
  user: { id: "44444444-4444-4444-8444-444444444444", email: "operator@example.test", app_metadata: { role: "operator" }, user_metadata: {}, aud: "authenticated", created_at: now },
};

// Deliberately long values: wrapping must never widen the dialog.
const filter = {
  id: filterId,
  name: "Flip Łódź Bałuty Teofilów Widzew Śródmieście — mieszkania do remontu bez pośredników",
  sources: ["otodom", "olx", "morizon", "gratka", "nieruchomosci_online", "domiporta", "sprzedajemy", "adresowo", "oferty_net", "szybko", "domy"],
  city: "Łódź",
  districts: ["Bałuty", "Teofilów", "Widzew-Wschód", "Śródmieście-Wschód", "Polesie", "Górna", "Retkinia-Zachód-Smulsko"],
  priceMin: null, priceMax: 450_000, areaMin: 31, areaMax: 75, rooms: [1, 2, 3, 4], floorMin: null, floorMax: null,
  excludeGroundFloor: false, excludeTopFloor: false, buildingTypes: [], ownershipTypes: [], marketType: null, privateOnly: false,
  maxPricePerSqm: 6_500, requiredKeywords: [], excludedKeywords: [], minFlipScore: null, minEstimatedProfit: null, maxEstimatedRenovationCost: null,
  scanIntervalMinutes: 60, finderScanIntervalMinutes: 300, isActive: true, lastScannedAt: now, createdAt: now, updatedAt: now,
  totalMatches: 0, newMatches: 0, lastScan: null,
};

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function waitForServer(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ready = await new Promise((resolve) => {
      const request = http.get(url, (response) => { response.resume(); resolve((response.statusCode ?? 500) < 500); });
      request.setTimeout(1_500, () => request.destroy());
      request.once("error", () => resolve(false));
    });
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Local Next server did not become ready within 60 seconds");
}

test("Finder TOP per-device opt-in, preferences, test and disable on mobile", { timeout: 600_000 }, async (t) => {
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
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: "BElzb2xhdGVkVGVzdFB1YmxpY0tleQ",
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


  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  t.after(() => context.close());
  await context.addCookies([{ name: "sb-127-auth-token", value: JSON.stringify(operatorSession), url: baseUrl, httpOnly: true, sameSite: "Lax" }]);
  await context.addInitScript(() => {
    window.permissionRequests = 0;
    Object.defineProperty(window, "Notification", { configurable: true, value: { permission: "default", requestPermission: async () => { window.permissionRequests++; return "granted"; } } });
    Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
    const subscription = { endpoint: "https://fcm.googleapis.com/current-device", toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "fixture-public-key", auth: "fixture-auth" } }; } };
    const registration = { pushManager: { getSubscription: async () => subscription, subscribe: async () => subscription } };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { ready: Promise.resolve(registration), register: async () => registration } });
  });
  const page = await context.newPage();
  let saved = null, enabled = false;
  const writes = [];
  await page.route("**/api/push/finder**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    const input = JSON.parse(route.request().postData() || "{}");
    let payload = {ok:true};
    if (pathname.endsWith("/status")) payload = { filters:[{id:filter.id,name:filter.name}], subscription:saved ? {enabled,preferences:saved.preferences,lastCheckedAt:null} : null };
    else if (route.request().method() === "DELETE") { enabled=false; writes.push({action:"disable",input}); }
    else if (pathname.endsWith("/test")) { writes.push({action:"test",input}); payload={sent:1}; }
    else { saved=input; enabled=true; writes.push({action:"save",input}); }
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(payload)});
  });
  // The key is public; no real subscription or transport is used in this test.
  await page.goto(`${baseUrl}/settings`);
  const section = page.locator('section[aria-labelledby="finder-top-settings"]');
  await section.getByText("Wyłączone na tym urządzeniu",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.permissionRequests),0,"opening settings must not prompt for permission");
  await section.getByLabel("Maksymalnie powiadomień dziennie").fill("2");
  await section.getByLabel("Obniżka co najmniej (%)").fill("10");
  await section.getByRole("button",{name:"Włącz TOP na tym urządzeniu"}).click();
  await section.getByRole("button",{name:"Test na tym urządzeniu"}).waitFor();
  assert.equal(await page.evaluate(()=>window.permissionRequests),1);
  assert.equal(saved.preferences.dailyLimit,2); assert.equal(saved.preferences.dropPercent,10);
  assert.deepEqual(saved.preferences.filterIds,[filter.id]);
  await section.getByRole("button",{name:"Test na tym urządzeniu"}).click();
  await section.getByText("Wysłano test na to urządzenie. Sprawdź powiadomienia telefonu.").waitFor();
  assert.deepEqual(writes.at(-1),{action:"test",input:{endpoint:"https://fcm.googleapis.com/current-device"}});
  await page.reload();
  await section.getByText("Włączone na tym urządzeniu",{exact:true}).waitFor();
  assert.equal(await section.getByLabel("Maksymalnie powiadomień dziennie").inputValue(),"2");
  await section.getByRole("button",{name:"Wyłącz TOP",exact:true}).click();
  await section.getByText("Wyłączone na tym urządzeniu",{exact:true}).waitFor();
  assert.deepEqual(writes.at(-1),{action:"disable",input:{endpoint:"https://fcm.googleapis.com/current-device"}});
  await section.getByLabel("Reguła powiadomień",{exact:true}).selectOption("block_6100");
  await section.getByRole("button",{name:"Włącz regułę na tym urządzeniu",exact:true}).click();
  await section.getByRole("heading",{name:"Blok poniżej 6100 zł/m² — po skanie",exact:true}).waitFor();
  assert.equal(saved.preferences.notificationRule,"block_6100");
  await page.reload();
  await section.getByText("Włączone na tym urządzeniu",{exact:true}).waitFor();
  assert.equal(await section.getByLabel("Reguła powiadomień",{exact:true}).inputValue(),"block_6100");
  const overflow = await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  assert.equal(overflow,false,"mobile settings must not overflow");
});
