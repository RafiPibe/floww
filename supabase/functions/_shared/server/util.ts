// Small helpers shared by the handler modules.
import type { HandlerResult, ServerError } from './types.ts';

export const fail = (error: ServerError): HandlerResult<never> => ({ ok: false, error });

/** The body as a plain object, or null for anything else (arrays included). */
export function asRecord(body: unknown): Record<string, unknown> | null {
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}
