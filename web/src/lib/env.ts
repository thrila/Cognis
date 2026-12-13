import { z } from 'zod';

// Vite exposes `import.meta.env` as an index signature. Parse the public value instead of
// trusting it, and fall back to the same origin when it is absent.
const Raw = z.object({
  apiBase: z.string().trim().catch(''),
});

const readEnv = (key: string): unknown => import.meta.env[key];

const raw = Raw.parse({
  apiBase: readEnv('VITE_API_BASE'),
});

const apiBase = raw.apiBase === '' ? '' : z.string().url().safeParse(raw.apiBase);

export const env = {
  apiBase: apiBase !== '' && apiBase.success ? apiBase.data.replace(/\/+$/, '') : '',
} as const;

