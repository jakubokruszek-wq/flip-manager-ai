const test=require('node:test'),assert=require('node:assert/strict');
const readiness=require('../../main/extension/photo-document-readiness.js');
test('photo readiness avoids the full DOM census even on large interactive pages',()=>{
 let queries=0;const doc={readyState:'interactive',querySelector(){queries++;return null;},getElementsByTagName(){throw Error('must not enumerate DOM');},querySelectorAll(){throw Error('must not enumerate cards');}};
 Object.defineProperty(doc,'title',{get(){throw Error('must not read page text');}});
 assert.deepEqual(readiness.read(doc),{readyState:'interactive',blocked:false});assert.equal(queries,1);
});
test('loading is not promoted to ready, and login/verification blockers are reported without values',()=>{
 const doc={readyState:'loading',querySelector:()=>null};assert.deepEqual(readiness.read(doc),{readyState:'loading',blocked:false});
 doc.querySelector=()=>({value:'PRIVATE_INPUT_MUST_NOT_BE_READ'});const r=readiness.read(doc);assert.equal(r.blocked,true);assert(!JSON.stringify(r).includes('PRIVATE'));
 doc.readyState='unexpected';assert.equal(readiness.read(doc).readyState,'unknown');
});
