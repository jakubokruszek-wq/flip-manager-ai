import { requireOperator } from "@/features/auth/operator";
import { smsApi } from "@/features/sms/api";
export const runtime = "nodejs";
export const maxDuration = 60;
export const GET = (request: Request) => smsApi(request, requireOperator);
export const POST = (request: Request) => smsApi(request, requireOperator);
