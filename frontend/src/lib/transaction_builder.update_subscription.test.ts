import { buildAndSubmitUpdateSubscription } from './transaction_builder';

const SUBSCRIBER = `G${'A'.repeat(55)}`;
const MERCHANT = `G${'B'.repeat(55)}`;
const CONTRACT_ID = `C${'A'.repeat(55)}`;
const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
const RPC_URL = 'https://rpc.example.test';

function submit(
  overrides: Partial<{
    subscriber: string;
    merchant: string;
    newAmount: bigint;
    newInterval: number;
  }> = {},
  publicKey = SUBSCRIBER,
) {
  return buildAndSubmitUpdateSubscription(
    {
      subscriber: SUBSCRIBER,
      merchant: MERCHANT,
      newAmount: 1n,
      newInterval: 86_400,
      ...overrides,
    },
    CONTRACT_ID,
    publicKey,
    NETWORK_PASSPHRASE,
    RPC_URL,
  );
}

describe('buildAndSubmitUpdateSubscription validation', () => {
  it('requires the subscriber wallet before making an RPC request', async () => {
    await expect(submit({}, MERCHANT)).rejects.toThrow(
      /connected wallet must be the subscriber/i,
    );
  });

  it('rejects an amount above the contract limit before making an RPC request', async () => {
    await expect(submit({ newAmount: 10n ** 18n + 1n })).rejects.toThrow(
      /no greater than 10\^18/i,
    );
  });

  it('rejects a zero amount and intervals outside contract bounds', async () => {
    await expect(submit({ newAmount: 0n })).rejects.toThrow(
      /positive integer/i,
    );
    await expect(submit({ newInterval: 86_399 })).rejects.toThrow(
      /interval must be between/i,
    );
    await expect(submit({ newInterval: 31_536_001 })).rejects.toThrow(
      /interval must be between/i,
    );
  });
});
