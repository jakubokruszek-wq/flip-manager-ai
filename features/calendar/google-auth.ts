import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { calendarKeyConfigured, openCalendarSecret, sealCalendarSecret } from './google-crypto';
export const GOOGLE_CALENDAR_SCOPE='https://www.googleapis.com/auth/calendar.app.created';
export class CalendarGoogleAuthorizationError extends Error {readonly code:string;constructor(code:string,message='Połącz ponownie Kalendarz Google.'){super(message);this.code=code;}}
export function calendarConfigured():boolean {return calendarKeyConfigured()&&!!process.env.GOOGLE_CALENDAR_CLIENT_ID&&!!process.env.GOOGLE_CALENDAR_CLIENT_SECRET;}
export function calendarCallbackUrl():string {return 'https://flip-manager-ai.vercel.app/api/calendar/connection/callback';}
export async function googleCalendarTokenRequest(parameters:Record<string,string>):Promise<Record<string,unknown>> {
 if(!calendarConfigured())throw new CalendarGoogleAuthorizationError('NOT_CONFIGURED','Połączenie Google wymaga jednorazowej konfiguracji aplikacji.');
 const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...parameters,client_id:process.env.GOOGLE_CALENDAR_CLIENT_ID!,client_secret:process.env.GOOGLE_CALENDAR_CLIENT_SECRET!})});
 const body=await response.json();if(!response.ok)throw new CalendarGoogleAuthorizationError(body.error==='invalid_grant'?'REAUTHORIZE':body.error==='invalid_client'?'CLIENT_CONFIGURATION':'TOKEN_UNAVAILABLE');
 if(typeof body.access_token!=='string'||!Number.isFinite(Number(body.expires_in)))throw new CalendarGoogleAuthorizationError('INVALID_TOKEN_RESPONSE');
 return body;
}
export async function getCalendarToken(ownerId:string,forceRefresh=false):Promise<string> {
 if(!calendarConfigured())throw new CalendarGoogleAuthorizationError('NOT_CONFIGURED');
 const db=createAdminClient();const result=await db.from('manager_calendar_connections').select('google_access_token_encrypted,google_refresh_token_encrypted,google_expires_at,connected_at,reauthorization_required').eq('owner_id',ownerId).maybeSingle();
 const row=result.data;if(result.error||!row?.connected_at||row.reauthorization_required)throw new CalendarGoogleAuthorizationError('NOT_CONNECTED');
 if(!forceRefresh&&row.google_access_token_encrypted&&Date.parse(row.google_expires_at??'')>Date.now()+60000)return openCalendarSecret(row.google_access_token_encrypted);
 if(!row.google_refresh_token_encrypted)throw new CalendarGoogleAuthorizationError('REAUTHORIZE');
 try{
  const token=await googleCalendarTokenRequest({grant_type:'refresh_token',refresh_token:openCalendarSecret(row.google_refresh_token_encrypted)});
  const patch={google_access_token_encrypted:sealCalendarSecret(token.access_token as string),google_expires_at:new Date(Date.now()+Number(token.expires_in)*1000).toISOString(),...(typeof token.refresh_token==='string'?{google_refresh_token_encrypted:sealCalendarSecret(token.refresh_token)}:{})};
  const saved=await db.from('manager_calendar_connections').update(patch).eq('owner_id',ownerId);if(saved.error)throw new CalendarGoogleAuthorizationError('TOKEN_STORAGE_UNAVAILABLE');return token.access_token as string;
 }catch(error){if(error instanceof CalendarGoogleAuthorizationError&&error.code==='REAUTHORIZE')await db.from('manager_calendar_connections').update({reauthorization_required:true,last_error:'Połączenie Google wygasło. Połącz konto ponownie.'}).eq('owner_id',ownerId);throw error;}
}
