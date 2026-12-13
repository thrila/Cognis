import type { z } from 'zod';
import { env } from './env';
import { EnvelopeSchema } from './schemas';

export type ApiResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly fix?: string | undefined;
      readonly path?: string | undefined;
    };

export interface RequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly body?: unknown;
  readonly key?: string | null;
  readonly signal?: AbortSignal;
}

const endpoint = (path: string): string => `${env.apiBase}${path}`;

const failure = (code: string, message: string, fix?: string): ApiResult<never> => ({ ok: false, code, message, fix });

const networkMessage = (error: unknown): string => (error instanceof Error ? error.message : 'network request failed');

export async function apiRequest<T>(path: string, schema: z.ZodType<T>, options: RequestOptions = {}): Promise<ApiResult<T>> {
  const headers = new Headers({ accept: 'application/json' });
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  if (options.key !== undefined && options.key !== null) headers.set('authorization', `Bearer ${options.key}`);

  let response: Response;
  try {
    response = await fetch(endpoint(path), {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (error) {
    return failure('network', `Could not reach the Cognis API. ${networkMessage(error)}`, 'Check the Worker is running, then retry.');
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return failure('invalid_response', `The API returned ${response.status} with a body that is not JSON.`, 'Retry; if it persists, check the Worker logs.');
  }

  const envelope = EnvelopeSchema.safeParse(json);
  if (!envelope.success) {
    return failure('invalid_response', `The API returned an unexpected body (${response.status}).`, 'Retry; if it persists, check the Worker logs.');
  }
  if (!envelope.data.ok) {
    return failure(envelope.data.error.code, envelope.data.error.message, envelope.data.error.fix);
  }

  const parsed = schema.safeParse(envelope.data.data);
  if (!parsed.success) {
    return failure('invalid_response', 'The API data does not match the expected shape.', 'Retry; the client and Worker may be on different versions.');
  }
  return { ok: true, value: parsed.data };
}

/** The guide is public plain text, not the JSON envelope. */
export async function apiText(path: string, signal?: AbortSignal): Promise<ApiResult<string>> {
  let response: Response;
  try {
    response = await fetch(endpoint(path), { headers: { accept: 'text/plain' }, ...(signal === undefined ? {} : { signal }) });
  } catch (error) {
    return failure('network', `Could not reach the Cognis API. ${networkMessage(error)}`, 'Check the Worker is running, then retry.');
  }
  if (!response.ok) return failure('http', `The API returned ${response.status}.`, 'Retry in a moment.');
  return { ok: true, value: await response.text() };
}
