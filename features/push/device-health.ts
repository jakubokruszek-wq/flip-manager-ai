import "server-only";
import { createECDH } from "node:crypto";
import webpush from "web-push";

export type PushFailureCode = "CONFIG_MISSING" | "CONFIG_INVALID" | "KEY_PAIR_MISMATCH" | "SUBSCRIPTION_EXPIRED" | "CREDENTIALS_REJECTED" | "PAYLOAD_REJECTED" | "NETWORK_FAILURE" | "PROVIDER_FAILURE";
export class DevicePushError extends Error {
  constructor(readonly code: PushFailureCode, readonly status: number | null = null, readonly field?: string) { super(code); }
  get statusCode() { return this.status ?? 0; }
}
export function vapidConfiguration() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) throw new DevicePushError("CONFIG_MISSING");
  try { webpush.setVapidDetails(subject, publicKey, privateKey); }
  catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    throw new DevicePushError("CONFIG_INVALID",null,message.includes("subject") ? "subject" : message.includes("public") ? "public_key" : message.includes("private") ? "private_key" : "unknown");
  }
  try {
    const pair = createECDH("prime256v1");
    pair.setPrivateKey(Buffer.from(privateKey,"base64url"));
    if (pair.getPublicKey().toString("base64url") !== publicKey.replace(/=+$/,"")) throw new DevicePushError("KEY_PAIR_MISMATCH");
  } catch (error) { if (error instanceof DevicePushError) throw error; throw new DevicePushError("CONFIG_INVALID"); }
  return { publicKey, privateKey, subject };
}
export function pushConfigurationHealth() {
  try { vapidConfiguration(); return {ready:true,code:"READY"}; }
  catch(error) { return {ready:false,code:error instanceof DevicePushError?error.code:"CONFIG_INVALID",...(error instanceof DevicePushError&&error.field?{field:error.field}:{})}; }
}
export function pushFailure(error: unknown): DevicePushError {
  if (error instanceof DevicePushError) return error;
  const status = error && typeof error === "object" && "statusCode" in error ? Number(error.statusCode)||null : null;
  if (status===404 || status===410) return new DevicePushError("SUBSCRIPTION_EXPIRED",status);
  if (status===401 || status===403) return new DevicePushError("CREDENTIALS_REJECTED",status);
  if (status===400 || status===413) return new DevicePushError("PAYLOAD_REJECTED",status);
  if (!status) return new DevicePushError("NETWORK_FAILURE");
  return new DevicePushError("PROVIDER_FAILURE",status);
}
export function pushFailureMessage(code:PushFailureCode) {
  if(code==="SUBSCRIPTION_EXPIRED") return "Połączenie push z tym urządzeniem wygasło. Odnów je i ponów test.";
  if(code==="CREDENTIALS_REJECTED") return "Operator push odrzucił uwierzytelnienie urządzenia. Połączenie wymaga sprawdzenia lub odnowienia.";
  if(code==="CONFIG_MISSING" || code==="CONFIG_INVALID" || code==="KEY_PAIR_MISMATCH") return "Konfiguracja push na serwerze jest nieprawidłowa. To nie jest błąd zgody w telefonie.";
  if(code==="NETWORK_FAILURE") return "Serwer nie połączył się z operatorem push. Spróbuj ponownie za chwilę.";
  return "Operator push nie przyjął wiadomości. Spróbuj ponownie za chwilę.";
}
