import { describe, expect, it } from 'vitest';
import { formatTtlWarning } from './ttlWarning';

describe('formatTtlWarning', () => {
  it('returns actionable impact and wallet transaction guidance for positive days remaining', () => {
    const warning = formatTtlWarning(7);

    expect(warning.title).toBe('Subscription storage expires in 7 days');
    expect(warning.message).toContain('on-chain storage expires');
    expect(warning.message).toContain('future payments will fail');
    expect(warning.nextAction).toContain('Sign an authorized payment transaction');
    expect(warning.nextAction).toContain('wallet');
  });

  it('uses singular day label when 1 day remains', () => {
    const warning = formatTtlWarning(1);

    expect(warning.title).toBe('Subscription storage expires in 1 day');
  });

  it('handles zero or negative days remaining as expired or expiring today', () => {
    for (const days of [0, -3]) {
      const warning = formatTtlWarning(days);
      expect(warning.title).toBe('Subscription storage expired or expiring today');
      expect(warning.nextAction).toContain('subscribe transaction in your wallet');
    }
  });

  it('handles missing or non-finite values safely without throwing', () => {
    for (const invalid of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY]) {
      const warning = formatTtlWarning(invalid);
      expect(warning.title).toBe('Subscription storage at risk of expiry');
      expect(warning.nextAction).toContain('authorized payment or re-subscribe transaction');
    }
  });
});
