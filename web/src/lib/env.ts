import { z } from 'zod';

// Vite exposes `import.meta.env` as an index signature. Parse the two public values instead
// of trusting them, and fall back to a readable, accounts-disabled app when they are absent.
const Raw = z.object({
  privyAppId: z.string().trim().catch(''),
  apiBase: z.string().trim().catch(''),
});

const readEnv = (key: string): unknown => import.meta.env[key];

const raw = Raw.parse({
  privyAppId: readEnv('VITE_PRIVY_APP_ID'),
  apiBase: readEnv('VITE_API_BASE'),
});

const apiBase = raw.apiBase === '' ? '' : z.string().url().safeParse(raw.apiBase);

export const env = {
  privyAppId: raw.privyAppId,
  apiBase: apiBase !== '' && apiBase.success ? apiBase.data.replace(/\/+$/, '') : '',
} as const;

export const authConfigured = env.privyAppId !== '';
