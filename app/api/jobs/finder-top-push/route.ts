import { authorizeFinderPushRequest } from "@/features/auth/github-actions-oidc";
import { runAfterResponse } from "@/features/facebook-watcher/run-after-response";
import { diagnoseFinderPush } from "@/features/push/finder-diagnostics";
import { deliverFinderTopPush } from "@/features/push/finder-delivery";
import { deliverSmsReplyPush } from "@/features/sms/notifications";
export const runtime = "nodejs";
export const maxDuration = 60;
async function run(request: Request) {
  if (!await authorizeFinderPushRequest(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (new URL(request.url).searchParams.get("diagnostics") === "1") return diagnoseFinderPush(request);
  runAfterResponse(async () => {
    try { await deliverSmsReplyPush(); } catch { console.error("SMS_REPLY_PUSH_RETRY_FAILED"); }
    try { console.info("FINDER_TOP_PUSH_COMPLETE", await deliverFinderTopPush()); }
    catch { console.error("FINDER_TOP_PUSH_FAILED"); }
  });
  return Response.json({ status: "accepted" }, { status: 202 });
}
export const GET = run;
export const POST = run;
