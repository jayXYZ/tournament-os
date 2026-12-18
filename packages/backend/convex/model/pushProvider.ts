import type { Infer } from "convex/values";
import type { preview } from "../pushValues";
import type { outcome } from "../outboxValues";
import { env } from "../_generated/server";

type Result = {
  response: Infer<typeof outcome>;
  providerRef?: string;
  invalid?: boolean;
  retryAfterMs?: number;
  retryIndividually?: boolean;
};
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}
async function post(method: "send" | "getReceipts", body: unknown) {
  if (!env.EXPO_ACCESS_TOKEN) throw new Error("Push is not configured");
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 8000);
  try {
    const response = await fetch("https://exp.host/--/api/v2/push/" + method, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.EXPO_ACCESS_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: abort.signal,
      redirect: "error",
    });
    return {
      status: response.status,
      retry: response.headers.get("Retry-After"),
      data: response.ok ? object(await response.json()).data : null,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function message(token: string, alert: Infer<typeof preview>) {
  return {
    to: token,
    title: "Paper Pairings",
    body: alert.body,
    data: { reference: alert.reference },
    channelId: "tournaments",
    priority: "high",
    expiration: Math.floor(alert.expiresAt / 1000),
    sound: "default",
  };
}

// Expo offers no idempotent retry. Only an explicit rejection is safe.
// Never return provider error text (which can include the raw token).
export async function send(
  token: string,
  alert: Infer<typeof preview>,
): Promise<Result> {
  const [result] = await sendBatch([message(token, alert)]);
  return result;
}

export async function sendBatch(
  messages: ReturnType<typeof message>[],
): Promise<Result[]> {
  if (!messages.length) return [];
  const all = (result: Result) => messages.map(() => result);
  try {
    const { status, retry, data } = await post("send", messages);
    if (status === 429) {
      const delay =
        retry && !/^\d+$/.test(retry)
          ? Date.parse(retry) - Date.now()
          : Number(retry) * 1000;
      return all({
        response: "temporary",
        retryAfterMs: Number.isFinite(delay) ? Math.max(0, delay) : 60000,
      });
    }
    // Expo can reject the entire request for a mix of projects or an
    // oversized payload. Isolate recipients on the normal bounded retry.
    if (messages.length > 1 && (status === 400 || status === 413))
      return all({ response: "temporary", retryIndividually: true });
    if ([400, 401, 403, 413].includes(status))
      return all({ response: "permanent" });
    // Expo tickets are positional. Never associate a partial response with
    // the wrong installation, even when a returned ticket looks valid.
    if (Array.isArray(data) && data.length === messages.length)
      return data.map(ticketResult);
  } catch {
    /* The provider may already have accepted the request. */
  }
  return all({ response: "uncertain" });
}

function ticketResult(value: unknown): Result {
  const ticket = object(value);
  if (
    ticket.status === "ok" &&
    typeof ticket.id === "string" &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(ticket.id)
  )
    return { response: "accepted", providerRef: ticket.id };
  if (ticket.status === "error") {
    const reason = object(ticket.details).error;
    if (reason === "MessageRateExceeded") return { response: "temporary" };
    return {
      response: "permanent",
      invalid: reason === "DeviceNotRegistered",
    };
  }
  return { response: "uncertain" };
}

export async function receipt(ref: string) {
  try {
    const { data } = await post("getReceipts", { ids: [ref] });
    const entry = object(object(data)[ref]);
    if (entry.status === "ok") return { confirmation: "confirmed" as const };
    if (entry.status === "error")
      return {
        confirmation: "undeliverable" as const,
        invalid: object(entry.details).error === "DeviceNotRegistered",
      };
  } catch {
    /* Polling is safe to repeat. */
  }
  return null;
}
