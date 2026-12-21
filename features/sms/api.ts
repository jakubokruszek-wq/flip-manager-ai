import "server-only";
import { randomUUID } from "node:crypto";
import { OperatorAuthorizationError, type OperatorIdentity } from "@/features/auth/operator";
import { createAdminClient } from "@/lib/supabase/admin";
import { gateway, GatewayError, deliveryStatus, failureCode, verifyWebhook, type GatewayCredentials, type GatewayDevice, type GatewayState } from "./gateway";
import { normalizePhone, stageLabel, type SmsConnection } from "./model";
import { replyGoals, suggestReply, type ReplyGoal } from "./reply-assistant";
import { parseSmsSubscription } from "./push-subscription";

type Db = ReturnType<typeof createAdminClient>;
const uuid = (value: unknown) => typeof value === "string" && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value);
const fields = "id,device_id,device_name,sim_number,enabled,last_webhook_at,last_webhook_attempt_at,last_webhook_error,signing_key_updated_at";
const messageFields = "id,thread_id,direction,body,status,created_at,failure_code,status_checked_at,read_at";
class SmsError extends Error { readonly status: number; constructor(message: string, status = 400) { super(message); this.status=status; } }
function checked<T>(result: { data: T; error: unknown }): T { if (result.error) throw new SmsError("Nie udało się zapisać danych SMS. Odśwież i spróbuj ponownie.", 503); return result.data; }
async function credentials(db: Db, owner: string, connection: string): Promise<GatewayCredentials> {
  const data = checked(await db.rpc("manager_sms_credentials", {p_owner:owner,p_connection:connection}));
  if (!data) throw new SmsError("Połącz telefon w ustawieniach SMS.");
  return data as GatewayCredentials;
}
async function connection(db: Db, owner: string) {
  return checked(await db.from("manager_sms_connections").select(fields).eq("owner_id", owner).maybeSingle());
}
async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.includes("application/json")) throw new SmsError("Wymagany JSON.", 415);
  return JSON.parse(await readBody(request)) as Record<string, unknown>;
}
async function readBody(request: Request): Promise<string> {
  const reader = request.body?.getReader(); if (!reader) throw new SmsError("Brak danych.");
  const chunks: Uint8Array[]=[]; let size=0;
  try { for (;;) { const {done,value}=await reader.read(); if(done)break; size+=value.length; if(size>24_000) { await reader.cancel(); throw new SmsError("Za dużo danych.",413); } chunks.push(value); } }
  finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString("utf8");
}
function reply(body: unknown, status=200) { return Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}}); }
function errorReply(error: unknown) {
  if(error instanceof OperatorAuthorizationError)return reply({error:"Zaloguj się do Managera."},error.status);
  if(error instanceof SmsError)return reply({error:error.message},error.status);
  if(error instanceof GatewayError)return reply({error:error.status===401 ? "Telefon odrzucił login lub hasło. Sprawdź dane Cloud w SMSGate." : "Telefon lub usługa SMSGate nie odpowiada. Sprawdź połączenie."},502);
  return reply({error:"Nie udało się wykonać operacji. Odśwież status przed ponowną wysyłką."},503);
}

