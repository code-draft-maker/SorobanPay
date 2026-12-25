import { fireEvent, render, screen } from '@testing-library/react';
import MerchantSubscriptionsTable from './MerchantSubscriptionsTable';
import type { MerchantSubscription } from '@/hooks/useMerchantSubscriptions';
import {
  DEFAULT_PREFERENCES,
  DEFAULT_TABLE_SETTINGS,
  PREFERENCES_STORAGE_KEY,
} from '@/lib/preference_storage';

function makeSubscription(
  subscriber: string,
  overrides: Partial<MerchantSubscription> = {},
): MerchantSubscription {
  return {
    subscriber,
    merchant: `G${'M'.repeat(55)}`,
    token: `C${'T'.repeat(55)}`,
    amount: '10.0000000',
    amountRaw: 100000000n,
    interval: 86400,
    intervalLabel: '1 day',
    nextPaymentTimestamp: 1,
    nextPaymentDate: '2026-09-28T00:00:00.000Z',
    isDue: true,
    isExpired: false,
    ...overrides,
  };
}

const dueSubscriber = `G${'A'.repeat(55)}`;
const upcomingSubscriber = `G${'B'.repeat(55)}`;
const expiredSubscriber = `G${'C'.repeat(55)}`;
const subscriptions = [
  makeSubscription(dueSubscriber),
  makeSubscription(upcomingSubscriber, { isDue: false }),
  makeSubscription(expiredSubscriber, { isDue: false, isExpired: true }),
];

function renderTable(tableSubscriptions = subscriptions) {
  return render(
    <MerchantSubscriptionsTable
      subscriptions={tableSubscriptions}
      isLoading={false}
      error={null}
      onCollect={jest.fn()}
      onBatchCollect={jest.fn()}
      collectingRows={new Set()}
      rowResults={new Map()}
      onRefresh={jest.fn()}
      hasMore={false}
      onLoadMore={jest.fn()}
    />,
  );
}

beforeEach(() => {
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
});


