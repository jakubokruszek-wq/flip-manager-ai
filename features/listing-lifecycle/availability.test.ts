import assert from "node:assert/strict";
import test from "node:test";
import { classifyAvailabilityResponse, transitionListingLifecycle } from "./availability.ts";

const active = { status: "active" as const, missCount: 0, removedAt: null };

test("exact 404 and platform removed marker remove listing", () => {
  assert.equal(classifyAvailabilityResponse({ source: "olx", status: 404 }), "explicit_removed");
  assert.equal(classifyAvailabilityResponse({ source: "facebook", status: 200, body: "This content isn't available" }), "ambiguous_missing");
  assert.equal(transitionListingLifecycle(active, "explicit_removed", "2026-08-23T00:00:00Z").status, "removed");
});

test("403, 429 and timeout-class failures never increase missing counter", () => {
  for (const status of [401, 403, 429, 500]) assert.equal(classifyAvailabilityResponse({ source: "olx", status }), "temporary_failure");
  assert.deepEqual(transitionListingLifecycle(active, "temporary_failure", "2026-08-23T00:00:00Z"), { ...active, result: "temporary_failure", statusChanged: false });
});

test("ambiguous misses never remove an offer without positive removal evidence", () => {
  const one = transitionListingLifecycle(active, "ambiguous_missing", "2026-08-23T00:00:00Z");
  assert.equal(one.status, "active"); assert.equal(one.missCount, 1);
  const two = transitionListingLifecycle(one, "ambiguous_missing", "2026-08-24T00:00:00Z");
  assert.equal(two.status, "active");
  const three = transitionListingLifecycle(two, "ambiguous_missing", "2026-08-25T00:00:00Z");
  assert.equal(three.status, "active"); assert.equal(three.missCount, 3);
});

test("available listing reactivates without losing history", () => {
  const result = transitionListingLifecycle({ status: "removed", missCount: 3, removedAt: "2026-08-20T00:00:00Z" }, "available", "2026-08-23T00:00:00Z");
  assert.deepEqual(result, { status: "active", missCount: 0, removedAt: null, result: "available", statusChanged: true });
});

test("HTTP 200 alone, login pages and unrelated titles cannot confirm availability", () => {
  const offer = '<script type="application/ld+json">{"@type":"Offer","price":329000,"name":"Mieszkanie Łódź Pabianicka"}</script>';
  assert.equal(classifyAvailabilityResponse({ source: "otodom", status: 200, body: "", expectedTitle: "Mieszkanie Łódź Pabianicka" }), "ambiguous_missing");
  assert.equal(classifyAvailabilityResponse({ source: "otodom", status: 200, body: offer, expectedTitle: "Mieszkanie Łódź Pabianicka" }), "available");
  assert.equal(classifyAvailabilityResponse({ source: "otodom", status: 200, body: offer, expectedTitle: "Inna nieruchomość" }), "ambiguous_missing");
  assert.equal(classifyAvailabilityResponse({ source: "otodom", status: 200, body: '<title>Log in</title>'+offer, expectedTitle: "Mieszkanie Łódź Pabianicka" }), "temporary_failure");
  assert.equal(classifyAvailabilityResponse({ source: "facebook", status: 404 }), "ambiguous_missing");
});

test("removal text inside scripts is not evidence that the actual offer was removed", () => {
  const body = '<h1>Mieszkanie Łódź Pabianicka</h1><script>{"@type":"Offer","price":329000,"placeholder":"Ogłoszenie zostało usunięte"}</script>';
  assert.equal(classifyAvailabilityResponse({ source: "otodom", status: 200, body, expectedTitle: "Mieszkanie Łódź Pabianicka" }), "available");
  assert.equal(classifyAvailabilityResponse({ source: "olx", status: 200, body: "<h1>To ogłoszenie nie jest już dostępne</h1>" }), "explicit_removed");
});

test("UML browser verification is a blocked read, never successful availability", () => {
  assert.equal(classifyAvailabilityResponse({ source: "official_uml", status: 200, expectedTitle: "ul. Senatorska 1 lokal mieszkalny nr 5", body: "Please enable JavaScript to view the page content. Your support ID is: 123. This question is for testing whether you are a human visitor" }), "temporary_failure");
});
test("UML verifies the exact catalog row and a current tender without requiring JSON-LD", () => {
  const title="ul. Senatorska 1 lokal mieszkalny nr 5";
  const html=`<article id="register-element-42"><h3 class="accordion-item-heading">${title}</h3><table class="accordion--registers--table"><tr><td>Cena wywoławcza (PLN)</td><td>240 000,00</td></tr><tr><td>Powierzchnia wyrażona w m2</td><td>60,00</td></tr><tr><td>Data przetargu</td><td>30.12.2099</td></tr></table></article>`;
  assert.equal(classifyAvailabilityResponse({ source: "official_uml", status: 200, expectedTitle: title, body: html }), "available");
  assert.equal(classifyAvailabilityResponse({ source: "official_uml", status: 200, expectedTitle: "ul. Inna 1 lokal mieszkalny nr 5", body: html }), "ambiguous_missing");
  assert.equal(classifyAvailabilityResponse({ source: "official_uml", status: 200, expectedTitle: title, body: html.replace('30.12.2099','01.01.2000') }), "ambiguous_missing");
});
