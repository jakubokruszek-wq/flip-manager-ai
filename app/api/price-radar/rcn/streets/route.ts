import { operatorAuthorizationResponse, requireOperator } from '@/features/auth/operator';
import { searchLodzStreets, streetCatalogMetadata } from '@/features/transaction-prices/street-catalog';
export async function GET(request: Request) {
  try { await requireOperator(); } catch (error) { return operatorAuthorizationResponse(error); }
  const query = (new URL(request.url).searchParams.get('q') ?? '').trim();
  if (query.length > 100 || /[\p{Cc}<>]/u.test(query)) return Response.json({message:'Wpisz nazwę ulicy.'},{status:400,headers:{'Cache-Control':'private, no-store'}});
  return Response.json({streets:searchLodzStreets(query),...streetCatalogMetadata()},{headers:{'Cache-Control':'private, no-store'}});
}
