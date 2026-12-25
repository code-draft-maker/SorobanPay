import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SubscriptionSummary } from './SubscriptionSummary';

const baseProps = {
  merchantAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  tokenAddress: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
  amount: '100',
  interval: '86400',
  isValid: true,
};

describe('SubscriptionSummary', () => {
  it('renders schedule semantics, localized collection date, and selected time zone', () => {
    render(
      <SubscriptionSummary
        {...baseProps}
        timeZone="America/New_York"
        locale="en-US"
        referenceTimestamp="2026-01-15T12:00:00Z"
      />
    );

    expect(
      screen.getByText(/First payment collectible immediately after subscribing/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Subsequent payments are collectible every 1 day \(86,400 seconds\)/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Next scheduled collection:/i)).toBeInTheDocument();
    expect(screen.getByText('America/New_York')).toBeInTheDocument();
    expect(screen.getByText(/Jan 16, 2026/i)).toBeInTheDocument();
  });

  it('handles daylight-saving spring-forward boundary in the selected time zone', () => {
    // 2026-03-08 06:30 UTC (01:30 EST) + 3600s = 07:30 UTC (03:30 EDT)
    render(
      <SubscriptionSummary
        {...baseProps}
        interval="3600"
        timeZone="America/New_York"
        locale="en-US"
        referenceTimestamp="2026-03-08T06:30:00Z"
      />
    );

    expect(screen.getByText(/Mar 8, 2026.*EDT/i)).toBeInTheDocument();
    expect(screen.getByText('America/New_York')).toBeInTheDocument();
  });

  it('handles daylight-saving fall-back boundary in the selected time zone', () => {
    // 2026-11-01 05:30 UTC (01:30 EDT) + 3600s = 06:30 UTC (01:30 EST)
    render(
      <SubscriptionSummary
        {...baseProps}
        interval="3600"
        timeZone="America/New_York"
        locale="en-US"
        referenceTimestamp="2026-11-01T05:30:00Z"
      />
    );

    expect(screen.getByText(/Nov 1, 2026.*EST/i)).toBeInTheDocument();
    expect(screen.getByText('America/New_York')).toBeInTheDocument();
  });

  it('omits the collection preview when referenceTimestamp is invalid', () => {
    render(
      <SubscriptionSummary
        {...baseProps}
        timeZone="America/New_York"
        referenceTimestamp="not-a-valid-date"
      />
    );

    expect(screen.queryByText(/Next scheduled collection:/i)).not.toBeInTheDocument();
  });

  it('falls back safely when an invalid timeZone is provided', () => {
    render(
      <SubscriptionSummary
        {...baseProps}
        timeZone="Invalid/Timezone"
        locale="en-US"
        referenceTimestamp="2026-01-15T12:00:00Z"
      />
    );

    expect(screen.getByText(/Next scheduled collection:/i)).toBeInTheDocument();
    expect(screen.getByText(/Time zone:/i)).toBeInTheDocument();
  });
});
