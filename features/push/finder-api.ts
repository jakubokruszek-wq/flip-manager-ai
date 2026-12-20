import "server-only";
import { requireOperator, OperatorAuthorizationError, operatorAuthorizationResponse } from "@/features/auth/operator";
import { FinderPushError, finderPushStatus, saveFinderPush, disableFinderPush, testFinderPush } from "./finder-store";

export async function handleFinderPush(request: Request, action: "status" | "save" | "disable" | "test", authorize: typeof requireOperator = requireOperator) {
  try {
    const identity = await authorize();
    if (Number(request.headers.get("content-length")) > 16384) throw new FinderPushError(413, "Żądanie jest zbyt duże.");
    const raw = await request.text();
    if (raw.length > 16384) throw new FinderPushError(413, "Żądanie jest zbyt duże.");
    let value: Record<string, unknown>;
    try { value = JSON.parse(raw); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(); }
    catch { throw new FinderPushError(400, "Nieprawidłowe dane powiadomień."); }
    const result = action === "status" ? await finderPushStatus(identity.id, value.endpoint)
      : action === "save" ? await saveFinderPush(identity.id, value)
      : action === "disable" ? await disableFinderPush(identity.id, value.endpoint)
      : await testFinderPush(identity.id, value.endpoint);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof OperatorAuthorizationError) return operatorAuthorizationResponse(error);
    if (error instanceof FinderPushError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && /Wybierz|Limit dzienny|Istotna obniżka|Nieprawidłowe ustawienie/.test(error.message)) return Response.json({ error: error.message }, { status: 400 });
    console.error("FINDER_PUSH_API_FAILED");
    return Response.json({ error: "Nie udało się obsłużyć powiadomień TOP." }, { status: 503 });
  }
}
