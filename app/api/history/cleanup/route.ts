import {requireOperator,operatorAuthorizationResponse} from '@/features/auth/operator';
import {authorizeFacebookWatcherAction} from '@/features/facebook-watcher/server/history-clear-auth';
import {cleanupHistory,HISTORY_RETENTION_DAYS} from '@/features/facebook-watcher/server/history-retention';
const headers={'Cache-Control':'private, no-store'};
function failure(error:unknown){const message=error instanceof Error?error.message:'';const code=['CLEANUP_PREVIEW_CHANGED','ACTIVE_HISTORY_WORK','INVALID_CLEANUP_SCOPE','INVALID_SAVED_CUTOFF'].find(c=>message.includes(c))??'HISTORY_CLEANUP_RETRY';return Response.json({ok:false,code},{status:code==='HISTORY_CLEANUP_RETRY'?503:409,headers});}
export async function GET(request:Request){
 try{await requireOperator();}catch(error){return operatorAuthorizationResponse(error);}
 try{const before=new URL(request.url).searchParams.get('before')??new Date().toISOString();return Response.json({ok:true,retentionDays:HISTORY_RETENTION_DAYS,...await cleanupHistory({before,scope:'history'})},{headers});}catch(error){return failure(error);}
}
export async function DELETE(request:Request){
 try{await requireOperator();}catch(error){return operatorAuthorizationResponse(error);}
 const denied=authorizeFacebookWatcherAction(request,'clear-watcher-history');if(denied)return denied;
 try{const body=await request.json();if(typeof body.token!=='string'||!/^[a-f0-9]{32}$/.test(body.token))return Response.json({code:'CLEANUP_PREVIEW_REQUIRED'},{status:400,headers});return Response.json({ok:true,...await cleanupHistory({before:body.before,scope:'history',apply:true,token:body.token})},{headers});}catch(error){return failure(error);}
}
