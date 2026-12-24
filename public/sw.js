self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("push", (event) => {
  let payload = { title: "Flip Manager", body: "Nowa okazja inwestycyjna.", data: { url: "/alerts" } };
  try { if (event.data) payload = { ...payload, ...event.data.json() }; } catch { if (event.data) payload.body = event.data.text(); }
  event.waitUntil(self.registration.showNotification(payload.title, { body: payload.body, icon: payload.icon || "/icons/flip-manager-192.png", badge: payload.badge || "/icons/notification-badge.png", data: payload.data, tag: payload.tag || (payload.data?.eventType && payload.data?.listingId ? `${payload.data.eventType}:${payload.data.listingId}` : undefined) }));
});
function notificationTarget(data) {
  const origin=self.location.origin;
  const listing=typeof data?.listingId==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(data.listingId)?data.listingId:null;
  const legacy=["facebook_opportunity","canonical_match","high_flip_score","private_seller","price_drop"];
  if(listing&&legacy.includes(data.eventType))return new URL(`/deals/${encodeURIComponent(listing)}`,origin).href;
  try {const target=new URL(data?.url||"/alerts",origin);return target.origin===origin?target.href:new URL("/alerts",origin).href;}
  catch {return new URL("/alerts",origin).href;}
}
self.addEventListener("notificationclick", (event) => {
  event.notification.close();const target=notificationTarget(event.notification.data);
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    for(const client of windows){
      try {
        if(new URL(client.url).origin!==self.location.origin||!("navigate" in client))continue;
        const navigated=await client.navigate(target);
        if(navigated){await navigated.focus();return;}
      } catch { /* An old/discarded tab must not swallow the click. */ }
    }
    return self.clients.openWindow(target);
  })());
});
