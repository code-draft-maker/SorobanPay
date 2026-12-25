import { render, screen } from '@testing-library/react';
import { TransactionTimeline } from './TransactionTimeline';

jest.mock('framer-motion', () => {
  const React = require('react');
  return {
    motion: {
      div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
        <div {...props}>{children}</div>
      ),
    },
    useReducedMotion: jest.fn(() => true),
  };
});

describe('TransactionTimeline', () => {
  it('renders steps in order with readable status text, timestamps, and explorer link', () => {
    render(
      <TransactionTimeline
        txHash="abc123def456"
        confirmedAt="2026-01-15T12:00:10.000Z"
        networkName="Testnet"
      />
    );

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent('Transaction signed in Freighter');
    expect(items[1]).toHaveTextContent('Submitted to Stellar RPC');
    expect(items[2]).toHaveTextContent('Included in ledger');
    expect(items[3]).toHaveTextContent('Subscription active');

    // Status is conveyed via text, not color alone
    expect(screen.getAllByText('Completed')).toHaveLength(4);

    // Timestamps are rendered for each step
    expect(screen.getAllByLabelText(/Step time:/i)).toHaveLength(4);

    // Explorer link points to testnet
    const link = screen.getByRole('link', { name: /View transaction abc123def456 on Stellar Expert/i });
    expect(link).toHaveAttribute('href', 'https://stellar.expert/explorer/testnet/tx/abc123def456');
  });

  it('handles invalid confirmedAt and empty txHash gracefully', () => {
    render(<TransactionTimeline txHash="" confirmedAt="invalid-date" networkName="Mainnet" />);

    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(screen.queryByLabelText(/Step time:/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('prevents horizontal overflow on narrow screens', () => {
    render(<TransactionTimeline txHash="abc123" confirmedAt="2026-01-15T12:00:10.000Z" />);

    const section = screen.getByRole('region', { name: 'Transaction timeline' });
    expect(section).toHaveClass('overflow-x-hidden');
  });
});
