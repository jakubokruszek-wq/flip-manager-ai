import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

export type GatewayCredentials = { login: string; password: string; signingKey: string };
export type GatewayDevice = { id: string; name: string; deletedAt?: string | null; lastSeen?: string };
export type GatewayState = { id: string; state: string; recipients?: { state: string; error?: string | null }[] };
const BASE = "https://api.sms-gate.app/3rdparty/v1";

export class GatewayError extends Error {
  readonly status: number;
  constructor(status: number) { super("SMS_GATEWAY_ERROR"); this.status=status; }
}

export async function gateway<T>(credentials: GatewayCredentials, path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000),
    headers: { Authorization: `Basic ${Buffer.from(`${credentials.login}:${credentials.password}`).toString("base64")}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) { await response.body?.cancel(); throw new GatewayError(response.status); }
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

// Matches SMSGate's documented Android PayloadSingingPlugin wire format.
export function verifyWebhook(raw: string, timestamp: string | null, signature: string | null, key: string, now = Date.now()): boolean {
  if (!timestamp || !/^\d{10}$/.test(timestamp) || !signature || !/^[a-f\d]{64}$/i.test(signature)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", key).update(raw + timestamp).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function deliveryStatus(state: GatewayState): string {
  const states = (state.recipients?.length ? state.recipients.map(x => x.state) : [state.state]).map(x => String(x).toLowerCase());
  if (states.every(x => x === "delivered")) return "delivered";
  if (states.some(x => x === "failed" || x === "cancelled")) return "failed";
  if (states.every(x => x === "sent" || x === "delivered")) return "sent";
  return "queued";
}

// Only fixed codes leave the server; provider error strings may contain personal data.
export function failureCode(state: GatewayState): string | null {
  if(deliveryStatus(state)!=="failed")return null;
  const errors=(state.recipients??[]).map(r=>r.error??"").join(" ");
  if(/android\.permission\.SEND_SMS|permission.*SEND_SMS/i.test(errors))return "SMS_PERMISSION";
  if(/TTL expired|expired|validity/i.test(errors))return "EXPIRED";
  if(/sim.*(not|unavailable|invalid)|invalid.*(sim|subscription)|no.*sim/i.test(errors))return "SIM_UNAVAILABLE";
  if(/no.service|radio.off|network.*unavailable/i.test(errors))return "NO_SERVICE";
  return "DEVICE_FAILURE";
}
