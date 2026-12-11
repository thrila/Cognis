// Sentinel errors shared by every layer. Services return them; controllers map them to
// HTTP status codes and MCP error codes. Each carries a stable code (SPEC.md Agent API).

export type ErrorCode =
  | "unauthorized"
  | "not_found"
  | "invalid_input"
  | "conflict"
  | "limit_reached"
  | "internal";

export interface AppError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly path?: string;
  readonly fix?: string;
}

export const appError = (code: ErrorCode, message: string, extra: { path?: string; fix?: string } = {}): AppError => ({
  code,
  message,
  ...extra,
});

export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = <T>(error: AppError): Result<T> => ({ ok: false, error });