async function submitPrepared(db:Db,owner:string,conn:SmsConnection,creds:GatewayCredentials,commandId:string) {
  const claim=checked(await db.from("manager_sms_messages").update({status:"submitting"}).eq("owner_id",owner).eq("id",commandId).eq("connection_id",conn.id).eq("status","prepared").select("id,body,thread_id,created_at").maybeSingle());
  if(!claim)return {ok:true,alreadySubmitted:true};
  if(Date.parse(claim.created_at)<Date.now()-300_000) {
    checked(await db.from("manager_sms_messages").update({status:"failed",failure_code:"EXPIRED",status_checked_at:new Date().toISOString()}).eq("owner_id",owner).eq("id",claim.id).eq("status","submitting"));
    return {ok:true,expired:true};
  }
  const thread=checked(await db.from("manager_sms_threads").select("phone").eq("owner_id",owner).eq("id",claim.thread_id).is("deleted_at",null).single());
  if(!thread?.phone)throw new SmsError("Nie znaleziono rozmowy.",404);
  try {
    const state=await gateway<GatewayState>(creds,"/messages","POST",{id:claim.id,phoneNumbers:[thread.phone],textMessage:{text:claim.body},deviceId:conn.device_id,simNumber:conn.sim_number,withDeliveryReport:true,ttl:300});
    if(state.id!==claim.id) throw new Error("SMS_ID_MISMATCH");
    checked(await db.from("manager_sms_messages").update({status:deliveryStatus(state),failure_code:failureCode(state),status_checked_at:new Date().toISOString()}).eq("owner_id",owner).eq("id",claim.id).eq("status","submitting"));
  } catch(error) {
    const rejected=error instanceof GatewayError && [400,401,403,422].includes(error.status);
    checked(await db.from("manager_sms_messages").update({status:rejected ? "failed" : "unknown",failure_code:rejected?"GATEWAY_REJECTED":null,status_checked_at:new Date().toISOString()}).eq("owner_id",owner).eq("id",claim.id).eq("status","submitting"));
    return {ok:true,uncertain:!rejected};
  }
  return {ok:true};
}

