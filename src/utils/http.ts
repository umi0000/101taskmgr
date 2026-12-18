import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import * as v from 'valibot';

export class AppError extends Error {
  public readonly status: ContentfulStatusCode;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function ok<T>(
  c: Context,
  data: T,
  status: ContentfulStatusCode = 200,
  meta?: Record<string, unknown>,
) {
  if (meta) {
    return c.json({ ok: true, data, meta }, status);
  }
  return c.json({ ok: true, data }, status);
}

export function fail(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
  details?: unknown,
) {
  const error: Record<string, unknown> = { code, message };
  if (details !== undefined) {
    error.details = details;
  }
  return c.json({ ok: false, error }, status);
}

export async function parseJsonBody<TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>(
  c: Context,
  schema: TSchema,
): Promise<v.InferOutput<TSchema>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError(400, 'INVALID_JSON', '请求体必须是合法的 JSON 格式');
  }

  const parsed = v.safeParse(schema, raw);
  if (!parsed.success) {
    const issues = parsed.issues.map((issue) => ({
      path: issue.path?.map((p) => String(p.key)).join('.') || '',
      message: issue.message,
    }));
    throw new AppError(400, 'VALIDATION_ERROR', '请求参数校验失败', issues);
  }
  return parsed.output;
}

export function parseQuery<TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>(
  c: Context,
  schema: TSchema,
): v.InferOutput<TSchema> {
  const raw = c.req.query();
  const parsed = v.safeParse(schema, raw);
  if (!parsed.success) {
    const issues = parsed.issues.map((issue) => ({
      path: issue.path?.map((p) => String(p.key)).join('.') || '',
      message: issue.message,
    }));
    throw new AppError(400, 'VALIDATION_ERROR', '查询参数校验失败', issues);
  }
  return parsed.output;
}

export interface CursorPayload {
  ts: number;
  id: string;
}

export function encodeCursor(ts: number, id: string): string {
  const json = JSON.stringify({ ts, id });
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeCursor(cursor: string): CursorPayload {
  try {
    const padded = cursor.replace(/-/g, '+').replace(/_/g, '/') +
      '='.repeat((4 - (cursor.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<CursorPayload>;
    if (typeof parsed.ts !== 'number' || !Number.isFinite(parsed.ts) || typeof parsed.id !== 'string' || !parsed.id) {
      throw new Error('Invalid cursor fields');
    }
    return { ts: parsed.ts, id: parsed.id };
  } catch {
    throw new AppError(400, 'INVALID_CURSOR', '分页游标 cursor 无效');
  }
}

export function parseLimit(raw: string | undefined, defaultLimit = 20, maxLimit = 100): number {
  if (!raw) return defaultLimit;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new AppError(400, 'VALIDATION_ERROR', 'limit 必须是大于 0 的整数');
  }
  return Math.min(n, maxLimit);
}
