import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyWorkspace,parseWorkspace,categories} from './model.ts';
import {captureResultPlan,flipResult,dayDifference} from './result-model.ts';
const budgets=Object.fromEntries(Object.keys(categories).map(k=>[k,0]));
test('closed flip compares frozen original plan to actual costs, including unpaid bills and refunds',()=>{
 const w={...emptyWorkspace(),stage:'sold' as const,purchasePrice:30_000_000,purchaseDate:'2025-01-01',offerPrice:29_000_000,expectedSalePrice:40_000_000,targetDate:'2025-07-01',salePrice:41_000_000,saleDate:'2026-01-01',budgets:{...budgets,renovation:5_000_000} as ReturnType<typeof emptyWorkspace>['budgets']};
 const plan=captureResultPlan(w);w.resultPlan=plan;w.expectedSalePrice=99_000_000;w.budgets.renovation=7_000_000;
 w.expenses=[{id:'10000000-0000-4000-8000-000000000001',description:'Remont',supplier:'',invoiceNumber:'',date:'2025-04-01',amount:6_000_000,category:'renovation',paid:false,refund:false,fileId:null},{id:'10000000-0000-4000-8000-000000000002',description:'Zwrot',supplier:'',invoiceNumber:'',date:'2025-05-01',amount:100_000,category:'renovation',paid:true,refund:true,fileId:null}];
 const r=flipResult(parseWorkspace(w));assert.equal(r.plannedProfit,6_000_000);assert.equal(r.actualProfit,5_100_000);assert.equal(r.profitVariance,-900_000);assert.equal(r.renovationOverrun,900_000);assert.equal(r.days,365);assert.equal(r.annualRoi,r.roi);assert.equal(r.unpaid,6_000_000);assert.equal(r.plan?.budgets.renovation,5_000_000);
});
test('legacy plans, incomplete budgets and zero-day investments never invent historic forecasts or annual returns',()=>{
 const w=emptyWorkspace();assert.equal(flipResult(w).plan,undefined);assert.equal(flipResult(w).plannedProfit,null);
 w.stage='sold';w.purchasePrice=10_000;w.salePrice=20_000;w.purchaseDate=w.saleDate='2026-01-01';w.resultPlan=captureResultPlan(w);assert.equal(flipResult(w).plannedProfit,null);assert.equal(flipResult(w).annualRoi,null);assert.equal(dayDifference('2026-02-30','2026-03-01'),null);assert.equal(dayDifference('2024-02-28','2024-03-01'),2);
});
test('invalid stored snapshot cannot become a trusted baseline',()=>{const w=emptyWorkspace();assert.throws(()=>parseWorkspace({...w,resultPlan:{...captureResultPlan(w),purchasePrice:-1}}),/kwota/);});
