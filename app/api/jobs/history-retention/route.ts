import {runHistoryRetention} from '@/features/facebook-watcher/server/history-retention';
export const maxDuration=300;
export async function GET(request:Request){
 if(!process.env.CRON_SECRET||request.headers.get('authorization')!==`Bearer ${process.env.CRON_SECRET}`)return Response.json({code:'UNAUTHORIZED'},{status:401});
 try{return Response.json({ok:true,...await runHistoryRetention()});}catch(error){const code=error instanceof Error&&error.message.includes('ACTIVE_HISTORY_WORK')?'ACTIVE_HISTORY_WORK':'HISTORY_RETENTION_RETRY';return Response.json({ok:false,code},{status:503});}
}
