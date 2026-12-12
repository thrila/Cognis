// MN-WEB-2: the API key stays in memory for the session, with sessionStorage as the only
// persisted copy. Never localStorage, never the bundle, never a source map.

const STORAGE_KEY = 'cognis.apiKey';
const KEY_PATTERN = /^cg_[0-9a-f]{48}$/;

export const isApiKey = (value: unknown): value is string => typeof value === 'string' && KEY_PATTERN.test(value);

export function readSessionKey(): string | null {
  try {
    const value = sessionStorage.getItem(STORAGE_KEY);
    return isApiKey(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeSessionKey(key: string | null): void {
  try {
    if (key === null) {
      sessionStorage.removeItem(STORAGE_KEY);
      return;
    }
    if (isApiKey(key)) sessionStorage.setItem(STORAGE_KEY, key);
  } catch {
    // Storage can be unavailable in private modes; the in-memory copy still works.
  }
}

export const maskKey = (key: string): string => `${key.slice(0, 6)}…${key.slice(-6)}`;
