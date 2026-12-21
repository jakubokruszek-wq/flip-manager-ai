import "server-only";
import { createAdminClient } from '@/lib/supabase/admin';
import { sendDevicePush } from '@/features/push/server';
import type { PushPayload } from '@/features/push/types';
export function smsReplyPayload(thread:string,message:string):PushPayload {
 return {title:'Nowa odpowiedź SMS',body:'Sprzedający odpowiedział. Otwórz rozmowę w Managerze.',tag:`sms-reply:${message}`,icon:'/icons/flip-manager-192.png',badge:'/icons/notification-badge.png',data:{url:`/sms?thread=${encodeURIComponent(thread)}`,eventType:'sms_reply'}};
}
export async function deliverSmsReplyPush(deps={database:createAdminClient,send:sendDevicePush}) {
 if(process.env.VERCEL_ENV&&process.env.VERCEL_ENV!=='production')return {sent:0};
 const db=deps.database();const claim=await db.rpc('manager_sms_claim_push');
 if(claim.error)throw new Error('SMS_PUSH_CLAIM_FAILED');
 const row=claim.data?.[0];if(!row)return {sent:0};
 let success=false,expired=false;
 const owner=await db.auth.admin.getUserById(row.owner_id);
 if(!owner.error&&owner.data.user?.app_metadata?.role==='operator') {
  try {await deps.send({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth}},smsReplyPayload(row.thread_id,row.message_id));success=true;}
  catch(error){const status=typeof error==='object'&&error!==null&&'statusCode' in error?Number(error.statusCode):0;expired=status===404||status===410;}
 }
 const finished=await db.rpc('manager_sms_finish_push',{p_event:row.event_id,p_token:row.token,p_success:success,p_expired:expired});
 return {sent:success&&!finished.error&&finished.data===true?1:0};
}
