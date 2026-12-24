import assert from "node:assert/strict";
import test from "node:test";
import { probeAvailability, safeAvailabilityUrl } from "./probe.ts";
const input = { source: "otodom", url: "https://www.otodom.pl/pl/oferta/test-ID123", title: "Mieszkanie na Pabianickiej" };
const body = '<script type="application/ld+json">{"@type":"Offer","price":329000,"name":"Mieszkanie na Pabianickiej"}</script>';

test("probe reads only a trusted listing URL and confirms actual offer data", async () => {
  const result = await probeAvailability(input, async (url, options) => {
    assert.equal(String(url), input.url);
    assert.equal(options?.redirect, "manual");
    return new Response(body);
  });
  assert.deepEqual(result, { result: "available", httpStatus: 200 });
});
test("private hosts, credentials, wrong source domains and non-HTTPS are rejected", () => {
  for (const url of ["http://www.otodom.pl/test", "https://otodom.pl.evil.test/", "https://127.0.0.1/", "https://user:pass@otodom.pl/", "https://otodom.pl:444/", "https://www.olx.pl/"]) assert.equal(safeAvailabilityUrl("otodom", url), null);
});
test("redirects are revalidated and landing pages cannot become available", async () => {
  for (const location of ["http://169.254.169.254/", "https://evil.test/"]) {
    let calls = 0;
    const result = await probeAvailability(input, async () => { calls++; return new Response(null, { status: 302, headers: { location } }); });
    assert.equal(result.result, "temporary_failure");
    assert.equal(calls, 1);
  }
  let calls = 0;
  const result = await probeAvailability(input, async () => ++calls === 1 ? new Response(null, { status: 302, headers: { location: "/szukaj" } }) : new Response(body));
  assert.equal(result.result, "ambiguous_missing");
});
test("HTTP removal, rate limits, oversized HTML and network failures have separate outcomes", async () => {
  assert.equal((await probeAvailability(input, async () => new Response(null, { status: 404 }))).result, "explicit_removed");
  assert.equal((await probeAvailability(input, async () => new Response(null, { status: 429 }))).result, "temporary_failure");
  assert.equal((await probeAvailability(input, async () => new Response("x".repeat(2_000_001)))).result, "temporary_failure");
  assert.equal((await probeAvailability(input, async () => { throw new TypeError("network"); })).result, "temporary_failure");
});
