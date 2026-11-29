import assert from 'node:assert/strict';
import test from 'node:test';
import { googleImportRow, importedGoogleEventId, mappedGoogleEvent } from './google-import.ts';
const remote={id:'phone-event',etag:'v1',summary:'Notariusz',location:'Łódź',description:'Dokumenty',start:{dateTime:'2026-12-15T17:00:00+01:00'},end:{dateTime:'2026-12-15T18:00:00+01:00'}};
test('phone appointments keep identity across retries but are scoped to owner and calendar; imported rows start acknowledged',()=>{
 const row=googleImportRow('owner','calendar',remote)!;
 assert.equal(row.id,importedGoogleEventId('owner','calendar',remote.id));
 assert.equal(row.starts_at,'2026-12-15T16:00:00.000Z');assert.equal(row.ends_at,'2026-12-15T17:00:00.000Z');
 assert.equal(row.version,row.google_synced_version);assert.equal(row.owner_id,'owner');assert.equal(row.kind,'meeting');assert.equal(row.property_id,null);
 assert(mappedGoogleEvent('owner','calendar',row.id,remote));
 assert.notEqual(row.id,importedGoogleEventId('other','calendar',remote.id));
 assert.notEqual(row.id,importedGoogleEventId('owner','other-calendar',remote.id));
 assert(!mappedGoogleEvent('other','calendar',row.id,remote));
 assert.equal(googleImportRow('owner','calendar',{...remote,status:'cancelled'}),null);
 assert.equal(googleImportRow('owner','calendar',{...remote,recurrence:['RRULE:FREQ=DAILY']}),null);
 assert.equal(googleImportRow('owner','calendar',{...remote,start:{date:'2026-12-15'},end:{date:'2026-12-16'}}),null);
 const unrelated={...remote,extendedProperties:{private:{managerEventId:'11111111-1111-4111-8111-111111111111'}}};
 assert.equal(googleImportRow('owner','calendar',unrelated)!.id,row.id,'untrusted Google metadata cannot pick a local primary key');
});
