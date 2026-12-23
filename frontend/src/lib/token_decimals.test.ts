import { formatGroupedTokenAmount } from './token_decimals';

describe('formatGroupedTokenAmount', () => {
  it('groups large whole units while preserving exact fractional digits', () => {
    expect(formatGroupedTokenAmount(12345678901234567n, 7)).toBe('1,234,567,890.1234567');
  });
});
