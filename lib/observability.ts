import "server-only";
import { randomUUID } from "node:crypto";

export type ApiLogContext = {
  requestId: string;
  route: string;
  method: string;
  startedAt: number;
};

export type AuditEventMeta = {
  requestId?: string;
  storeId?: string;
  actorId?: string;
  targetId?: string;
  detail?: Record<string, unknown>;
};

const REQUEST_ID_RE = /^[a-zA-Z0-9._-]{8,64}$/;
const SENSITIVE_KEY_RE =
  /(?:^body$|email|token|secret|password|authorization|cookie|raw_?body|api_?key|service_?role|database_?url|connection_?string|promptpay)/i;
const MAX_DEPTH = 4;

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) continue;
      if (SENSITIVE_KEY_RE.test(key)) {
        clean[key] = "[redacted]";
      } else {
        clean[key] = sanitizeValue(entry, depth + 1);
      }
    }
    return clean;
  }
  return String(value);
}

export function createRequestContext(req: Request | undefined, route: string): ApiLogContext {
  const inbound = req?.headers?.get("x-request-id")?.trim();
  const requestId = inbound && REQUEST_ID_RE.test(inbound) ? inbound : randomUUID();
  return {
    requestId,
    route,
    method: req?.method?.toUpperCase() || "GET",
    startedAt: Date.now(),
  };
}

export function logStructured(
  level: "info" | "warn" | "error",
  event: string,
  meta: Record<string, unknown> = {}
) {
  const sanitized = sanitizeValue(meta, 0) as Record<string, unknown>;
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...sanitized,
  });
  if (level === "error") console.error(payload);
  else if (level === "warn") console.warn(payload);
  else console.info(payload);
}

export function logAuditEvent(action: string, meta: AuditEventMeta = {}) {
  const payload: Record<string, unknown> = {};
  if (meta.requestId !== undefined) payload.requestId = meta.requestId;
  if (meta.storeId !== undefined) payload.storeId = meta.storeId;
  if (meta.actorId !== undefined) payload.actorId = meta.actorId;
  if (meta.targetId !== undefined) payload.targetId = meta.targetId;
  if (meta.detail !== undefined) payload.detail = meta.detail;
  logStructured("info", "audit." + action, payload);
}