export async function smsApi(request: Request, authorize: () => Promise<OperatorIdentity>): Promise<Response> {
  try {
    const owner=(await authorize()).id;
    if(request.method!=="GET") {
      const origin=request.headers.get("origin");
      if(origin && origin!==new URL(request.url).origin) throw new SmsError("Nieprawidłowe źródło żądania.",403);
    }
    const db=createAdminClient();
    if(request.method==="GET") {
      const listingId=new URL(request.url).searchParams.get("listing");
      if(listingId && !uuid(listingId))throw new SmsError("Nieprawidłowa oferta.");
      const [conn,threads,messages,listing,sent]=await Promise.all([
        connection(db,owner),
        db.from("manager_sms_threads").select("id,listing_id,title,phone,created_at,is_inbox,stage").eq("owner_id",owner).is("deleted_at",null).order("created_at",{ascending:false}).limit(100),
        db.from("manager_sms_messages").select(messageFields).eq("owner_id",owner).is("hidden_at",null).order("created_at",{ascending:false}).limit(300),
        listingId ? db.from("listings").select("id,title,address,description,original_url").eq("id",listingId).maybeSingle() : Promise.resolve({data:null,error:null}),
        db.from("manager_sms_messages").select("id").eq("owner_id",owner).eq("direction","out").in("status",["sent","delivered"]).limit(1),
      ]);
      return reply({connection:conn?{...conn,sending_verified:(checked(sent)??[]).length>0}:null,threads:checked(threads),messages:(checked(messages)??[]).reverse(),listing:checked(listing)});
    }
    const body=await readJson(request);
    if(body.action==="setStage") {
      if(!uuid(body.threadId)||typeof body.stage!=="string"||!Object.hasOwn(stageLabel,body.stage))throw new SmsError("Wybierz prawidłowy status rozmowy.");
      const changed=checked(await db.from("manager_sms_threads").update({stage:body.stage}).eq("owner_id",owner).eq("id",body.threadId).eq("is_inbox",false).is("deleted_at",null).select("id").maybeSingle());
      if(!changed)throw new SmsError("Nie znaleziono rozmowy.",404);
      return reply({ok:true});
    }
    if(body.action==="markRead") {
      if(!uuid(body.threadId)||!Array.isArray(body.messageIds)||body.messageIds.length>300||!body.messageIds.every(uuid))throw new SmsError("Nieprawidłowe wiadomości.");
      checked(await db.rpc("manager_sms_mark_read",{p_owner:owner,p_thread:body.threadId,p_messages:body.messageIds}));
      return reply({ok:true});
    }
    if(body.action==="suggestReply") {
      if(!uuid(body.threadId)||!replyGoals.includes(body.goal as ReplyGoal))throw new SmsError("Wybierz cel odpowiedzi.");
      const notes=body.notes===undefined?"":body.notes;
      if(typeof notes!=="string"||notes.length>600)throw new SmsError("Wskazówki mogą mieć maksymalnie 600 znaków.");
      const price=body.price==null?undefined:Number(body.price);
      if((body.goal==="price"&&price===undefined)||(price!==undefined&&(!Number.isFinite(price)||price<1||price>100_000_000)))throw new SmsError("Wpisz cenę swojej propozycji.");
      const target=checked(await db.from("manager_sms_threads").select("id,title").eq("owner_id",owner).eq("id",body.threadId).eq("is_inbox",false).is("deleted_at",null).maybeSingle());
      if(!target)throw new SmsError("Wybierz rozmowę o konkretnym mieszkaniu.",404);
      const history=checked(await db.from("manager_sms_messages").select("direction,body").eq("owner_id",owner).eq("thread_id",body.threadId).is("hidden_at",null).order("created_at",{ascending:false}).limit(40))??[];
      return reply(await suggestReply({title:target.title,goal:body.goal as ReplyGoal,price,notes:notes.trim(),messages:history.reverse()}));
    }
    if(body.action==="pushStatus"||body.action==="disablePush"||body.action==="savePush") {
      if(body.action==="savePush") {
        let sub;try{sub=parseSmsSubscription(body.subscription);}catch{throw new SmsError("Nieprawidłowa subskrypcja powiadomień.");}
        const saved=await db.rpc("manager_sms_save_push",{p_owner:owner,p_endpoint:sub.endpoint,p_p256dh:sub.keys.p256dh,p_auth:sub.keys.auth});
        if(saved.error?.message.includes("SMS_PUSH_OWNER_MISMATCH"))throw new SmsError("To urządzenie jest przypisane do innego konta.",403);
        checked(saved);return reply({ok:true});
      }
      if(typeof body.endpoint!=="string"||body.endpoint.length>4096)throw new SmsError("Brak subskrypcji urządzenia.");
      if(body.action==="disablePush") {checked(await db.from("manager_sms_push_subscriptions").update({enabled:false}).eq("owner_id",owner).eq("endpoint",body.endpoint));return reply({ok:true});}
      const sub=checked(await db.from("manager_sms_push_subscriptions").select("enabled").eq("owner_id",owner).eq("endpoint",body.endpoint).maybeSingle());
      return reply({enabled:sub?.enabled===true});
    }
    if(body.action==="devices" || body.action==="connect") {
      const login=typeof body.login==="string" ? body.login.trim() : "";
      const password=typeof body.password==="string" ? body.password : "";
      const signingKey=typeof body.signingKey==="string" ? body.signingKey.trim() : "";
      if(!login || login.includes(":") || login.length>200 || password.length<1 || password.length>500)throw new SmsError("Wpisz login i hasło Cloud z aplikacji SMSGate.");
      const creds={login,password,signingKey};
      const devices=(await gateway<GatewayDevice[]>(creds,"/devices")).filter(x=>!x.deletedAt);
      if(body.action==="devices") return reply({devices:devices.map(({id,name,lastSeen})=>({id,name,lastSeen}))});
      if(await connection(db,owner)) throw new SmsError("Najpierw rozłącz obecny telefon.");
      const device=devices.find(x=>x.id===body.deviceId);
      if(!device || ![1,2,3].includes(Number(body.simNumber)) || signingKey.length<8 || signingKey.length>500)throw new SmsError("Wybierz telefon, kartę SIM i wpisz klucz podpisu Webhooks z SMSGate.");
      const id=randomUUID();
      checked(await db.rpc("manager_sms_connect",{p_owner:owner,p_id:id,p_credentials:creds,p_device:device.id,p_name:device.name.slice(0,100),p_sim:Number(body.simNumber)}));
      const origin=process.env.VERCEL_ENV==="production" ? "https://flip-manager-ai.vercel.app" : new URL(request.url).origin;
      const url=`${origin}/api/sms/webhook?connection=${id}`;
      try {
        for(const [suffix,event] of [["r","sms:received"],["s","sms:sent"],["d","sms:delivered"],["f","sms:failed"]]) {
          await gateway(creds,"/webhooks","POST",{id:`${id.slice(0,34)}${suffix}`,deviceId:device.id,event,url});
        }
        checked(await db.from("manager_sms_connections").update({enabled:true}).eq("id",id).eq("owner_id",owner));
      } catch(error) {
        for(const suffix of ["r","s","d","f"]) await gateway(creds,`/webhooks/${id.slice(0,34)}${suffix}`,"DELETE").catch(()=>undefined);
        checked(await db.rpc("manager_sms_disconnect",{p_owner:owner})); throw error;
      }
      return reply({ok:true});
    }
    if(body.action==="updateSigningKey") {
      const conn=await connection(db,owner);if(!conn?.enabled)throw new SmsError("Najpierw połącz telefon.");
      const key=typeof body.signingKey==="string"?body.signingKey.trim():"";
      if(key.length<8 || key.length>500)throw new SmsError("Wklej Signing key z SMSGate → Settings → Webhooks.");
      checked(await db.rpc("manager_sms_update_signing_key",{p_owner:owner,p_connection:conn.id,p_signing_key:key}));
      return reply({ok:true});
    }
    if(body.action==="disconnect") {
      const conn=await connection(db,owner);
      if(conn) {
        const creds=await credentials(db,owner,conn.id);
        checked(await db.from("manager_sms_connections").update({enabled:false}).eq("owner_id",owner));
        for(const suffix of ["r","s","d","f"])await gateway(creds,`/webhooks/${conn.id.slice(0,34)}${suffix}`,"DELETE").catch(()=>undefined);
        checked(await db.rpc("manager_sms_disconnect",{p_owner:owner}));
      }
      return reply({ok:true});
    }
    if(body.action==="start") {
      if(body.confirmed!==true)throw new SmsError("Potwierdź numer sprzedającego.");
      if(!body.listingId && (typeof body.title!=="string"||!body.title.trim()))throw new SmsError("Wpisz mieszkanie lub temat, np. Miarki albo Bracka.");
      let phone: string; try { phone=normalizePhone(String(body.phone??"")); } catch { throw new SmsError("Podaj prawidłowy numer telefonu z prefiksem kraju."); }
      if(body.listingId && !uuid(body.listingId))throw new SmsError("Nieprawidłowa oferta.");
      const listing=body.listingId ? checked(await db.from("listings").select("id,title,address").eq("id",body.listingId).maybeSingle()) : null;
      if(body.listingId && !listing)throw new SmsError("Nie znaleziono oferty.",404);
      const title=String((typeof body.title==="string"&&body.title.trim()) || listing?.title || listing?.address || "Rozmowa SMS").trim().slice(0,200);
      const threadId=checked(await db.rpc("manager_sms_start_thread",{p_owner:owner,p_phone:phone,p_title:title,p_listing:listing?.id??null}));
      if(!threadId)throw new SmsError("Nie udało się utworzyć rozmowy.",503);
      return reply({threadId});
    }
    if(body.action==="assignReply") {
      if(!uuid(body.messageId)||!uuid(body.threadId))throw new SmsError("Nieprawidłowa odpowiedź.");
      const assigned=checked(await db.rpc("manager_sms_assign_reply",{p_owner:owner,p_message:body.messageId,p_target:body.threadId}));
      if(!assigned)throw new SmsError("Wybierz rozmowę z tym samym numerem.",409);
      return reply({ok:true});
    }
    if(body.action==="deleteThread") {
      if(!uuid(body.threadId))throw new SmsError("Nieprawidłowa rozmowa.");
      const result=await db.rpc("manager_sms_delete_thread",{p_owner:owner,p_thread:body.threadId});
      if(result.error) {
        if(result.error.message.includes("SMS_THREAD_PENDING"))throw new SmsError("W tej rozmowie SMS nadal oczekuje na wysyłkę lub potwierdzenie. Najpierw wybierz Sprawdź statusy.",409);
        checked(result);
      }
      if(!result.data)throw new SmsError("Rozmowa została już usunięta albo nie istnieje.",404);
      return reply({ok:true});
    }
    if(body.action==="deleteMessage" || body.action==="clearFailed") {
      if(!uuid(body.threadId) || (body.action==="deleteMessage"&&!uuid(body.messageId)))throw new SmsError("Nieprawidłowa wiadomość.");
      // Retain a content-free command/event tombstone so delayed retries cannot resend or restore it.
      let query=db.from("manager_sms_messages").update({body:"[Usunięto]",hidden_at:new Date().toISOString()}).eq("owner_id",owner).eq("thread_id",body.threadId).is("hidden_at",null);
      if(body.action==="deleteMessage")query=query.eq("id",body.messageId).in("status",["failed","sent","delivered","received"]);
      else query=query.eq("status","failed");
      const removed=checked(await query.select("id"))??[];
      if(body.action==="deleteMessage"&&!removed.length)throw new SmsError("Ta wiadomość oczekuje na potwierdzenie statusu albo została już usunięta. Odśwież rozmowę.",409);
      return reply({ok:true,removed:removed.length});
    }
    if(body.action==="send") {
      if(!uuid(body.threadId)||!uuid(body.commandId)||typeof body.text!=="string"||body.text.trim().length<1||body.text.length>1000)throw new SmsError("Sprawdź rozmowę i treść wiadomości (maksymalnie 1000 znaków).");
      const conn=await connection(db,owner);
      if(!conn?.enabled)throw new SmsError("Najpierw połącz telefon.");
      const creds=await credentials(db,owner,conn.id);
      const prepared=await db.rpc("manager_sms_prepare",{p_owner:owner,p_thread:body.threadId,p_id:body.commandId,p_body:body.text.trim()});
      if(prepared.error) {
        const code=prepared.error.message;
        throw new SmsError(code.includes("SMS_DAILY_LIMIT") ? "Osiągnięto limit 20 wiadomości dziennie." : code.includes("SMS_COOLDOWN") ? "Odczekaj 30 sekund przed kolejną wiadomością." : "Najpierw odśwież status poprzedniej wiadomości.",409);
      }
      return reply(await submitPrepared(db,owner,conn,creds,String(body.commandId)));
    }
    if(body.action==="reconcile" || body.action==="refresh") {
      const conn=await connection(db,owner);
      if(!conn?.enabled)return reply({ok:true,checked:0,unavailable:0});
      const creds=await credentials(db,owner,conn.id);
      const statuses=body.action==="reconcile" ? ["prepared","submitting","unknown","queued","sent","failed"] : ["submitting","unknown","queued","sent","failed"];
      const pending=checked(await db.from("manager_sms_messages").select("id,status").eq("owner_id",owner).eq("connection_id",conn.id).eq("direction","out").is("hidden_at",null).in("status",statuses).or("status.neq.failed,failure_code.is.null").order("status_checked_at",{ascending:true,nullsFirst:true}).limit(3));
      let verified=0,unavailable=0;
      for(const row of pending??[]) {
        if(row.status==="prepared") { if(body.action==="reconcile")await submitPrepared(db,owner,conn,creds,row.id); continue; }
        try {
          const state=await gateway<GatewayState>(creds,`/messages/${row.id}`);
          if(state.id!==row.id){unavailable++;continue;}
          const status=deliveryStatus(state);
          if(row.status==="sent" && status==="queued")continue;
          checked(await db.from("manager_sms_messages").update({status,failure_code:failureCode(state),status_checked_at:new Date().toISOString()}).eq("id",row.id).eq("connection_id",conn.id).eq("owner_id",owner).eq("status",row.status));
          verified++;
        } catch { unavailable++; /* Never resend an uncertain command, including after a provider 404. */ }
      }
      return reply({ok:true,checked:verified,unavailable});
    }
    throw new SmsError("Nieznana operacja.");
  } catch(error) { return errorReply(error); }
}

