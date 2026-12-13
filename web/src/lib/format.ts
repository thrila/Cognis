// Display formatting for amounts that arrive as decimal strings of minor units. Arithmetic
// stays in bigint; only the final, already-rounded string becomes a number for chart axes.

const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const INTEGER = /^-?\d+$/;

export const groupDigits = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const toBigInt = (value: string | bigint): bigint | null => {
  if (typeof value === 'bigint') return value;
  if (!INTEGER.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
};

export const parseMinorUnits = (value: string | bigint): bigint | null => toBigInt(value);

/** Parse a decimal string such as "184.32" into integer minor units, without floating point. */
export function parseDecimalToMinor(value: string, decimals: number): bigint | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  if (!DECIMAL.test(value)) return null;
  const negative = value.startsWith('-');
  const body = negative ? value.slice(1) : value;
  const [whole = '0', fraction = ''] = body.split('.');
  if (fraction.length > decimals) {
    // Truncate rather than round: this is a display path, and the source strings already
    // carry the precision the API chose to publish.
    const kept = fraction.slice(0, decimals);
    const digits = `${whole}${kept.padEnd(decimals, '0')}`;
    const parsed = BigInt(digits === '' ? '0' : digits);
    return negative ? -parsed : parsed;
  }
  const digits = `${whole}${fraction.padEnd(decimals, '0')}`;
  const parsed = BigInt(digits === '' ? '0' : digits);
  return negative ? -parsed : parsed;
}

export interface AmountOptions {
  /** Fraction digits to show. Defaults to the token's decimals, capped at 6. */
  readonly display?: number;
  /** Keep trailing zeros. Money uses true; token balances use false. */
  readonly fixed?: boolean;
}

/**
 * Format integer minor units as a grouped decimal string.
 * Rounding is half-up in bigint, so a total above 2^53 never loses a unit here.
 */
export function formatAmount(value: string | bigint, decimals: number, options: AmountOptions = {}): string {
  const amount = toBigInt(value);
  if (amount === null || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) return '—';
  const display = Math.max(0, Math.min(options.display ?? Math.min(decimals, 6), decimals));
  const fixed = options.fixed ?? false;
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;

  const factor = 10n ** BigInt(decimals - display);
  const rounded = factor === 0n ? absolute : (absolute + factor / 2n) / factor;
  const digits = rounded.toString().padStart(display + 1, '0');
  const whole = display === 0 ? digits : digits.slice(0, -display);
  const fraction = display === 0 ? '' : digits.slice(-display);
  const kept = fixed ? fraction : fraction.replace(/0+$/, '');
  const body = kept === '' ? groupDigits(whole) : `${groupDigits(whole)}.${kept}`;
  return negative && rounded !== 0n ? `-${body}` : body;
}

export const formatUsd = (value: string | bigint, decimals = 6, display = 2): string => {
  const text = formatAmount(value, decimals, { display, fixed: true });
  return text.startsWith('-') ? `-$${text.slice(1)}` : `$${text}`;
};

/** A decimal string already in US dollars, for fixtures and API display fields. */
export const formatUsdText = (value: string, display = 2): string => {
  const minor = parseDecimalToMinor(value, 6);
  return minor === null ? '—' : formatUsd(minor, 6, display);
};

export const formatToken = (value: string | bigint, decimals: number, display = 4): string => formatAmount(value, decimals, { display, fixed: false });

export interface SignedPercent {
  readonly text: string;
  readonly direction: 'up' | 'down' | 'flat';
  readonly tone: 'gain' | 'loss' | 'muted';
}

/** Basis points to a signed percentage with the arrow the UI spec requires. */
export function formatSignedBps(bps: number): SignedPercent {
  if (!Number.isFinite(bps)) return { text: '—', direction: 'flat', tone: 'muted' };
  const rounded = Math.round(bps) / 100;
  const direction = rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat';
  const arrow = direction === 'up' ? '↑' : direction === 'down' ? '↓' : '→';
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
  const text = `${sign}${Math.abs(rounded).toFixed(1)}% ${arrow}`;
  const tone = direction === 'up' ? 'gain' : direction === 'down' ? 'loss' : 'muted';
  return { text, direction, tone };
}

/** A signed change in whole US dollars, for report tiles. */
export function formatSignedUsd(value: string | bigint, decimals = 6): SignedPercent {
  const amount = toBigInt(value);
  if (amount === null) return { text: '—', direction: 'flat', tone: 'muted' };
  const direction = amount > 0n ? 'up' : amount < 0n ? 'down' : 'flat';
  const arrow = direction === 'up' ? '↑' : direction === 'down' ? '↓' : '→';
  const sign = amount > 0n ? '+' : amount < 0n ? '−' : '';
  const absolute = amount < 0n ? -amount : amount;
  const text = `${sign}$${formatAmount(absolute, decimals, { display: 2, fixed: true })} ${arrow}`;
  const tone = direction === 'up' ? 'gain' : direction === 'down' ? 'loss' : 'muted';
  return { text, direction, tone };
}
