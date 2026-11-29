import {ensureRentalBilling} from '@/features/rentals/server';
export const maxDuration=60;
export async function GET(request:Request){if(!process.env.CRON_SECRET||request.headers.get('authorization')!==`Bearer ${process.env.CRON_SECRET}`)return Response.json({message:'Unauthorized'},{status:401});try{return Response.json(await ensureRentalBilling());}catch{return Response.json({message:'Nie udało się naliczyć miesiąca.'},{status:503});}}
