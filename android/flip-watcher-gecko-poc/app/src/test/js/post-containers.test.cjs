const test=require('node:test'),assert=require('node:assert/strict'),c=require('../../main/extension/post-containers.js');
test('feed unit with no article can be an owner but nested articles remain the owner',()=>{
 const article={},unit={querySelector:()=>null,parentElement:null};
 const node={closest:s=>s.includes('role="article"')?null:unit};assert.equal(c.owner(node),unit);
 node.closest=s=>s.includes('role="article"')?article:unit;assert.equal(c.owner(node),article);
 const doc={querySelectorAll:s=>s.includes('role="article"')?[]:[unit]};assert.deepEqual(c.list(doc),[unit]);
 unit.querySelector=()=>article;doc.querySelectorAll=s=>s.includes('role="article"')?[article]:[unit];assert.deepEqual(c.list(doc),[article]);
});

test('semantic article inside FeedUnit remains listed and outer wrapper cannot own its text',()=>{
 const unit={querySelector:()=>article,closest:s=>s.includes('role="article"')?null:unit,parentElement:null};
 const article={parentElement:unit};
 const doc={querySelectorAll:s=>s.includes('role="article"')?[article]:[unit]};
 assert.equal(c.owner(unit),null);assert.deepEqual(c.list(doc),[article]);
});

require('../../../../../../extensions/facebook-collector/collector-core.js');
test('one exact feed-unit post joins an article-only header to its own sibling message',()=>{
 const unit={querySelectorAll:()=>[{href:'https://www.facebook.com/groups/123456789/posts/1234567890123/'}],querySelector:()=>article,closest:s=>s.includes('role="article"')?null:unit,parentElement:null};
 const article={parentElement:unit};const text={closest:s=>s.includes('role="article"')?null:unit};
 const doc={querySelectorAll:s=>s.includes('role="article"')?[article]:[unit]};
 assert.equal(c.owner(text),unit);assert.equal(c.owner(unit),unit);assert.deepEqual(c.list(doc),[unit]);
 unit.querySelectorAll=()=>[{href:'https://www.facebook.com/groups/123456789/posts/1234567890123/'},{href:'https://www.facebook.com/groups/123456789/posts/1234567890124/'}];
 assert.equal(c.completeUnit(unit),false);assert.equal(c.owner(unit),null);assert.deepEqual(c.list(doc),[article]);
 unit.querySelectorAll=()=>[{href:'https://www.facebook.com/groups/123456789/posts/1234567890123/'},{href:'https://www.facebook.com/another.person/posts/1234567890125/'}];
 assert.equal(c.completeUnit(unit),false,'foreign profile quotes cannot be absorbed into the group post');
});

function feedExample(){
 const href='https://www.facebook.com/groups/123456789/posts/1234567890123/';
 const links=[{href,getClientRects:()=>[{}]},{href:'https://www.facebook.com/photo/?fbid=88888888&set=gm.1234567890123'}];
 const state={nested:null,queries:0};
 const wrapper={matches:s=>s==='[role="feed"] > div',isConnected:true,closest:()=>null,
   querySelector:()=>state.nested,querySelectorAll:s=>{state.queries++;return s==='a[href]'?links:[];}};
 const image={closest:s=>wrapper.matches(s)?wrapper:null};
 const doc={querySelectorAll:s=>wrapper.matches(s)?[wrapper]:[]};
 return {links,state,wrapper,image,doc};
}
test('visible group permalink connects a poster to an unmarked direct feed child',()=>{
 const h=feedExample();
 assert.deepEqual(c.list(h.doc),[h.wrapper]);assert.equal(c.owner(h.image),h.wrapper);
 h.state.queries=0;
 c.snapshot(()=>{for(let i=0;i<100;i++)assert.equal(c.owner(h.image),h.wrapper);});
 assert.equal(h.state.queries,2);
 h.links[1].href=h.links[1].href.replace('1234567890123','1234567890124');
 assert.equal(c.owner(h.image),null);assert.deepEqual(c.list(h.doc),[]);
});
test('foreign, hidden, mixed, quoted and comment links cannot establish a feed owner',()=>{
 for(const kind of ['foreign','hidden','mixed','nested','comment','detached','noLink']){
  const h=feedExample();
  if(kind==='foreign')h.links[0].href='https://example.org/groups/123456789/posts/1234567890123/';
  if(kind==='hidden')h.links[0].getClientRects=()=>[];
  if(kind==='mixed')h.links.push({href:h.links[0].href.replace('1234567890123','1234567890124')});
  if(kind==='nested')h.state.nested={};
  if(kind==='comment')h.links[0].href+='?comment_id=555555';
  if(kind==='detached')h.wrapper.isConnected=false;
  if(kind==='noLink')h.links.shift();
  assert.equal(c.owner(h.image),null,kind);
 }
});
