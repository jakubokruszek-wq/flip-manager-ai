import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyWorkspace,parseWorkspace,categories,type WorkspaceFile} from './model.ts';
import {emptyReport,parseReport} from './report-data.ts';
import {investmentReport} from './report-model.ts';
import {captureResultPlan} from './result-model.ts';
const budgets=Object.fromEntries(Object.keys(categories).map(k=>[k,0])) as ReturnType<typeof emptyWorkspace>['budgets'];
const w=()=>({...emptyWorkspace(),stage:'sold' as const,purchasePrice:58_500_000,purchaseDate:'2026-01-15',salePrice:88_000_000,saleDate:'2026-11-15',expectedSalePrice:86_813_800,budgets:{...budgets,renovation:14_787_500}});
test('PDF example uses cents, costs including unpaid bills and refunds, frozen plan and full cost ROI',()=>{
 const data=w();data.resultPlan=captureResultPlan(data);data.expenses=[{id:'10000000-0000-4000-8000-000000000001',description:'Remont',supplier:'',invoiceNumber:'',date:'2026-06-01',amount:11_778_800,category:'renovation',paid:false,refund:false,fileId:null},{id:'10000000-0000-4000-8000-000000000002',description:'Pozostałe',supplier:'',invoiceNumber:'',date:'2026-06-01',amount:3_883_300,category:'other',paid:true,refund:false,fileId:null}];
 const r=investmentReport(data,64,[]);assert.equal(r.profit,13_837_900);assert.equal(r.cost,74_162_100);assert.equal(r.r.actualProfit,13_837_900);assert.equal(Math.round(r.roi!*10)/10,18.7);assert.equal(r.purchaseM2,914063);assert.equal(r.renovationM2,184044);assert.equal(r.t.unpaid,11_778_800);
 data.budgets.renovation=99_000_000;assert.equal(investmentReport(data,64,[]).rows.find(x=>x.label==='Remont')!.plan,14_787_500);
});
test('legacy and incomplete active investments have no fabricated forecast, zero area has no unit price',()=>{
 const data=emptyWorkspace(),r=investmentReport(data,0,[]);assert.equal(r.profit,null);assert.equal(r.costM2,null);assert.equal(r.r.plannedProfit,null);assert(r.missing.includes('Potwierdzenie kompletności kosztów'));assert.equal(r.rows.find(x=>x.label==='Remont')!.recorded,false);assert.equal(r.days,null);assert.equal(parseWorkspace(data).report,undefined);
});
test('report settings persist and cannot include arbitrary HTML as markup, malformed dates or duplicate files',()=>{
 const data=emptyWorkspace();data.report={...emptyReport(),scope:'<script>test</script>',lessons:'Wnioski',milestones:[{date:'2026-03-01',title:'Remont'}]};assert.deepEqual(parseWorkspace(data).report,data.report);
 assert.throws(()=>parseReport({...data.report,milestones:[{date:'2026-02-30',title:'Zła data'}]}));assert.throws(()=>parseReport({...data.report,photoIds:['bad']}));assert.throws(()=>parseReport({...data.report,scope:'x'.repeat(4001)}));assert.throws(()=>parseReport({...data.report,photoIds:['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001']}));
});
test('only explicitly selected actual stage photos are exported; deeds, invoices, missing IDs and source pictures excluded',()=>{
 const data=emptyWorkspace(),id='10000000-0000-4000-8000-000000000001',f:WorkspaceFile={id,name:'Salon',mime:'image/jpeg',category:'before',url:'https://private.test',size:1,created_at:'2026-01-01'};data.report={...emptyReport(),coverId:id,photoIds:[id,'10000000-0000-4000-8000-000000000002']};
 let r=investmentReport(data,45,[f,{...f,id:'10000000-0000-4000-8000-000000000002',category:'deed'}]);assert.equal(r.selected.length,1);assert.equal(r.cover?.name,'Salon');r=investmentReport(data,45,[]);assert.equal(r.cover,null);assert.deepEqual(r.selected,[]);
});
test('timeline sorts actual milestones without inventing completion dates for tasks',()=>{
 const data={...w(),report:{...emptyReport(),milestones:[{date:'2026-06-01',title:'Sesja'},{date:'2026-02-01',title:'Start remontu'}]}};const r=investmentReport(data,64,[]);assert.deepEqual(r.timeline.map(x=>x.title),['Zakup mieszkania','Start remontu','Sesja','Sprzedaż mieszkania']);
});
