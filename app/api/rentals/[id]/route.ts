import{requireOperator,operatorAuthorizationResponse}from'@/features/auth/operator';
import{rentalBody,rentalError,saveRental}from'@/features/rentals/server';
export async function PUT(request:Request,{params}:{params:Promise<{id:string}>}){let actor;try{actor=await requireOperator();}catch(e){return operatorAuthorizationResponse(e);}try{const body=await rentalBody(request);return Response.json({rental:await saveRental(actor.id,(await params).id,body.data,body.version)});}catch(e){return rentalError(e);}}
