const test=require('node:test'),assert=require('node:assert/strict'),measure=require('./visible-sales.cjs');
function sample(){
 const sales=Array.from({length:10},(_,i)=>({postId:String(500000+i),poster:i===0}));
 const posts=sales.map(({postId})=>({postId,intent:'SELL_PROPERTY',photos:1}));
 return {cycle:'one',groups:[{groupId:'g',sales}],reports:[{groupId:'g',cycle:'one',appVersion:'test',posts}]};
}
test('visible sales recall counts missing posts and distinguishes a missing photo',()=>{
 const data=sample(),posts=data.reports[0].posts;
 posts.pop();posts[0].photos=0;posts.push({postId:'800000',intent:'SELL_PROPERTY',photos:1});
 let r=measure(data);assert.equal(r.recall,0.9);assert(r.meets90);assert.equal(r.postersWithPhoto,0);
 assert.equal(r.withoutPhoto.length,1);assert.equal(r.extra.length,1);
 posts[1].intent='UNKNOWN';r=measure(data);assert.equal(r.recall,0.8);assert(!r.meets90);
 assert.equal(r.unclassified.length,1);assert.equal(r.missing.length,1);
 data.reports=[];assert.equal(measure(data).recall,0);
});
test('mixed cycles, duplicated labels and empty denominators cannot pass',()=>{
 const data=sample();data.reports[0].cycle='two';assert.throws(()=>measure(data));
 const other=sample();other.groups[0].sales.push(other.groups[0].sales[0]);assert.throws(()=>measure(other));
 other.groups[0].sales=[];assert.throws(()=>measure(other));
});
