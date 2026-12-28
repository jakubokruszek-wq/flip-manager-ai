import test from "node:test";
import assert from "node:assert/strict";
import { assessCondition } from "./condition-report.ts";

test("Polish condition evidence distinguishes needs from completed work",()=>{
 for(const [s,i] of [["Mieszkanie wymaga generalnego remontu",0],["Gotowe do remontu",1],["Do odświeżenia",2],["Lokal po kapitalnym remoncie",3],["Nie wymaga remontu",-1],["Blok po remoncie",-1],["Łazienka do remontu",-1],["Po remoncie dachu",-1],["Kupie mieszkanie do remontu",-1],["", -1]] as const)assert.equal(assessCondition(s).index,i,s);
});
test("OCR provides attributed evidence, conflicts remain unresolved",()=>{
 const a=assessCondition("Instalacja elektryczna do wymiany.","MIESZKANIE DO\nREMONTU");
 assert.equal(a.index,1);assert.equal(a.evidence[0].source,"OCR");assert.equal(a.risks.length,1);
 assert.equal(assessCondition("Mieszkanie po remoncie","Lokal do remontu").conflict,true);
 assert.equal(assessCondition("Bez wilgoci. Brak KW.").risks.length,1);
});

test("partial and building works are not evidence of a complete renovation",()=>{
  assert.equal(assessCondition("Mieszkanie w bloku. Klatka po remoncie.").index,-1);
  assert.equal(assessCondition("Mieszkanie po remoncie łazienki").index,-1);
  assert.equal(assessCondition("Mieszkanie po remoncie, kuchnia do remontu").risks.length,1);
});
