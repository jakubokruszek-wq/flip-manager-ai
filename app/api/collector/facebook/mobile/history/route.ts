import {authenticateCollectorDevice,CollectorAuthError} from '@/features/collector/device-auth';
import {createAdminClient} from '@/lib/supabase/admin';
import {cleanupHistory} from '@/features/facebook-watcher/server/history-retention';
export const runtime='nodejs';
export const maxDuration=300;
const headers={'Cache-Control':'private, no-store'};
async function readBody(request:Request){
 const reader=request.body?.getReader();if(!reader)throw new Error('INVALID_CLEANUP_SCOPE');let bytes=0;const chunks:Uint8Array[]=[];
 try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>4096){await reader.cancel();throw new Error('INVALID_CLEANUP_SCOPE');}chunks.push(part.value);}}finally{reader.releaseLock();}
 return Buffer.concat(chunks).toString('utf8');
}
async function execute(request:Request,apply:boolean){
 try{
  const token=/^Bearer\s+(.+)$/i.exec(request.headers.get('authorization')??'')?.[1]?.trim();if(!token)return Response.json({code:'PAIRING_REQUIRED'},{status:401,headers});
  const device=await authenticateCollectorDevice(token);
  const query=new URL(request.url).searchParams;
  if(!apply&&query.get('changes')==='1'){
   const after=query.get('after')??'0';if(!/^[0-9]{1,16}$/.test(after))throw new Error('INVALID_CLEANUP_SCOPE');
   const result=await createAdminClient().rpc('history_cleanup_events_for_device',{p_device:device.id,p_after:after});if(result.error)throw new Error('HISTORY_CLEANUP_RETRY');
   return Response.json({ok:true,events:result.data??[]},{headers});
  }

  const body=apply?JSON.parse(await readBody(request)):null;
  const before=apply?body?.before:query.get('before'),source=apply?body?.source:query.get('source');
  if(source!==null&&source!==undefined&&(typeof source!=='string'||!/^(profile:\d{5,30}|[A-Za-z0-9_.-]{1,100})$/.test(source)))throw new Error('INVALID_CLEANUP_SCOPE');
  if(apply&&(typeof body?.token!=='string'||!/^[a-f0-9]{32}$/.test(body.token)))return Response.json({code:'CLEANUP_PREVIEW_REQUIRED'},{status:400,headers});
  return Response.json({ok:true,...await cleanupHistory({before,scope:'facebook',device:device.id,source:source??undefined,apply,token:body?.token})},{headers});
 }catch(error){if(error instanceof CollectorAuthError)return Response.json({code:'PAIRING_REQUIRED'},{status:error.status,headers});const message=error instanceof Error?error.message:'';const code=['ACTIVE_HISTORY_WORK','CLEANUP_PREVIEW_CHANGED','INVALID_CLEANUP_SCOPE','INVALID_SAVED_CUTOFF'].find(c=>message.includes(c))??'HISTORY_CLEANUP_RETRY';return Response.json({ok:false,code},{status:code==='HISTORY_CLEANUP_RETRY'?503:409,headers});}
}
export const GET=(request:Request)=>execute(request,false);
export const DELETE=(request:Request)=>execute(request,true);
