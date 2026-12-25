import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import UpdateSubscriptionForm from '@/components/UpdateSubscriptionForm';

const mockBuildAndSubmitUpdateSubscription = jest.fn();
jest.mock('@/hooks/useWallet', () => ({
  useWallet: () => ({
    publicKey: `G${'A'.repeat(55)}`,
    isCheckingFreighter: false,
    freighterInstalled: true,
    connect: jest.fn(),
  }),
}));
jest.mock('@/lib/transaction_builder', () => ({
  buildAndSubmitUpdateSubscription: (...args: unknown[]) =>
    mockBuildAndSubmitUpdateSubscription(...args),
}));
jest.mock('@/constants/network', () => ({
  CONTRACT_ID: `C${'A'.repeat(55)}`,
  NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
  NETWORK_NAME: 'Testnet',
  RPC_URL: 'https://rpc.example.test',
}));

const SUBSCRIBER = `G${'A'.repeat(55)}`;
const MERCHANT = `G${'B'.repeat(55)}`;
const TOKEN = `C${'C'.repeat(55)}`;
const INITIAL_VALUES = {
  merchantAddress: MERCHANT,
  tokenAddress: TOKEN,
  amount: '10000000',
  interval: '2592000',
};

describe('UpdateSubscriptionForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('previews old and new terms and reports success only after confirmation', async () => {
    let resolveUpdate!: (value: { txHash: string }) => void;
    mockBuildAndSubmitUpdateSubscription.mockReturnValue(
      new Promise((resolve) => {
        resolveUpdate = resolve;
      }),
    );
    const onSuccess = jest.fn();
    render(
      <UpdateSubscriptionForm
        initialValues={INITIAL_VALUES}
        onSuccess={onSuccess}
      />,
    );

    fireEvent.change(screen.getByLabelText(/new amount/i), {
      target: { value: '20000000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update Subscription' }));

    expect(screen.getByRole('dialog')).toHaveTextContent('Current amount');
    expect(screen.getByRole('dialog')).toHaveTextContent('10000000 smallest units');
    expect(screen.getByRole('dialog')).toHaveTextContent('20000000 smallest units');
    expect(screen.getByRole('dialog')).toHaveTextContent('Current interval');
    expect(onSuccess).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /confirm & authorize/i }));
    await waitFor(() =>
      expect(mockBuildAndSubmitUpdateSubscription).toHaveBeenCalledWith(
        {
          subscriber: SUBSCRIBER,
          merchant: MERCHANT,
          newAmount: 20_000_000n,
          newInterval: 2_592_000,
        },
        `C${'A'.repeat(55)}`,
        SUBSCRIBER,
        'Test SDF Network ; September 2015',
        'https://rpc.example.test',
      ),
    );
    expect(onSuccess).not.toHaveBeenCalled();

    resolveUpdate({ txHash: 'confirmed-hash' });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('confirmed-hash'));
    expect(screen.getByRole('status')).toHaveTextContent(
      'Subscription updated successfully!',
    );
  });

  it('rejects zero, fractional, and amounts above the contract limit', () => {
    render(<UpdateSubscriptionForm initialValues={INITIAL_VALUES} />);
    fireEvent.change(screen.getByLabelText(/new amount/i), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update Subscription' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/greater than 0/i);
    expect(mockBuildAndSubmitUpdateSubscription).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/new amount/i), {
      target: { value: '1.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update Subscription' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/whole number/i);
    expect(mockBuildAndSubmitUpdateSubscription).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/new amount/i), {
      target: { value: '1000000000000000001' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update Subscription' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/must not exceed/i);
    expect(mockBuildAndSubmitUpdateSubscription).not.toHaveBeenCalled();
  });

  it('allows the contract maximum as a proposed amount', () => {
    render(<UpdateSubscriptionForm initialValues={INITIAL_VALUES} />);
    fireEvent.change(screen.getByLabelText(/new amount/i), {
      target: { value: '1000000000000000000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update Subscription' }));

    expect(screen.getByRole('dialog')).toHaveTextContent(
      '1000000000000000000 smallest units',
    );
    expect(mockBuildAndSubmitUpdateSubscription).not.toHaveBeenCalled();
  });

  it('keeps the UI unchanged when signing or submission fails', async () => {
    const onSuccess = jest.fn();
    mockBuildAndSubmitUpdateSubscription.mockRejectedValue(
      new Error('Transaction signing failed: user rejected'),
    );
    render(
      <UpdateSubscriptionForm
        initialValues={INITIAL_VALUES}
        onSuccess={onSuccess}
      />,
    );
    fireEvent.change(screen.getByLabelText(/new amount/i), {
      target: { value: '20000000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update Subscription' }));
    fireEvent.click(screen.getByRole('button', { name: /confirm & authorize/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /cancelled the transaction/i,
    );
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
