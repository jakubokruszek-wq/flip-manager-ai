import test,{mock} from "node:test";
import assert from "node:assert/strict";
import webpush from "web-push";
mock.module("server-only",{defaultExport:{}});
const {vapidConfiguration,pushConfigurationHealth,pushFailure,pushFailureMessage}=await import("./device-health.ts");
test("existing VAPID configuration: valid matching pair, whitespace, missing values and mismatch",()=>{
 const previous={...process.env};const pair=webpush.generateVAPIDKeys();const other=webpush.generateVAPIDKeys();
 try{
 process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY=` ${pair.publicKey}\n`;process.env.VAPID_PRIVATE_KEY=`${pair.privateKey}\n`;process.env.VAPID_SUBJECT="mailto:operator@example.test\n";
 assert.equal(vapidConfiguration().publicKey,pair.publicKey);assert.deepEqual(pushConfigurationHealth(),{ready:true,code:"READY"});
 process.env.VAPID_PRIVATE_KEY=other.privateKey;assert.deepEqual(pushConfigurationHealth(),{ready:false,code:"KEY_PAIR_MISMATCH"});
 process.env.VAPID_PRIVATE_KEY="invalid";assert.equal(pushConfigurationHealth().code,"CONFIG_INVALID");
 delete process.env.VAPID_PRIVATE_KEY;assert.deepEqual(pushConfigurationHealth(),{ready:false,code:"CONFIG_MISSING"});
 }finally{for(const key of ["NEXT_PUBLIC_VAPID_PUBLIC_KEY","VAPID_PRIVATE_KEY","VAPID_SUBJECT"]){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}
});
test("provider errors map to safe actionable diagnostics without exposing response bodies",()=>{
 for(const [status,code] of [[410,"SUBSCRIPTION_EXPIRED"],[403,"CREDENTIALS_REJECTED"],[400,"PAYLOAD_REJECTED"],[503,"PROVIDER_FAILURE"]] as const){const failure=pushFailure({statusCode:status,body:"private endpoint must not escape"});assert.equal(failure.code,code);assert.doesNotMatch(pushFailureMessage(code),/private endpoint/);}
 assert.equal(pushFailure(new Error("network secret detail")).code,"NETWORK_FAILURE");
});