export async function smsWebhook(request: Request): Promise<Response> {
  try {
    const id=new URL(request.url).searchParams.get("connection");
    if(!uuid(id))return reply({ok:false},401);
    const raw=await readBody(request);
    const db=createAdminClient();
    const conn=checked(await db.from("manager_sms_connections").select("id,owner_id,device_id,sim_number,enabled").eq("id",id).maybeSingle());
    if(!conn?.enabled)return reply({ok:true});
    const creds=await credentials(db,conn.owner_id,conn.id);
    if(!verifyWebhook(raw,request.headers.get("x-timestamp"),request.headers.get("x-signature"),creds.signingKey)) {
      // Record only a coarse failure; never persist the rejected body, signature or key.
      await db.from("manager_sms_connections").update({last_webhook_attempt_at:new Date().toISOString(),last_webhook_error:"SIGNATURE_OR_TIME_INVALID"}).eq("id",conn.id).eq("owner_id",conn.owner_id).or(`last_webhook_attempt_at.is.null,last_webhook_attempt_at.lt.${new Date(Date.now()-30_000).toISOString()}`);
      return reply({ok:false,code:"SMS_WEBHOOK_SIGNATURE_REJECTED"},401);
    }
    const operator=await db.auth.admin.getUserById(conn.owner_id);
    if(operator.error || operator.data.user?.app_metadata?.role!=="operator")return reply({ok:false},403);
    const event=JSON.parse(raw);
    if(event.deviceId!==conn.device_id || typeof event.webhookId!=="string" || !["r","s","d","f"].some(s=>event.webhookId===`${conn.id.slice(0,34)}${s}`))return reply({ok:false},403);
    const payload=event.payload;
    if(!payload || typeof event.id!=="string" || event.id.length>200)return reply({ok:false},400);
    checked(await db.from("manager_sms_connections").update({last_webhook_at:new Date().toISOString(),last_webhook_attempt_at:new Date().toISOString(),last_webhook_error:null}).eq("owner_id",conn.owner_id).eq("id",conn.id));
    if(event.event==="sms:received") {
      if(typeof payload.messageId!=="string" || payload.messageId.length>128 || payload.simNumber!==conn.sim_number || typeof payload.message!=="string" || !payload.message.trim() || payload.message.length>1000)return reply({ok:true});
      let phone:string; try {phone=normalizePhone(payload.sender);}catch{return reply({ok:true});}
      const received=Date.parse(payload.receivedAt);if(!Number.isFinite(received)||received>Date.now()+300_000)return reply({ok:true});
      // Unknown senders are ignored inside the atomic RPC; their body is never persisted or logged.
      checked(await db.rpc("manager_sms_receive",{p_owner:conn.owner_id,p_connection:conn.id,p_event:`received:${payload.messageId}`,p_phone:phone,p_body:payload.message,p_received:new Date(received).toISOString()}));
    } else {
      const status:Record<string,string>={"sms:sent":"sent","sms:delivered":"delivered","sms:failed":"failed"};
      if(status[event.event] && uuid(payload.messageId)) {
        const allowed=event.event==="sms:delivered" ? ["submitting","unknown","queued","sent"] : ["submitting","unknown","queued"];
        checked(await db.from("manager_sms_messages").update({status:status[event.event],status_checked_at:new Date().toISOString(),failure_code:event.event==="sms:failed"?failureCode({id:payload.messageId,state:"Failed",recipients:[{state:"Failed",error:typeof payload.reason==="string"?payload.reason:""}]}):null}).eq("owner_id",conn.owner_id).eq("connection_id",conn.id).eq("id",payload.messageId).eq("direction","out").in("status",allowed));
      }
    }
    const response=reply({ok:true});response.headers.set("X-SMS-Verified","1");return response;
  } catch {return reply({ok:false},503);}
}
