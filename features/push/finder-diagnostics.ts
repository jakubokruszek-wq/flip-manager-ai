import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { pushConfigurationHealth, pushFailure } from "./device-health";
import { sendDevicePush } from "./server";

/** Called only after the existing server-job authorization. Never enumerates or broadcasts. */
export async function diagnoseFinderPush(request: Request) {
  const health=pushConfigurationHealth();
  if(request.method==="GET" || !health.ready) return Response.json(health,{headers:{"Cache-Control":"no-store"}});
  let value: Record<string,unknown>;
  try { const text=await request.text(); if(text.length>4096)throw Error();value=JSON.parse(text); }catch{return Response.json({error:"Invalid diagnostic request"},{status:400});}
  const uuid=/^[a-f0-9-]{36}$/i;
  if(typeof value.ownerId!=="string"||typeof value.subscriptionId!=="string"||!uuid.test(value.ownerId)||!uuid.test(value.subscriptionId))return Response.json({error:"Invalid diagnostic request"},{status:400});
  const db=createAdminClient();
  const sub=await db.from("finder_push_subscriptions").select("endpoint,p256dh,auth").eq("id",value.subscriptionId).eq("user_id",value.ownerId).eq("enabled",true).maybeSingle();
  const owner=await db.auth.admin.getUserById(value.ownerId);
  if(sub.error||!sub.data||owner.error||owner.data.user?.app_metadata?.role!=="operator")return Response.json({error:"Owned active subscription not found"},{status:404});
  try{
    await sendDevicePush({endpoint:sub.data.endpoint,keys:{p256dh:sub.data.p256dh,auth:sub.data.auth}},{title:"Finder TOP — test połączenia",body:"Sprawdzenie wysyłki push na Twoje urządzenie.",tag:"finder-top-test",icon:"/icons/flip-manager-192.png",badge:"/icons/notification-badge.png",data:{url:"/flip-finder",eventType:"finder_top_test"}});
    return Response.json({ready:true,accepted:true},{headers:{"Cache-Control":"no-store"}});
  }catch(error){const failure=pushFailure(error);return Response.json({ready:true,accepted:false,code:failure.code,status:failure.status},{headers:{"Cache-Control":"no-store"}});}
}