describe('MerchantSubscriptionsTable filters', () => {
  it('filters by status without changing the total subscriber count', () => {
    renderTable();

    fireEvent.change(screen.getByRole('combobox', { name: /filter subscriptions by status/i }), {
      target: { value: 'due' },
    });

    expect(screen.getByTitle(dueSubscriber)).toBeInTheDocument();
    expect(screen.queryByTitle(upcomingSubscriber)).not.toBeInTheDocument();
    expect(screen.queryByTitle(expiredSubscriber)).not.toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('searches wallet addresses case-insensitively and trims the query', () => {
    renderTable();
    fireEvent.change(screen.getByRole('searchbox', { name: /search subscribers/i }), {
      target: { value: `  ${upcomingSubscriber.toLowerCase()}  ` },
    });

    expect(screen.getByTitle(upcomingSubscriber)).toBeInTheDocument();
    expect(screen.queryByTitle(dueSubscriber)).not.toBeInTheDocument();
  });

  it('shows a recoverable no-match state and clears active filters', () => {
    renderTable();
    fireEvent.change(screen.getByRole('searchbox', { name: /search subscribers/i }), {
      target: { value: 'not-a-wallet' },
    });

    expect(screen.getByRole('status')).toHaveTextContent(/no subscriptions match/i);
    expect(screen.queryByRole('row', { name: /collect payment/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /clear filters/i }));
    expect(screen.getByTitle(dueSubscriber)).toBeInTheDocument();
    expect(screen.getByTitle(upcomingSubscriber)).toBeInTheDocument();
    expect(screen.getByTitle(expiredSubscriber)).toBeInTheDocument();
  });

  it('keeps due-only batch selection independent of the visible filter', () => {
    const onBatchCollect = jest.fn();
    render(
      <MerchantSubscriptionsTable
        subscriptions={subscriptions}
        isLoading={false}
        error={null}
        onCollect={jest.fn()}
        onBatchCollect={onBatchCollect}
        collectingRows={new Set()}
        rowResults={new Map()}
        onRefresh={jest.fn()}
        hasMore={false}
        onLoadMore={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: /select all due subscriptions/i }));
    fireEvent.change(screen.getByRole('combobox', { name: /filter subscriptions by status/i }), {
      target: { value: 'expired' },
    });
    fireEvent.click(screen.getByRole('button', { name: /collect 1 selected payment/i }));

    expect(onBatchCollect).toHaveBeenCalledWith([dueSubscriber]);
  });

  it('offers accessible pagination and announces the end of the list', () => {
    const onLoadMore = jest.fn();
    const { rerender } = render(
      <MerchantSubscriptionsTable
        subscriptions={subscriptions}
        isLoading={false}
        error={null}
        onCollect={jest.fn()}
        onBatchCollect={jest.fn()}
        collectingRows={new Set()}
        rowResults={new Map()}
        onRefresh={jest.fn()}
        hasMore
        onLoadMore={onLoadMore}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /load more merchant subscriptions/i }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    rerender(
      <MerchantSubscriptionsTable
        subscriptions={subscriptions}
        isLoading={false}
        error={null}
        onCollect={jest.fn()}
        onBatchCollect={jest.fn()}
        collectingRows={new Set()}
        rowResults={new Map()}
        onRefresh={jest.fn()}
        hasMore={false}
        onLoadMore={onLoadMore}
      />,
    );

    expect(screen.getByRole('status', { name: /all subscriptions loaded/i })).toBeInTheDocument();
  });
});

describe('MerchantSubscriptionsTable display preferences', () => {
  it('restores browser preferences, persists changes, and resets to safe defaults', () => {
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        tableSettings: {
          columnVisibility: { amount: false },
          pageSize: 25,
          sortColumn: 'subscriber',
          sortDirection: 'desc',
        },
      }),
    );
    renderTable();

    expect(screen.getAllByRole('row')[1]).toContainElement(
      screen.getByTitle(expiredSubscriber),
    );
    expect(
      screen.getByRole('button', { name: /sort by subscriber/i }).closest('th'),
    ).toHaveAttribute('aria-sort', 'descending');

    fireEvent.click(screen.getByText('Display preferences'));
    expect(screen.getByRole('checkbox', { name: 'Show Amount column' })).not.toBeChecked();
    fireEvent.change(screen.getByRole('combobox', { name: 'Rows per page' }), {
      target: { value: '50' },
    });

    const savedSettings = JSON.parse(
      localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}',
    ).tableSettings;
    expect(savedSettings.pageSize).toBe(50);
    expect(savedSettings.sortDirection).toBe('desc');

    fireEvent.click(screen.getByRole('button', { name: /reset display preferences/i }));
    expect(screen.getByRole('checkbox', { name: 'Show Amount column' })).toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Rows per page' })).toHaveValue('10');
    expect(
      JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}').tableSettings,
    ).toEqual(DEFAULT_TABLE_SETTINGS);
  });

  it('paginates the filtered view without persisting or bypassing filters', () => {
    const manySubscriptions = Array.from({ length: 12 }, (_, index) =>
      makeSubscription(`G${String(index + 1).padStart(55, '0')}`, { isDue: index === 0 }),
    );
    renderTable(manySubscriptions);

    expect(screen.getByTitle(manySubscriptions[9].subscriber)).toBeInTheDocument();
    expect(screen.queryByTitle(manySubscriptions[10].subscriber)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /next page/i }));
    expect(screen.getByTitle(manySubscriptions[10].subscriber)).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: /filter subscriptions by status/i }), {
      target: { value: 'due' },
    });
    expect(screen.getByTitle(manySubscriptions[0].subscriber)).toBeInTheDocument();
    expect(screen.queryByTitle(manySubscriptions[10].subscriber)).not.toBeInTheDocument();

    const savedPreferences = JSON.parse(
      localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}',
    );
    expect(savedPreferences.tableSettings).toBeUndefined();
  });

  it('uses safe defaults for invalid saved values and stays usable when storage writes fail', () => {
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        tableSettings: {
          columnVisibility: { subscriber: 'hidden', unrecognized: false },
          pageSize: 999,
          sortColumn: 'publicKey',
          sortDirection: 'sideways',
        },
      }),
    );
    renderTable();

    fireEvent.click(screen.getByText('Display preferences'));
    expect(screen.getByRole('combobox', { name: 'Rows per page' })).toHaveValue('10');
    expect(screen.getByRole('checkbox', { name: 'Show Subscriber column' })).toBeChecked();

    const setItemSpy = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('storage unavailable');
      });
    try {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Show Amount column' }));
      expect(screen.queryByRole('columnheader', { name: /sort by amount/i })).not.toBeInTheDocument();
    } finally {
      setItemSpy.mockRestore();
    }
  });
});
