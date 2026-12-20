/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const { chromium } = require('playwright');
const { addOperatorSessionCookie, ensureProductionBuild, startFakeSupabaseAuthServer } = require('../test-support/browser-auth.cjs');
async function freePort() { const server = http.createServer(); await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); }); const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port; }
async function until(fn, timeout = 60000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 100)); } throw Error('Calendar browser server did not become ready'); }

test('private calendar: Warsaw appointment create/reschedule/cancel, pending Google and responsive navigation', { timeout: 600000 }, async () => {
  const root = path.resolve(__dirname, '../..'); const proof = process.env.CALENDAR_PROOF_DIR || path.join(root, 'test-artifacts/calendar');
  fs.mkdirSync(proof, { recursive: true });
  const auth = await startFakeSupabaseAuthServer(); const port = await freePort(); const base = `http://127.0.0.1:${port}`;
  let app, browser;
  try {
    const env = { PATH: process.env.PATH, NODE_ENV: 'test', NODE_OPTIONS: `--use-system-ca --require=${path.join(root, 'features/test-support/offline-next.cjs')}`, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_SUPABASE_URL: auth.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'calendar-browser-test-publishable-key' };
    const next = require.resolve('next/dist/bin/next');
    await ensureProductionBuild(next, root, env);
    app = spawn(process.execPath, [next, 'start', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: root, env });
    const log = fs.createWriteStream(path.join(proof, 'server.log')); app.stdout.pipe(log); app.stderr.pipe(log);
    await until(async () => { try { return (await fetch(`${base}/login`)).status < 500; } catch { return false; } });
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined), headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Europe/Warsaw' }); await addOperatorSessionCookie(context, base);
    const page = await context.newPage(); page.setDefaultTimeout(15000); const errors = []; const providerRequests=[]; page.on('pageerror', error => errors.push(error.message));page.on('request',request=>{if(/(?:^|\.)(?:googleapis\.com|google\.com|connect\.vercel\.com)$/.test(new URL(request.url()).hostname))providerRequests.push(request.url());});
    const events = new Map(); const writes = []; let configured = false, connected = false, syncError = false, firstCreateLost = true; let lastSyncedAt = null;
    const publicEvent = (body, previous) => ({ ...body, id: previous?.id || body.id, status: previous?.status || 'active', version: (previous?.version || 0) + 1, createdAt: previous?.createdAt || '2026-11-28T12:00:00Z', updatedAt: '2026-11-28T12:01:00Z', syncPending: true, googleLastError: null });
    await page.route('**/api/calendar/events**', async route => {
      const request = route.request(); const url = new URL(request.url()); const id = url.pathname.split('/')[4]; const body = request.method() === 'GET' ? null : request.postDataJSON();
      if (request.method() === 'GET') {
        const from = url.searchParams.get('from'), to = url.searchParams.get('to');
        return route.fulfill({ json: { events: [...events.values()].filter(event => event.startsAt >= from && event.startsAt < to), properties: [] } });
      }
      writes.push({ method: request.method(), id, body });
      if (request.method() === 'POST') { const existing = events.get(body.id); const event = existing || publicEvent(body); events.set(event.id, event); if(firstCreateLost){firstCreateLost=false;return route.fulfill({status:503,json:{message:'Sieć przerwała odpowiedź — test.'}});} return route.fulfill({ status: existing ? 200 : 201, json: { event } }); }
      const current = events.get(id); if (!current) return route.fulfill({ status: 404, json: { message: 'Brak wydarzenia' } });
      if (current.version !== body.version) return route.fulfill({ status: 409, json: { message: 'Wydarzenie ma nowszą wersję.' } });
      const updated = request.method() === 'DELETE' ? { ...current, status: 'cancelled', version: current.version + 1, syncPending: true } : publicEvent(body, current);
      events.set(id, updated); return route.fulfill({ json: { event: updated } });
    });
    await page.route('**/api/calendar/connection', async route => route.fulfill({ json: { configured, connected, calendarName: 'Flip Manager', lastSyncedAt, lastError: null, authorizationRequired: !connected } }));
    await page.route('**/api/calendar/sync', async route => {
      if (syncError) return route.fulfill({ status: 503, json: { message: 'Google chwilowo niedostępne — test.' } });
      for (const [id, event] of events) events.set(id, { ...event, syncPending: false }); lastSyncedAt = '2026-11-28T12:30:00Z'; return route.fulfill({ json: { status: 'synced' } });
    });
    await page.goto(`${base}/calendar?google=failed`); await page.getByRole('heading', { name: 'Kalendarz', exact: true }).waitFor();
    await page.getByRole('alert').filter({hasText:'Nie udało się dokończyć połączenia z Google.'}).waitFor();
    await page.getByText('Połączenie Google jest jeszcze niedostępne.', { exact: false }).waitFor();
    const mobileNav = page.getByRole('navigation', { name: 'Nawigacja mobilna', exact: true });
    assert.equal(await mobileNav.getByRole('link').count(), 3);
    const more = mobileNav.getByRole('button', { name: 'Więcej', exact: true });
    const navBox = await mobileNav.boundingBox(); const moreBox = await more.boundingBox();
    assert(moreBox.y >= navBox.y && moreBox.y + moreBox.height <= navBox.y + navBox.height + 1, 'four mobile controls must stay inside the bottom bar');
    await more.click();
    const menu = page.getByRole('dialog', { name: 'Twój Manager', exact: true });
    const calendarLink = menu.getByRole('link', { name: 'Kalendarz', exact: true }); await calendarLink.waitFor();
    assert.equal(await calendarLink.getAttribute('href'), '/calendar');
    await menu.getByRole('button', { name: 'Zamknij', exact: true }).click(); await menu.waitFor({state:'hidden'});
    await page.getByRole('button', { name: 'Dodaj wydarzenie', exact: true }).click();
    const editor = page.getByRole('region', { name: 'Nowe wydarzenie', exact: true });
    await editor.getByLabel('Tytuł', { exact: true }).fill('Wizyta — Tatrzańska 66'); await editor.getByLabel('Rodzaj', { exact: true }).selectOption('viewing');
    await editor.getByLabel('Początek', { exact: true }).fill('2026-12-15T17:00'); await editor.getByLabel('Koniec', { exact: true }).fill('2026-12-15T18:00');
    await editor.getByLabel('Miejsce', { exact: true }).fill('Tatrzańska 66, Łódź'); await editor.getByLabel('Notatka', { exact: true }).fill('Oglądanie mieszkania.');
    await editor.getByRole('button', { name: 'Zapisz wydarzenie', exact: true }).click();
    await page.getByRole('alert').filter({hasText:'Sieć przerwała odpowiedź — test.'}).waitFor();
    await editor.getByRole('button', { name: 'Zapisz wydarzenie', exact: true }).click();
    const list = page.getByRole('region', { name: 'Lista wydarzeń', exact: true }); await list.getByRole('heading', { name: 'Wizyta — Tatrzańska 66', exact: true }).waitFor();
    assert.equal(events.size, 1); const created = [...events.values()][0]; assert.equal(new Date(created.startsAt).toISOString(), '2026-12-15T16:00:00.000Z'); assert.equal(created.timeZone, 'Europe/Warsaw');
    assert.match(await list.innerText(), /17:00/); assert.match(await list.innerText(), /Google nie jest połączone/);
    await page.getByRole('button', { name: 'Poprzedni miesiąc', exact: true }).click(); await list.getByText('Brak zapisanych wydarzeń w tym terminie.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Następny miesiąc', exact: true }).click(); await list.getByRole('heading', { name: 'Wizyta — Tatrzańska 66', exact: true }).waitFor();
    await list.getByRole('button', { name: 'Edytuj', exact: true }).click(); const edit = page.getByRole('region', { name: 'Edytuj wydarzenie', exact: true });
    // Do not use fill/scrollIntoView before this assertion: those auto-scroll
    // in Playwright and previously hid the real phone failure.
    await until(async()=>edit.evaluate(element=>{
      const rect=element.getBoundingClientRect();
      return rect.top>=0&&rect.top<window.innerHeight/2&&document.activeElement===element;
    }));
    // Reopening the same appointment must work even with its draft still open.
    await list.getByRole('button', {name:'Edytuj',exact:true}).click();
    await until(async()=>edit.evaluate(element=>element.getBoundingClientRect().top>=0&&element.getBoundingClientRect().top<window.innerHeight/2&&document.activeElement===element));

    await edit.getByLabel('Tytuł', { exact: true }).fill('Notariusz'); await edit.getByLabel('Rodzaj', { exact: true }).selectOption('notary');
    await edit.getByLabel('Początek', { exact: true }).fill('2026-12-17T17:30'); await edit.getByLabel('Koniec', { exact: true }).fill('2026-12-17T18:30'); await edit.getByRole('button', { name: 'Zapisz wydarzenie', exact: true }).click();
    await list.getByRole('heading', { name: 'Notariusz', exact: true }).waitFor(); assert.equal(events.size, 1); assert.equal(events.get(created.id).version, 2); assert.equal(new Date(events.get(created.id).startsAt).toISOString(), '2026-12-17T16:30:00.000Z');
    configured = true; connected = true; await page.getByRole('button', { name: 'Odśwież kalendarz', exact: true }).click(); await page.getByRole('button', { name: 'Synchronizuj teraz', exact: true }).waitFor();
    await list.getByText('Zapisane w Managerze · oczekuje na synchronizację Google.', { exact: true }).waitFor();
    syncError = true; await page.getByRole('button', { name: 'Synchronizuj teraz', exact: true }).click(); await page.getByRole('alert').filter({ hasText: 'Google chwilowo niedostępne — test.' }).waitFor(); assert.equal(events.size, 1);
    syncError = false; await page.getByRole('button', { name: 'Synchronizuj teraz', exact: true }).click(); await list.getByText('Zsynchronizowano z Google.', { exact: true }).waitFor();
    for (const width of [390, 1440]) { await page.setViewportSize({ width, height: 960 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px overflow`); await page.screenshot({ path: path.join(proof, `calendar-${width}.png`), fullPage: true }); }
    await list.getByRole('button', { name: 'Odwołaj', exact: true }).click(); await list.getByRole('button', { name: 'Potwierdź odwołanie', exact: true }).click(); await list.getByText('Brak zapisanych wydarzeń w tym terminie.', { exact: true }).waitFor();
    assert.equal(events.get(created.id).status, 'cancelled'); assert.equal(events.get(created.id).version, 3);
    await page.getByLabel('Pokaż odwołane', { exact: true }).check(); await list.getByRole('heading', { name: 'Notariusz', exact: true }).waitFor();
    assert.deepEqual(errors, []);assert.deepEqual(providerRequests,[],'browser verification never calls the live Google provider'); assert.deepEqual(writes.map(write => write.method), ['POST', 'POST', 'PATCH', 'DELETE']);assert.equal(writes[0].body.id,writes[1].body.id,'retry retains creation identity');
    fs.writeFileSync(path.join(proof, 'calendar-browser-proof.json'), JSON.stringify({ passed: true, widths: [390, 1440], scenarios: ['four-control mobile navigation and Calendar tile', 'Warsaw December appointment', 'retry after lost create response keeps one event', 'one event rescheduled without duplicate', 'cancel tombstone', 'Google unconfigured/pending/error/synced', 'zero live Google requests'], writes: writes.map(write => write.method), pageErrors: errors }, null, 2));
  } finally { if (browser) await browser.close(); if (app) app.kill(); await new Promise(resolve => auth.server.close(resolve)); }
});
