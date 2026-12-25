export interface TtlWarningCopy {
  title: string;
  message: string;
  nextAction: string;
}

/**
 * Build a plain-language, actionable TTL risk warning for a subscription
 * storage entry. Never implies the UI can renew contract storage without an
 * authorized on-chain transaction.
 */
export function formatTtlWarning(daysRemaining?: number | null): TtlWarningCopy {
  if (typeof daysRemaining !== 'number' || !Number.isFinite(daysRemaining)) {
    return {
      title: 'Subscription storage at risk of expiry',
      message:
        'If this subscription storage entry expires, the on-chain record will be removed and scheduled payments will fail.',
      nextAction:
        'Sign and submit an authorized payment or re-subscribe transaction in your wallet to extend on-chain storage.',
    };
  }

  const wholeDays = Math.floor(daysRemaining);

  if (wholeDays <= 0) {
    return {
      title: 'Subscription storage expired or expiring today',
      message:
        'Once on-chain storage expires, the subscription record is removed and payments cannot be collected.',
      nextAction:
        'Check the contract state and sign a new subscribe transaction in your wallet if the subscription has expired.',
    };
  }

  const dayLabel = wholeDays === 1 ? '1 day' : `${wholeDays} days`;

  return {
    title: `Subscription storage expires in ${dayLabel}`,
    message:
      'If on-chain storage expires, the subscription record will be removed and future payments will fail.',
    nextAction:
      'Sign an authorized payment transaction (or re-subscribe) in your wallet to extend storage TTL on-chain.',
  };
}
