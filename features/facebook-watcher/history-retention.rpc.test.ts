import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const migration=readFileSync('supabase/migrations/20261217144754_watcher_server_history_retention.sql','utf8');
test('retention physically deletes only old history, protects active/CRM/shared media, scopes phones and fences stale previews',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema storage;
 create table storage.objects(bucket_id text,name text,created_at timestamptz default now());
 create table listings(id uuid primary key,source text,external_listing_id text,original_url text,images jsonb,created_at timestamptz,archived_at timestamptz,lifecycle_status text,manual_decision text);
 create table listing_source_metadata(listing_id uuid references listings on delete cascade,source text,source_post_url text,metadata jsonb default '{}');
 create table properties(listing_id uuid,images jsonb);create table deals(listing_id uuid);
 create table source_scans(source text,status text);create table facebook_scan_jobs(job_type text,status text);create table olx_scan_jobs(status text);
 create table listing_filter_matches(listing_id uuid references listings on delete cascade,is_current_match boolean,match_reasons jsonb);
 create table collector_imports(id uuid,device_id uuid,listing_id uuid references listings on delete set null,source_post_url text,payload jsonb,result jsonb,error_message text,created_at timestamptz);
 create table collector_mobile_scan_reports(device_id uuid,source_id text,received_at timestamptz);
 create table collector_scan_batches(device_id uuid,source_id text,received_at timestamptz,status text);
 create table facebook_watcher_removed_posts(post_id text primary key constraint facebook_watcher_removed_posts_post_id_check check(post_id ~ '^[0-9]{5,30}$'));
 `);
 await db.exec(migration);
 await db.exec("create trigger guard_removed_facebook_post before insert or update on listings for each row execute function guard_removed_facebook_post()");
 const ids=Array.from({length:7},(_,i)=>`00000000-0000-0000-0000-${String(i+1).padStart(12,'0')}`),device='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
 for(let i=0;i<ids.length;i++){
  const url=`https://www.facebook.com/groups/group1/posts/${550000000000000+i}/`;
  await db.query(`insert into listings values($1,'facebook',$2,$3,$4,now()-interval '30 days',null,$5,$6)`,[ids[i],`facebook:post:${550000000000000+i}`,url,[`https://test.supabase.co/storage/v1/object/public/facebook-watcher-images/facebook/${ids[i]}/photo.jpg`],i===5?'ACTIVE':'REJECTED',i===4?'ACCEPTED':null]);
  await db.query(`insert into listing_source_metadata values($1,'facebook',$2,'{}')`,[ids[i],url]);
  await db.query(`insert into collector_imports values($1,$2,$1,$3,'{"content":"large snapshot"}',null,null,now()-interval '30 days')`,[ids[i],i===6?other:device,url]);
  await db.query(`insert into storage.objects values('facebook-watcher-images',$1,now()-interval '30 days')`,[`facebook/${ids[i]}/photo.jpg`]);
 }
 await db.query('insert into properties values($1,$2)',[ids[1],[`https://test.supabase.co/storage/v1/object/public/facebook-watcher-images/facebook/${ids[0]}/photo.jpg`]]);
 await db.query('insert into deals values($1)',[ids[2]]);
 await db.query(`insert into listing_filter_matches values($1,true,'[]')`,[ids[3]]);
 await db.query(`insert into collector_mobile_scan_reports values($1,'group1',now()-interval '20 days'),($2,'group1',now()-interval '20 days'),($1,'group1',now())`,[device,other]);
 const before=(await db.query<{s:string}>(`select to_char(now()-interval '14 days','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') s`)).rows[0].s;
 type Plan={token:string,total:number,protectedCount:number,listingIds:string[],reports:number};
 const call=async(scope='history',apply=false,token:string|null=null,phone:string|null=null)=>(await db.query<{p:Plan}>('select cleanup_listing_history($1,$2,$3,null,$4,$5) p',[before,scope,phone,apply,token])).rows[0].p;
 const mobilePreview=await call('facebook',false,null,device);assert.equal(mobilePreview.reports,1);assert(!mobilePreview.listingIds.includes(ids[6]));
 const preview=await call();assert.deepEqual(preview.listingIds,[ids[0],ids[6]]);assert.equal(preview.protectedCount,4);assert.equal((await db.query('select * from listings')).rows.length,7);
 await assert.rejects(()=>call('history',true,'bad'),/CLEANUP_PREVIEW_CHANGED/);
 await db.exec(`insert into source_scans values('facebook','running')`);await assert.rejects(()=>call(),/ACTIVE_HISTORY_WORK/);await db.exec('delete from source_scans');
 await call('history',true,preview.token);
 assert.equal((await db.query('select * from listings')).rows.length,5);
 assert.equal((await db.query(`select * from collector_imports where payload<>'{}'`)).rows.length,0);
 const gc=(await db.query<{path:string}>('select * from history_storage_garbage_candidates()')).rows.map(r=>r.path);
 assert.deepEqual(gc,[`facebook/${ids[6]}/photo.jpg`]); // the other removed offer's image is copied into CRM
 assert.equal((await db.query('select * from facebook_watcher_removed_posts')).rows.length,2);
 const phone=await call('facebook',false,null,device);assert.equal(phone.reports,0); // already removed old reports, recent stays
 const otherReports=(await db.query('select * from collector_mobile_scan_reports')).rows.length;assert.equal(otherReports,1);
 await assert.rejects(()=>db.query("insert into listings(id,source,original_url) values($1,'facebook',$2)",[ids[0],'https://www.facebook.com/groups/group1/posts/550000000000000/']),/FACEBOOK_POST_REMOVED/);
 const profileUrl='https://www.facebook.com/61563667387467/posts/pfbidAbCdEf0123456789/';
 await db.query("insert into listings(id,source,original_url,created_at,lifecycle_status) values($1,'facebook',$2,now()-interval '30 days','REJECTED')",[ids[6],profileUrl]);
 await db.query("insert into listing_source_metadata values($1,'facebook',$2,'{}')",[ids[6],profileUrl]);
 const profilePlan=await call();assert.deepEqual(profilePlan.listingIds,[ids[6]]);await call('history',true,profilePlan.token);
 await assert.rejects(()=>db.query("insert into listings(id,source,original_url) values($1,'facebook',$2)",[ids[6],profileUrl]),/FACEBOOK_POST_REMOVED/);
 const eventCount=(await db.query('select * from history_cleanup_events')).rows.length;
 const empty=await call();assert.equal(empty.total,0);await call('history',true,empty.token);assert.equal((await db.query('select * from history_cleanup_events')).rows.length,eventCount);
 await db.query("insert into history_cleanup_events(device_id,before_at) values($1,now()-interval '14 days')",[device]);
 assert.equal((await db.query('select * from history_cleanup_events_for_device($1)',[device])).rows.length,eventCount+1);
 assert.equal((await db.query('select * from history_cleanup_events_for_device($1)',[other])).rows.length,eventCount);
 for(const role of ['anon','authenticated'])assert.equal((await db.query<{ok:boolean}>(`select has_function_privilege('${role}','public.cleanup_listing_history(timestamptz,text,uuid,text,boolean,text)','EXECUTE') ok`)).rows[0].ok,false);
 // Monthly automatic history uses first discovery, including Finder-cleared cards.
 await db.exec('alter table listings add column first_seen_at timestamptz');
 const monthlyMigration=process.env.MONTHLY_RETENTION_MIGRATION??'supabase/migrations/'+(await import('node:fs')).readdirSync('supabase/migrations').find(name=>name.endsWith('_history_month_from_discovery.sql'));
 await db.exec(readFileSync(monthlyMigration,'utf8'));
 const queueMigration=process.env.MONTHLY_QUEUE_MIGRATION??'supabase/migrations/'+(await import('node:fs')).readdirSync('supabase/migrations').find(name=>name.endsWith('_history_pending_source_cleanup.sql'));
 await db.exec(readFileSync(queueMigration,'utf8'));
 const reviewMigration=process.env.MONTHLY_REVIEW_MIGRATION??'supabase/migrations/'+(await import('node:fs')).readdirSync('supabase/migrations').find(name=>name.endsWith('_history_active_review_protection.sql'));
 await db.exec(readFileSync(reviewMigration,'utf8'));
 await db.exec("insert into source_scans values('otodom','pending')");
 await assert.rejects(()=>call('facebook'),/ACTIVE_HISTORY_WORK/,'manual mobile cleanup keeps the stricter pending guard');
 await assert.rejects(()=>call('history'),/ACTIVE_HISTORY_WORK/,'a younger history cutoff keeps the previous pending guard');
 const cutoff=(await db.query<{s:string}>(`select to_char(now()-interval '30 days','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') s`)).rows[0].s;
 const monthlyIds=Array.from({length:7},(_,i)=>`30000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`);
 for(let i=0;i<monthlyIds.length;i++){
  await db.query(`insert into listings(id,source,created_at,archived_at,lifecycle_status,first_seen_at) values($1,'otodom',now()-interval '60 days',now(),$2,$3::timestamptz+($4::integer*interval '1 day'))`,[monthlyIds[i],i===2||i===3?'ACTIVE':i===5?'REJECTED':i===6?'REVIEW':'ARCHIVED',cutoff,i===1?20:i===4?0:-15]);
 }
 await db.query(`insert into listing_filter_matches values($1,false,'["finder_cleared"]'),($2,true,'["finder_cleared"]'),($3,false,'["review"]'),($4,false,'["review"]')`,[monthlyIds[2],monthlyIds[3],monthlyIds[5],monthlyIds[6]]);
 const monthlyPreview=(await db.query<{p:Plan}>(`select cleanup_listing_history($1,'history') p`,[cutoff])).rows[0].p;
 assert.deepEqual(monthlyPreview.listingIds, [monthlyIds[0],monthlyIds[2],monthlyIds[5]],'old discovery is eligible even when archived today; recent discovery, exact boundary and active matches stay');
 await db.query(`select cleanup_listing_history($1,'history',null,null,true,$2)`,[cutoff,monthlyPreview.token]);
 assert.equal((await db.query('select id from listings where id=any($1::uuid[])',[monthlyIds])).rows.length,4);
 await db.exec("insert into source_scans values('otodom','running')");
 await assert.rejects(()=>db.query("select cleanup_listing_history($1,'history')",[cutoff]),/ACTIVE_HISTORY_WORK/);
 await db.exec('delete from source_scans');
 // No account data, pairing or auth table is touched by the migration.
 assert(!/delete from (?:public\.)?(?:auth|collector_devices|search_filters)/i.test(migration));
 }finally{await db.close();}
});
