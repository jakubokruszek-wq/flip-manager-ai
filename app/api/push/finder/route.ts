import { requireOperator } from "@/features/auth/operator";
import { handleFinderPush } from "@/features/push/finder-api";
export const runtime = "nodejs";
export const POST = (request: Request) => handleFinderPush(request, "save", requireOperator);
export const DELETE = (request: Request) => handleFinderPush(request, "disable", requireOperator);
