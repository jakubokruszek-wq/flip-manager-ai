import { operatorAuthorizationResponse, requireOperator } from "@/features/auth/operator";
import { checkListingAvailability } from "@/features/listing-lifecycle/server";
export const runtime = "nodejs";
export const maxDuration = 30;
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { await requireOperator(); } catch (error) { return operatorAuthorizationResponse(error); }
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return Response.json({ message: "Nieprawidłowa oferta." }, { status: 422 });
  try {
    const result = await checkListingAvailability(id);
    return result ? Response.json(result) : Response.json({ message: "Nie znaleziono oferty." }, { status: 404 });
  } catch { return Response.json({ message: "Nie udało się sprawdzić aktualności. Spróbuj ponownie." }, { status: 503 }); }
}
