import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatAmount, formatSignedBps, formatSignedUsd, formatUsd, formatUsdText, parseDecimalToMinor } from './format';

describe('formatAmount', () => {
  it('formats money with two fixed decimals and a sign before the currency symbol', () => {
    expect(formatUsd('10000000', 6)).toBe('$10.00');
    expect(formatUsd('-1500000', 6)).toBe('-$1.50');
    expect(formatUsd('0', 6)).toBe('$0.00');
    expect(formatUsd('123456789012345678901234567890', 6)).toBe('$123,456,789,012,345,678,901,234.57');
  });

  it('rounds half-up in bigint, including above 2^53', () => {
    expect(formatUsd('999999', 6)).toBe('$1.00');
    expect(formatUsd('9000000000000000000000000001', 6)).toBe('$9,000,000,000,000,000,000,000.00');
  });

  it('trims token dust only when fixed is false', () => {
    expect(formatAmount('1500000', 6, { display: 6 })).toBe('1.5');
    expect(formatAmount('1500000', 6, { display: 6, fixed: true })).toBe('1.500000');
  });

  it('parses decimal display strings without floating point', () => {
    expect(parseDecimalToMinor('184.32', 6)).toBe(184_320_000n);
    expect(parseDecimalToMinor('-0.000001', 6)).toBe(-1n);
    expect(parseDecimalToMinor('1.23456789', 6)).toBe(1_234_567n);
    expect(parseDecimalToMinor('nope', 6)).toBeNull();
    expect(formatUsdText('684200.00')).toBe('$684,200.00');
  });
});

describe('formatSignedBps', () => {
  it('always carries a sign and an arrow, so colour is not the only cue', () => {
    expect(formatSignedBps(840)).toEqual({ text: '+8.4% ↑', direction: 'up', tone: 'gain' });
    expect(formatSignedBps(-6150)).toEqual({ text: '−61.5% ↓', direction: 'down', tone: 'loss' });
    expect(formatSignedBps(0)).toEqual({ text: '0.0% →', direction: 'flat', tone: 'muted' });
  });
});

describe('formatSignedUsd', () => {
  it('keeps the sign and arrow on a report tile', () => {
    expect(formatSignedUsd('4200000').text).toBe('+$4.20 ↑');
    expect(formatSignedUsd('-61500000').text).toBe('−$61.50 ↓');
  });
});

// Property: for every exact amount and every valid display width, the shown value is within
// half a display unit of the exact value, the fraction has the requested width, and the sign
// survives unless the value rounds to zero.
describe('formatAmount property', () => {
  it('rounds in bigint and never loses more than half a display unit', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n }),
        fc.integer({ min: 0, max: 18 }),
        fc.integer({ min: 0, max: 18 }),
        (amount, decimals, requested) => {
          const display = Math.min(requested, decimals);
          const text = formatAmount(amount, decimals, { display, fixed: true });
          const negative = text.startsWith('-');
          const unsigned = negative ? text.slice(1) : text;
          const [whole = '0', fraction = ''] = unsigned.split('.');
          const reconstructed = BigInt(whole.replace(/,/g, '') + fraction) * 10n ** BigInt(decimals - display);
          const exact = amount < 0n ? -amount : amount;
          const half = 10n ** BigInt(decimals - display) / 2n;
          const delta = reconstructed - exact;
          expect(fraction).toHaveLength(display);
          expect(delta <= half && delta >= -half).toBe(true);
          if (exact > half) expect(negative).toBe(amount < 0n);
          return true;
        },
      ),
      { numRuns: 2_000 },
    );
  });

  it('round-trips an amount formatted at full precision', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 24n), max: 10n ** 24n }),
        fc.integer({ min: 0, max: 18 }),
        (amount, decimals) => {
          const text = formatAmount(amount, decimals, { display: decimals, fixed: true }).replace(/,/g, '');
          return parseDecimalToMinor(text, decimals) === amount;
        },
      ),
      { numRuns: 1_000 },
    );
  });
});
