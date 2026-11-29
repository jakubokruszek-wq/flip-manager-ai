import assert from 'node:assert/strict';
import test from 'node:test';
import {amount,chargeBalance,emptyRental,monthCharges,parseRental,rentalTotals,rentalStatus} from './model.ts';
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const fixture=()=>({...emptyRental(),name:'Mieszkanie 1',purchasePrice:30000000,purchaseDate:'2025-01-01',leases:[{id:id(1),tenant:'Najemca',contact:'',start:'2026-01-01',end:'',rent:250000,fees:60000,dueDay:10,deposit:300000,notes:''}]});
test('rental accounting separates investment, rental cash flow, pass-through fees, deposits and partial arrears',()=>{
 const r=fixture();r.charges=monthCharges(r,id(1),'2026-11');const rent=r.charges.find(c=>c.kind==='rent')!,fees=r.charges.find(c=>c.kind==='fees')!;
 r.payments=[{id:id(2),chargeId:rent.id,date:'2026-11-10',amount:100000,notes:''},{id:id(3),chargeId:fees.id,date:'2026-11-11',amount:60000,notes:''}];
 r.expenses=[{id:id(4),date:'2026-11-02',description:'Remont',amount:2000000,kind:'renovation',paid:true,renovationId:null},{id:id(5),date:'2026-11-03',description:'Administracja',amount:60000,kind:'operating',paid:true,renovationId:null},{id:id(6),date:'2026-11-03',description:'Niezapłacone',amount:50000,kind:'operating',paid:false,renovationId:null}];
 r.deposits=[{id:id(7),leaseId:id(1),date:'2026-11-01',kind:'in',amount:300000,notes:''}];
 assert.equal(rentalStatus(r,'2026-11-29'),'occupied');assert.equal(rentalStatus({...r,leases:[{...r.leases[0],end:'2026-10-31'}]},'2026-11-29'),'vacant');const valid=parseRental(r),t=rentalTotals(valid,'2026-11','2026-11-29');assert.equal(t.invested,32000000);assert.equal(t.rent,100000);assert.equal(t.fees,60000);assert.equal(t.cash,100000);assert.equal(t.deposits,300000);assert.equal(t.arrears,150000);assert.equal(t.unpaidExpenses,50000);assert.equal(chargeBalance(valid,rent,'2026-11-29').remaining,150000);
 valid.payments.push({id:id(8),chargeId:rent.id,date:'2026-11-28',amount:160000,notes:''});assert.equal(chargeBalance(valid,rent,'2026-11-29').credit,10000);assert.equal(rentalTotals(valid,'2026-11','2026-11-29').arrears,0);
 assert.equal(monthCharges(valid,id(1),'2026-11').length,0);assert.equal(monthCharges(valid,id(1),'2026-12').length,2);
});
test('validation rejects overlapping tenants, negative money, dangling payment references and excessive deposit refunds',()=>{
 const r=fixture();assert.equal(amount('1 234,56'),123456);assert.throws(()=>amount('-2'));assert.throws(()=>amount('1.111'));
 assert.throws(()=>parseRental({...r,leases:[...r.leases,{...r.leases[0],id:id(9),start:'2026-03-01'}]}),/nachodzić/);
 assert.throws(()=>parseRental({...r,payments:[{id:id(2),chargeId:id(99),date:'2026-11-01',amount:1,notes:''}]}),/nieistniejącego/);
 assert.throws(()=>parseRental({...r,purchasePrice:-1}));
 assert.throws(()=>parseRental({...r,deposits:[{id:id(3),leaseId:id(1),date:'2026-11-01',kind:'out',amount:100,notes:''}]}),/kaucji/);
 assert.throws(()=>parseRental({...r,purchaseDate:'2026-02-30'}));
 assert.equal(rentalTotals({...r,purchasePrice:null},'2026-11','2026-11-29').invested,null);
});
