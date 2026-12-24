import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
const migrations = path.resolve("supabase/migrations");
const file = process.env.AVAILABILITY_MIGRATION ?? path.join(migrations, fs.readdirSync(migrations).find(file => file.endsWith("_finder_listing_availability_checks.sql")) ?? "missing.sql");
const migration = fs.readFileSync(file, "utf8");
const id = "11111111-1111-4111-8111-111111111111";
async function database() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table listings(id uuid primary key,status text default 'active',removed_at timestamptz,last_seen_at timestamptz);
    create table listing_filter_matches(listing_id uuid,is_current_match boolean);
    grant select,update on all tables in schema public to service_role;
    insert into listings(id) values ('${id}'); insert into listing_filter_matches values ('${id}',true);
  `);
  await db.exec(migration);
  return db;
}
test("unknown checks preserve current matches; definite removal atomically hides only its portal copy", async () => {
  const db = await database();
  try {
    await db.exec("set role service_role");
    await db.query("select record_listing_availability($1,'ambiguous_missing',200,now()-interval '2 minutes')", [id]);
    assert.equal((await db.query<{ is_current_match: boolean }>("select is_current_match from listing_filter_matches")).rows[0].is_current_match, true);
    await db.query("select record_listing_availability($1,'explicit_removed',404,now()-interval '1 minute')", [id]);
    assert.equal((await db.query<{ status: string }>("select status from listings")).rows[0].status, "removed");
    assert.equal((await db.query<{ is_current_match: boolean }>("select is_current_match from listing_filter_matches")).rows[0].is_current_match, false);
    assert.equal((await db.query<{ saved: boolean }>("select record_listing_availability($1,'available',200,now()-interval '3 minutes') as saved", [id])).rows[0].saved, false, "late response cannot overwrite newer evidence");
    await db.query("select record_listing_availability($1,'available',200,now())", [id]);
    assert.equal((await db.query<{ status: string }>("select status from listings")).rows[0].status, "removed", "generic page availability never resurrects archived/removed matches");
  } finally { await db.close(); }
});
test("RPC is invoker-only, rejects invalid values, and client roles cannot write evidence", async () => {
  const db = await database();
  try {
    assert.match(migration,/security invoker set search_path = public/);
    const p = (await db.query("select has_function_privilege('anon','record_listing_availability(uuid,text,integer,timestamptz)','execute') as anon,has_function_privilege('authenticated','record_listing_availability(uuid,text,integer,timestamptz)','execute') as authenticated,has_function_privilege('service_role','record_listing_availability(uuid,text,integer,timestamptz)','execute') as service")).rows[0];
    assert.deepEqual(p,{anon:false,authenticated:false,service:true});
    await assert.rejects(db.query("select record_listing_availability($1,'guess',200,now())",[id]),/INVALID_AVAILABILITY_RESULT/);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("select record_listing_availability($1,'available',200,now())",[id]),/permission denied/);
  } finally { await db.close(); }
});
