import { smsWebhook } from "@/features/sms/api";
import { deliverSmsReplyPush } from "@/features/sms/notifications";
import { runAfterResponse } from "@/features/facebook-watcher/run-after-response";
export const runtime = "nodejs";
export const maxDuration = 30;
export async function POST(request:Request) {
 const response=await smsWebhook(request);
 if(response.headers.get("X-SMS-Verified")==="1")runAfterResponse(async()=>{try{await deliverSmsReplyPush();}catch{console.error("SMS_REPLY_PUSH_FAILED");}});
 return response;
}
