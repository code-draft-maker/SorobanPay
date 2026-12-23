import { getSubscriptionStatus, type SubscriptionEntry } from './SubscriptionHistory';

const entry: SubscriptionEntry = { subscriber: 'Gsubscriber', data: {
  token: 'Ctoken', amount: 100n, interval: 86_400, next_payment: 1000,
  is_paused: false, grace_period: 100, overdue_since: 100n, payment_nonce: 0,
  paused_until: null,
} };

describe('subscription grace status', () => {
  it('distinguishes grace period from expiry at the exact boundary', () => {
    expect(getSubscriptionStatus(entry, 199).status).toBe('grace-period');
    expect(getSubscriptionStatus(entry, 200).status).toBe('expired');
  });
});
