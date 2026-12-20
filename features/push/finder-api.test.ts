import assert from "node:assert/strict";
import test, { mock } from "node:test";
mock.module("server-only",{defaultExport:{}});
class AuthError extends Error { constructor(readonly status: number){super("Denied");} }
class StoreError extends Error { constructor(readonly status: number,message: string){super(message);} }
let denied = 0;
const calls: unknown[][] = [];
mock.module("@/features/auth/operator",{namedExports:{requireOperator: async()=>{if(denied)throw new AuthError(denied);return {id:"trusted-owner"};},OperatorAuthorizationError:AuthError,operatorAuthorizationResponse:(e:AuthError)=>Response.json({error:"Denied"},{status:e.status})}});
mock.module("./finder-store.ts",{namedExports:{FinderPushError:StoreError,...Object.fromEntries(["finderPushStatus","saveFinderPush","disableFinderPush","testFinderPush"].map(name=>[name,async(...args:unknown[])=>{calls.push([name,...args]);return {ok:true};}]))}});
const { handleFinderPush } = await import("./finder-api.ts");
test("all per-device actions use authenticated identity and never payload ownership", async()=>{
 for(const action of ["status","save","disable","test"] as const){
  const response = await handleFinderPush(new Request("https://manager.invalid/api/push/finder",{method:"POST",body:JSON.stringify({userId:"attacker",endpoint:"own-endpoint",subscription:{endpoint:"own-endpoint"}})}),action);
  assert.equal(response.status,200); assert.equal(calls.at(-1)?.[1],"trusted-owner");
 }
 for(const status of [401,403]) { denied=status; const before=calls.length; assert.equal((await handleFinderPush(new Request("https://manager.invalid",{method:"POST",body:"{}"}),"test")).status,status); assert.equal(calls.length,before); }
 denied=0;
 for(const body of ["not-json","[]","null"]){assert.equal((await handleFinderPush(new Request("https://manager.invalid",{method:"POST",body}),"save")).status,400);}
 assert.equal((await handleFinderPush(new Request("https://manager.invalid",{method:"POST",body:"x".repeat(17000)}),"save")).status,413);
});
