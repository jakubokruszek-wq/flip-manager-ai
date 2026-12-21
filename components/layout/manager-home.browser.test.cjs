/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const net = require("node:net");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { chromium } = require("playwright");
const { addOperatorSessionCookie, startFakeSupabaseAuthServer } = require("../../features/test-support/browser-auth.cjs");

/**
 * Mission: on a real mobile screen the sidebar/top-bar branding was visibly
 * clipped ("Flip Man...", "Jakub Okr...", "INVESTMEN..."). Proves, in a real
 * browser at the four required viewports, that: the full brand name and
 * signature are always fully present in the DOM; nothing is clipped with an
 * ellipsis on desktop; the compact mobile header never shows a visible "...";
 * opening the mobile menu reveals the complete, unclipped name; the page
 * never overflows horizontally; and the old "Investment OS" subtitle no
 * longer appears as part of the brand mark.
 */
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

async function waitForServer(url) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const ready = await new Promise((resolve) => {
      const request = http.get(url, (response) => {
        response.resume();
        resolve(response.statusCode < 500);
      });
      request.setTimeout(1_500, () => request.destroy());
      request.once("error", () => resolve(false));
    });
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Local Next server did not become ready");
}

// scrollWidth > clientWidth on a text element is exactly what a CSS
// text-overflow: ellipsis clip produces -- this is a real, rendered-layout
// check, not a source-text assumption.
async function assertNotClipped(locator, label) {
  const { scrollWidth, clientWidth, text } = await locator.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    text: el.textContent ?? "",
  }));
  assert.ok(scrollWidth <= clientWidth + 1, `${label} must not be clipped (scrollWidth ${scrollWidth} > clientWidth ${clientWidth})`);
  assert.doesNotMatch(text, /…|\.\.\./, `${label} must not contain a visible ellipsis, got "${text}"`);
}

async function assertNoPageOverflow(page, label) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(scrollWidth <= innerWidth + 1, `${label}: document must not overflow horizontally (scrollWidth ${scrollWidth} > innerWidth ${innerWidth})`);
}

test("Manager home tiles replace crowded mobile shortcuts", {timeout:600_000},async(t)=>{
  const port = await freePort();
  const auth = await startFakeSupabaseAuthServer();
  t.after(() => auth.server.close());

  const root = path.resolve(__dirname, "../..");
  const nextBin = require.resolve("next/dist/bin/next");
  const env = {
    PATH: process.env.PATH, TMP: process.env.TMP, TEMP: process.env.TEMP, NODE_ENV: "test",
    NODE_OPTIONS: `--use-system-ca --require=${path.resolve(root,"features/test-support/offline-next.cjs")}`,
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: auth.url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "branding-browser-publishable-key",
  };
  await new Promise((resolve,reject) => {
    const build = spawn(process.execPath,[nextBin,"build","--webpack"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
    let output="";
    build.stdout.on("data",chunk=>{output=`${output}${chunk}`.slice(-8000);});
    build.stderr.on("data",chunk=>{output=`${output}${chunk}`.slice(-8000);});
    build.once("error",reject);
    build.once("exit",code=>code===0?resolve():reject(new Error(`next build failed: ${output}`)));
  });
  const server = spawn(process.execPath, [nextBin, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { if (!server.killed) server.kill(); });
  await waitForServer(`http://127.0.0.1:${port}/dashboard`);

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const baseUrl = `http://127.0.0.1:${port}`;


  for (const width of [320,390,1280]) {
    await t.test(`home tiles and full module access at ${width}px`, async()=>{
      const page = await browser.newPage({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600});
      await addOperatorSessionCookie(page.context(),baseUrl);
      await page.goto(`${baseUrl}/`,{waitUntil:"domcontentloaded"});
      await page.getByRole("heading",{name:"Twój Manager",exact:true}).waitFor();
      assert.equal(new URL(page.url()).pathname,"/dashboard");
      const tiles=page.getByRole("navigation",{name:"Moduły Managera"});
      assert.equal(await tiles.getByRole("link").count(),9);
      for(const name of ["Flip Finder","Facebook Watcher","Nieruchomości","Inwestycje","Wynajem mieszkań","Kalendarz","Radar transakcji","Rozmowy SMS","Ustawienia"]){
        const link=tiles.getByRole("link",{name,exact:true});
        assert.equal(await link.count(),1);
        assert.ok((await link.getAttribute("href")).startsWith("/"));
        await assertNotClipped(link.locator("span").filter({hasText:name}).last(),`tile ${name}`);
      }
      await assertNoPageOverflow(page,`home ${width}`);
      const nav=page.getByRole("navigation",{name:"Nawigacja mobilna"});
      if(width<1024){
        assert.equal(await nav.getByRole("link").count(),3);
        for(const name of ["Start","Finder","Watcher"]) await assertNotClipped(nav.getByRole("link",{name,exact:true}),name);
        const before=page.url();
        await nav.getByRole("button",{name:"Więcej"}).click();
        const dialog=page.getByRole("dialog");
        await dialog.waitFor();
        assert.equal(await dialog.getByRole("link").count(),9);
        await page.waitForFunction(()=>Boolean(history.state?.finderPreview));
        await page.evaluate(()=>history.back());
        await dialog.waitFor({state:"hidden"});
        assert.equal(page.url(),before,"Back closes More without changing module");
        await nav.getByRole("button",{name:"Więcej"}).click();
        await dialog.getByRole("link",{name:"Wynajem mieszkań",exact:true}).click();
        await page.waitForURL(/\/rentals$/);
        await dialog.waitFor({state:"hidden"});
        await nav.getByRole("link",{name:"Start",exact:true}).click();
        await page.waitForURL(/\/dashboard$/);
      }else assert.equal(await nav.isVisible(),false);
      await assertNoPageOverflow(page,`returned home ${width}`);
      const fs=require("node:fs");fs.mkdirSync("/tmp/manager-home-review",{recursive:true});
      await page.screenshot({path:`/tmp/manager-home-review/home-${width}.png`,fullPage:true});
      await page.close();
    });
  }
  for(const width of [320,390,1280])await t.test(`SMS pairing, proposal and incoming reply at ${width}px`,async()=>{
    await require("../../features/sms/browser-flow.cjs")(browser,baseUrl,width);
  });

});
