import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom';
import {
  TransactionActivityProvider,
  useTransactionActivity,
} from '../context/TransactionActivityContext';
import { TransactionActivityCenter } from './TransactionActivityCenter';

const VALID_HASH = 'a'.repeat(64);

const RouteHarness: React.FC = () => {
  const { startTransaction, updateTransaction } = useTransactionActivity();
  const navigate = useNavigate();

  return (
    <div>
      <button
        type="button"
        onClick={() =>
          startTransaction({
            id: 'tx-1',
            label: 'Subscribe to Pro',
            txHash: VALID_HASH,
            network: 'testnet',
          })
        }
      >
        Start Pending
      </button>
      <button
        type="button"
        onClick={() =>
          updateTransaction('tx-1', {
            stage: 'confirmed',
          })
        }
      >
        Confirm Tx
      </button>
      <button
        type="button"
        onClick={() =>
          startTransaction({
            id: 'tx-2',
            label: 'Failed Transfer',
            txHash: 'invalid-hash',
            network: 'mainnet',
            stage: 'failed',
            errorMessage: 'Simulation failed',
          })
        }
      >
        Start Failed
      </button>
      <button type="button" onClick={() => navigate('/transactions')}>
        Go To Transactions
      </button>
      <Routes>
        <Route path="/" element={<div>Home Route</div>} />
        <Route path="/transactions" element={<div>Transactions Route</div>} />
      </Routes>
    </div>
  );
};

describe('TransactionActivityCenter across route changes', () => {
  it('keeps pending transaction progress visible across route changes and links to original hash and network', () => {
    render(
      <TransactionActivityProvider>
        <MemoryRouter initialEntries={['/']}>
          <TransactionActivityCenter now={Date.now()} />
          <RouteHarness />
        </MemoryRouter>
      </TransactionActivityProvider>
    );

    fireEvent.click(screen.getByText('Start Pending'));
    expect(screen.getByText('Subscribe to Pro')).toBeInTheDocument();
    expect(screen.getByTestId('tx-activity-pending-count')).toHaveTextContent('1 pending');

    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', expect.stringContaining(VALID_HASH));
    expect(link).toHaveAttribute('href', expect.stringContaining('testnet'));

    fireEvent.click(screen.getByText('Go To Transactions'));
    expect(screen.getByText('Transactions Route')).toBeInTheDocument();
    expect(screen.getByText('Subscribe to Pro')).toBeInTheDocument();
    expect(screen.getByTestId('tx-activity-stage-tx-1')).toHaveTextContent('Submitting');
  });

  it('handles invalid hash, displays failure alert, and allows dismissing finalized entries', () => {
    render(
      <TransactionActivityProvider>
        <MemoryRouter initialEntries={['/']}>
          <TransactionActivityCenter now={Date.now()} />
          <RouteHarness />
        </MemoryRouter>
      </TransactionActivityProvider>
    );

    fireEvent.click(screen.getByText('Start Pending'));
    fireEvent.click(screen.getByText('Start Failed'));

    expect(screen.getByRole('alert')).toHaveTextContent('Simulation failed');
    // Only the valid hash from tx-1 should render a link; invalid-hash from tx-2 should not
    expect(screen.getAllByRole('link')).toHaveLength(1);

    fireEvent.click(screen.getByLabelText('Dismiss Failed Transfer'));
    expect(screen.queryByText('Failed Transfer')).not.toBeInTheDocument();
    expect(screen.getByText('Subscribe to Pro')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Confirm Tx'));
    fireEvent.click(screen.getByText('Clear completed'));
    expect(screen.queryByText('Subscribe to Pro')).not.toBeInTheDocument();
  });
});
