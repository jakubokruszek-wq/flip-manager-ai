import assert from 'node:assert/strict';import test from 'node:test';
import {emptyRental,monthlyPaymentStatus,parseRental,type Expense,type Rental} from './model.ts';
import {automateRental} from './automation.ts';import {historicalPayments,incomeReport} from './income.ts';
const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function fixture():Rental{const r=emptyRental();r.name='Deotymy 3 m. 62';delete r.color;r.leases=[{id:uuid(1),tenant:'Najemca',contact:'',start:'2026-01-01',end:'',rent:180000,fees:110000,dueDay:10,deposit:0,notes:''}];return r;}
function report(r:Rental){return incomeReport([{id:uuid(100),data:r}],2026,null,'2026-11-29');}
test('2900 received minus1100 historical fees leaves1800 before tax; detailing replaces fallback instead of double cost',()=>{
 const source=historicalPayments(fixture(),uuid(1),'2026-10','2026-10',10,'2026-11-29');const r=automateRental(source,'2026-11-29');assert.equal(r.color,'blue');assert.equal(r.expenses.filter(e=>e.autoFee).length,1);assert.equal(r.expenses[0].amount,110000);const t=report(r).yearly;assert.equal(t.rent,180000);assert.equal(t.fees,110000);assert.equal(t.costs,110000);assert.equal(t.reservedFees,0);assert.equal(t.beforeTax,180000);assert.equal(t.net,164700);
 const detail:Expense={id:uuid(20),date:'2026-10-15',settlementPeriod:'2026-10',description:'Spółdzielnia',kind:'coopRent',amount:70000,paid:true,renovationId:null};const partial=automateRental({...r,expenses:[...r.expenses,detail]},'2026-11-29');assert.equal(partial.expenses.find(e=>e.autoFee)?.amount,40000);assert.equal(report(partial).yearly.costs,110000);
 const detailed=automateRental({...partial,expenses:[...partial.expenses,{...detail,id:uuid(21),description:'Prąd',kind:'electricity',amount:40000}]},'2026-11-29');assert.equal(detailed.expenses.filter(e=>e.autoFee).length,0);assert.equal(report(detailed).yearly.costs,110000);assert.equal(report(detailed).yearly.net,164700);
 const overpaid=structuredClone(source);overpaid.payments.find(p=>overpaid.charges.find(c=>c.id===p.chargeId)?.kind==='fees')!.amount+=10000;const capped=automateRental(overpaid,'2026-11-29');assert.equal(capped.expenses.find(e=>e.autoFee)?.amount,110000);assert.equal(report(capped).yearly.reservedFees,10000);assert.equal(report(capped).yearly.net,164700);
 assert.deepEqual(automateRental(detailed,'2026-11-29'),detailed);
});
test('unspent reimbursements never inflate clean income; known unpaid bills are not silently marked paid',()=>{
 const source=historicalPayments(fixture(),uuid(1),'2026-10','2026-10',10,'2026-11-29');const r=automateRental({...source,autoFeesPaid:false},'2026-11-29');assert.equal(r.expenses.length,0);assert.equal(report(r).yearly.reservedFees,110000);assert.equal(report(r).yearly.net,164700);
 const unpaid=automateRental({...source,expenses:[{id:uuid(20),date:'2026-10-10',description:'Czynsz',kind:'coopRent',amount:110000,paid:false,renovationId:null}]},'2026-11-29');assert.equal(unpaid.expenses.length,1);assert.equal(unpaid.expenses[0].paid,false);assert.equal(report(unpaid).yearly.reservedFees,110000);assert.equal(report(unpaid).yearly.costs,0);
 const months=report(unpaid).months;assert.equal(months.reduce((sum,m)=>sum+(m.net??0),0),report(unpaid).yearly.net);
});
test('monthly dues are automatic and idempotent; standing costs exist during renovation without a tenant',()=>{
 const nov=automateRental(fixture(),'2026-11-30');assert.equal(nov.charges.length,2);const dec=automateRental(nov,'2026-12-01');assert.equal(dec.charges.length,4);assert.deepEqual(automateRental(dec,'2026-12-01'),dec);
 const empty=emptyRental();empty.name='Karola Miarki 3 m. 17';empty.status='renovation';empty.recurringCosts=[{id:uuid(50),name:'Spółdzielnia',kind:'coopRent',amount:110000,from:'2026-12',to:'',dueDay:10,coveredByFees:true}];const miarki=automateRental(empty,'2026-12-01');assert.equal(miarki.charges.length,0);assert.equal(miarki.expenses.length,1);assert.equal(miarki.expenses[0].paid,false);assert.equal(miarki.expenses[0].amount,110000);assert.equal(miarki.expenses[0].settlementPeriod,'2026-12');assert.deepEqual(automateRental(miarki,'2026-12-01'),miarki);parseRental(miarki);
});
test('after10 overdue status is based on actual payments; promises remain promises until payment',()=>{
 const r=automateRental(fixture(),'2026-11-11');assert(monthlyPaymentStatus(r,'2026-11','2026-11-11').overdue);r.charges=r.charges.map(c=>({...c,paymentStatus:'promised',expectedDate:'2026-11-15'}));assert.equal(monthlyPaymentStatus(r,'2026-11','2026-11-11').expected,'2026-11-15');assert.equal(monthlyPaymentStatus(r,'2026-11','2026-11-11').remaining,290000);
 r.payments=r.charges.map((c,i)=>({id:uuid(70+i),chargeId:c.id,date:'2026-11-12',amount:c.amount,notes:''}));assert.equal(monthlyPaymentStatus(r,'2026-11','2026-11-11').remaining,290000);assert.equal(monthlyPaymentStatus(r,'2026-11','2026-11-12').remaining,0);
});
