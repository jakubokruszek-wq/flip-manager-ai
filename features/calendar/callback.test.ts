import assert from 'node:assert/strict';
import test,{mock} from 'node:test';
let stateValid=true;let tokenFailure=false;let granted=true;let refresh=true;let saved=0;
class AuthorizationError extends Error {code='CLIENT_CONFIGURATION';}
mock.module('@/features/auth/operator',{namedExports:{requireOperator:async()=>({id:'owner'}),operatorAuthorizationResponse:()=>Response.json({},{status:401})}});
mock.module('@/features/calendar/google-crypto',{namedExports:{calendarDigest:()=> 'hash',openCalendarSecret:()=> 'verifier',sealCalendarSecret:()=> 'encrypted'}});
mock.module('@/features/calendar/google-auth',{namedExports:{GOOGLE_CALENDAR_SCOPE:'calendar-scope',CalendarGoogleAuthorizationError:AuthorizationError,calendarCallbackUrl:()=> 'https://test/callback',googleCalendarTokenRequest:async()=>{if(tokenFailure)throw new AuthorizationError();return{access_token:'fixture',scope:granted?'calendar-scope':'openid',expires_in:3600,...(refresh?{refresh_token:'fixture'}:{})};}}});
mock.module('@/features/calendar/sync-kick',{namedExports:{requestCalendarSync:()=>{}}});
mock.module('@/lib/supabase/admin',{namedExports:{createAdminClient:()=>({from:(table:string)=>{const query={delete:()=>query,eq:()=>query,gt:()=>query,select:()=>query,maybeSingle:async()=>({data:table==='manager_calendar_oauth_states'&&stateValid?{verifier_encrypted:'encrypted'}:null,error:null}),upsert:async()=>{saved++;return{error:null};}};return query;}})}});
const {GET}=await import('../../app/api/calendar/connection/callback/route.ts');
const request=()=>new Request('https://test/callback?state='+ 'a'.repeat(43)+'&code=fixture');
const result=async()=>new URL((await GET(request())).headers.get('location')!).searchParams.get('google');
test('OAuth callback never claims success for expired states, omitted Calendar consent, missing refresh grants or rejected client credentials',async()=>{
 stateValid=false;assert.equal(await result(),'invalid');stateValid=true;
 granted=false;assert.equal(await result(),'scope');granted=true;
 refresh=false;assert.equal(await result(),'refresh');refresh=true;
 tokenFailure=true;assert.equal(await result(),'client');tokenFailure=false;
 assert.equal(saved,0);
 const original=globalThis.fetch;globalThis.fetch=async()=>Response.json({email:'fixture@example.com',email_verified:true});
 try{assert.equal(await result(),'connected');assert.equal(saved,1);}finally{globalThis.fetch=original;}
});
