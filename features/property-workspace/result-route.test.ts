import test,{mock} from 'node:test';import assert from 'node:assert/strict';
import {emptyWorkspace} from './model.ts';import {captureResultPlan} from './result-model.ts';
const base=emptyWorkspace();let previous:ReturnType<typeof emptyWorkspace>|null=null,saved:ReturnType<typeof emptyWorkspace>|null=null;
class AuthError extends Error{}
mock.module('@/features/auth/operator',{namedExports:{OperatorAuthorizationError:AuthError,requireOperator:async()=>({id:'owner'}),operatorAuthorizationResponse:()=>new Response(null,{status:401})}});
mock.module('@/features/property-workspace/server',{namedExports:{readWorkspace:async()=>({}),workspaceAccess:async()=>({operator:{id:'owner'},workspace:previous?{data:previous}:null,db:{rpc:async(_name:string,body:{p_data:typeof base})=>{saved=body.p_data;return{data:2,error:null};}}})}});
const {PUT}=await import('../../app/api/properties/[id]/workspace/route.ts');
async function put(data:typeof base){return PUT(new Request('https://app.test',{method:'PUT',body:JSON.stringify({version:1,data})}),{params:Promise.resolve({id:'10000000-0000-4000-8000-000000000001'})});}
test('acquisition saves the comparison plan without overwriting an already captured baseline on future edits',async()=>{const acquired={...base,stage:'acquired' as const,purchasePrice:30000000,purchaseDate:'2026-01-01',offerPrice:29000000,expectedSalePrice:40000000};assert.equal((await put(acquired)).status,200);assert.equal(saved!.resultPlan?.salePrice,40000000);previous=saved!;const original=previous.resultPlan;assert.equal((await put({...acquired,expectedSalePrice:50000000,resultPlan:captureResultPlan({...acquired,expectedSalePrice:50000000})})).status,200);assert.deepEqual(saved!.resultPlan,original);});
