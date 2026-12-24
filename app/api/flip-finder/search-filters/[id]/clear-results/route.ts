import { operatorAuthorizationResponse, requireOperator } from "@/features/auth/operator";

import { ClearResultsConflictError, ClearResultsLinkedCopiesError, clearFilterResults } from "@/features/flip-finder/server/clear-results";
import { LISTING_SOURCES } from "@/features/flip-finder";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context): Promise<Response> {
  let operator: Awaited<ReturnType<typeof requireOperator>>;
  try {
    operator = await requireOperator();
  } catch (error) {
    return operatorAuthorizationResponse(error);
  }
  const filterId = (await params).id;
  const body = await request.json().catch(() => null) as { listingId?: unknown; source?: unknown; olderThanDays?: unknown; includeLinkedCopies?: unknown } | null;
  if (body && Object.hasOwn(body, "listingId") && (typeof body.listingId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.listingId))) {
    return Response.json({ message: "Nieprawidłowa oferta do usunięcia z dopasowań." }, { status: 422 });
  }
  const listingId = typeof body?.listingId === "string" ? body.listingId : undefined;
  const source = typeof body?.source === "string" && (LISTING_SOURCES as readonly string[]).includes(body.source) ? body.source as (typeof LISTING_SOURCES)[number] : undefined;
  const olderThanDays = typeof body?.olderThanDays === "number" && Number.isFinite(body.olderThanDays) && body.olderThanDays > 0 ? body.olderThanDays : undefined;
  try {
    const result = await clearFilterResults(filterId, { listingId, source, olderThanDays, includeLinkedCopies: body?.includeLinkedCopies === true }, operator.id);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof ClearResultsLinkedCopiesError) {
      return Response.json({ code: error.code, message: error.message, linkedCards: error.linkedCards, otherSources: error.otherSources }, { status: error.status });
    }
    if (error instanceof ClearResultsConflictError) {
      return Response.json({ message: error.message }, { status: error.status });
    }
    console.error("FLIP FINDER CLEAR RESULTS ERROR:", { filterId, error });
    return Response.json({ message: error instanceof Error ? error.message : "Nie udało się wyczyścić wyników." }, { status: 500 });
  }
}
