'use client';

/**
 * MerchantSubscriptionsTable.tsx
 *
 * Displays a merchant's subscriber list with payment status and collection
 * controls. Renders in two states:
 *
 *   - Loading skeleton (pulsing rows while fetch is in progress)
 *   - Populated table with Due / Not Due / Expired status badges, per-row
 *     "Collect" buttons, and a batch "Collect Selected" action.
 *
 * Accessibility:
 *   - WCAG 2.1 AA compliant table with <caption>, <th scope>, aria-sort
 *   - Status badges use aria-label for screen reader context
 *   - Collect buttons include subscriber truncated address in aria-label
 *   - Checkbox column uses aria-label "Select subscriber for batch collection"
 *   - aria-live="polite" on the result summary region
 *
 * Props:
 *   subscriptions   — array from useMerchantSubscriptions
 *   isLoading       — show skeleton rows
 *   error           — error banner when non-null
 *   onCollect       — called with subscriber address for single collect
 *   onBatchCollect  — called with array of subscriber addresses
 *   collectingRows  — Set of subscriber addresses currently being collected
 *   rowResults      — Map of subscriber → { txHash?, error? } after collection
 *   onRefresh       — re-fetch callback
 *   hasMore         — whether another subscription page is available
 *   onLoadMore      — fetch the next cursor page
 */

import { useEffect, useState, useCallback, useMemo } from 'react';
import type { MerchantSubscription } from '@/hooks/useMerchantSubscriptions';
import { truncateAddress } from '@/lib/utils';
import { SkeletonMerchantSubscriberList, useMinLoadingDuration } from '@/components/Skeleton';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface RowResult {
  txHash?: string;
  error?: string;
}

export interface MerchantSubscriptionsTableProps {
  subscriptions: MerchantSubscription[];
  isLoading: boolean;
  error: string | null;
  onCollect: (subscriber: string) => void;
  onBatchCollect: (subscribers: string[]) => void;
  collectingRows: Set<string>;
  rowResults: Map<string, RowResult>;
  onRefresh: () => void;
  hasMore: boolean;
  onLoadMore: () => void;
  merchantAddress?: string;
}

type SubscriptionStatusFilter = 'all' | 'due' | 'not-due' | 'expired';
type MerchantColumn = 'subscriber' | 'amount' | 'interval' | 'nextPayment' | 'status';
type MerchantSortColumn = MerchantColumn;

const MERCHANT_COLUMNS: { id: MerchantColumn; label: string }[] = [
  { id: 'subscriber', label: 'Subscriber' },
  { id: 'amount', label: 'Amount' },
  { id: 'interval', label: 'Interval' },
  { id: 'nextPayment', label: 'Next Payment' },
  { id: 'status', label: 'Status' },
];
const MERCHANT_PAGE_SIZES = [10, 25, 50, 100] as const;

function normalizeTableSettings(settings: TableSettings): TableSettings {
  const pageSize =
    MERCHANT_PAGE_SIZES.find((size) => size === settings.pageSize) ??
    DEFAULT_TABLE_SETTINGS.pageSize;
  const columnVisibility: Record<string, boolean> = {};
  for (const { id } of MERCHANT_COLUMNS) {
    const visibility = settings.columnVisibility?.[id];
    if (typeof visibility === 'boolean') columnVisibility[id] = visibility;
  }

  return {
    columnVisibility,
    pageSize,
    sortColumn:
      MERCHANT_COLUMNS.some(({ id }) => id === settings.sortColumn)
        ? settings.sortColumn
        : null,
    sortDirection: settings.sortDirection === 'desc' ? 'desc' : 'asc',
  };
}

// ── Status badge ──────────────────────────────────────────────────────────────

function StatusBadge({ sub }: { sub: MerchantSubscription }) {
  if (sub.isExpired) {
    return (
      <span
        aria-label="Subscription expired or cancelled"
        className="inline-flex items-center gap-1 rounded-full border border-gray-700 bg-gray-800 px-2 py-0.5 text-xs font-medium text-gray-400"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-gray-500" aria-hidden="true" />
        Expired
      </span>
    );
  }
  if (sub.isDue) {
    return (
      <span
        aria-label="Payment is due and collectable"
        className="inline-flex items-center gap-1 rounded-full border border-green-700/40 bg-green-900/30 px-2 py-0.5 text-xs font-medium text-green-300"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-green-400" aria-hidden="true" />
        Due
      </span>
    );
  }
  return (
    <span
      aria-label="Payment not yet due"
      className="inline-flex items-center gap-1 rounded-full border border-yellow-700/40 bg-yellow-900/20 px-2 py-0.5 text-xs font-medium text-yellow-300"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-yellow-400" aria-hidden="true" />
      Not Due
    </span>
  );
}

// ── Row result inline feedback ────────────────────────────────────────────────

function RowFeedback({ result }: { result: RowResult | undefined }) {
  if (!result) return null;
  if (result.txHash) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mt-1 flex items-center gap-1 text-xs text-green-400"
      >
        <span aria-hidden="true">✓</span>
        <span>Collected!</span>
        <a
          href={`https://stellar.expert/explorer/testnet/tx/${result.txHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="underline hover:text-green-300 focus:outline-none focus-visible:ring-1 focus-visible:ring-green-400 rounded"
          aria-label={`View transaction ${result.txHash.slice(0, 8)}… on Stellar Expert`}
        >
          {result.txHash.slice(0, 8)}…
        </a>
      </div>
    );
  }
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="mt-1 text-xs text-red-400"
      title={result.error}
    >
      <span aria-hidden="true">✗</span>{' '}
      {result.error && result.error.length > 60
        ? result.error.slice(0, 60) + '…'
        : result.error}
    </div>
  );
}

// ── Skeleton row ──────────────────────────────────────────────────────────────

function SkeletonRow() {
  return (
    <tr className="border-t border-gray-800" aria-hidden="true">
      {[...Array(6)].map((_, i) => (
        <td key={i} className="px-4 py-3">
          <div className="h-4 w-full animate-pulse rounded bg-gray-800" />
        </td>
      ))}
    </tr>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function MerchantSubscriptionsTable({
  subscriptions,
  isLoading,
  error,
  onCollect,
  onBatchCollect,
  collectingRows,
  rowResults,
  onRefresh,
  hasMore,
  onLoadMore,
  merchantAddress,
}: MerchantSubscriptionsTableProps) {
  const [selectedSubscribers, setSelectedSubscribers] = useState<Set<string>>(
    new Set(),
  );
  const [statusFilter, setStatusFilter] = useState<SubscriptionStatusFilter>('all');
  const [subscriberQuery, setSubscriberQuery] = useState('');
  const [tableSettings, setTableSettings] = useState<TableSettings>(
    DEFAULT_TABLE_SETTINGS,
  );
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    setTableSettings(normalizeTableSettings(loadPreferences().tableSettings));
  }, []);

  function saveTableSettings(patch: Partial<TableSettings>) {
    const next = normalizeTableSettings({
      ...tableSettings,
      ...patch,
      columnVisibility: {
        ...tableSettings.columnVisibility,
        ...(patch.columnVisibility ?? {}),
      },
    });
    setTableSettings(next);
    updatePreferences({ tableSettings: next });
    setCurrentPage(1);
  }

  function resetTableSettings() {
    setTableSettings(DEFAULT_TABLE_SETTINGS);
    updatePreferences({ tableSettings: DEFAULT_TABLE_SETTINGS });
    setCurrentPage(1);
  }

  function toggleSort(column: MerchantSortColumn) {
    saveTableSettings({
      sortColumn: column,
      sortDirection:
        tableSettings.sortColumn === column && tableSettings.sortDirection === 'asc'
          ? 'desc'
          : 'asc',
    });
  }

  function renderSortableHeader(column: MerchantSortColumn, label: string) {
    const isActive = tableSettings.sortColumn === column;
    const direction = isActive ? tableSettings.sortDirection : null;

    return (
      <th
        scope="col"
        className="px-4 py-2"
        aria-sort={
          direction === 'asc'
            ? 'ascending'
            : direction === 'desc'
              ? 'descending'
              : 'none'
        }
      >
        <button
          type="button"
          onClick={() => toggleSort(column)}
          aria-label={`Sort by ${label}`}
          className="inline-flex items-center gap-1 text-left hover:text-gray-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
        >
          {label}
          <span aria-hidden="true">
            {direction === 'asc' ? '↑' : direction === 'desc' ? '↓' : '↕'}
          </span>
        </button>
      </th>
    );
  }

  // Enforce minimum 200 ms skeleton display to prevent flash
  const showSkeleton = useMinLoadingDuration(isLoading);

  // Selectable rows: only due, non-expired, non-collecting rows
  const selectableSubscribers = useMemo(
    () =>
      subscriptions
        .filter((s) => s.isDue && !s.isExpired && !collectingRows.has(s.subscriber))
        .map((s) => s.subscriber),
    [subscriptions, collectingRows],
  );

  const allDueSelected =
    selectableSubscribers.length > 0 &&
    selectableSubscribers.every((s) => selectedSubscribers.has(s));

  function toggleSelectAll() {
    if (allDueSelected) {
      setSelectedSubscribers(new Set());
    } else {
      setSelectedSubscribers(new Set(selectableSubscribers));
    }
  }

  function toggleRow(subscriber: string) {
    setSelectedSubscribers((prev) => {
      const next = new Set(prev);
      if (next.has(subscriber)) {
        next.delete(subscriber);
      } else {
        next.add(subscriber);
      }
      return next;
    });
  }

  function handleBatchCollect() {
    const selected = [...selectedSubscribers];
    if (selected.length === 0) return;
    pendingMerchant.current = merchantAddress;
    setPendingBatch(selected);
  }

  function confirmBatchCollect() {
    if (!pendingBatch?.length || pendingMerchant.current !== merchantAddress) {
      setPendingBatch(null);
      return;
    }
    const selected = pendingBatch;
    setPendingBatch(null);
    setSelectedSubscribers(new Set());
    onBatchCollect(selected);
  }

  const dueCount = subscriptions.filter((s) => s.isDue && !s.isExpired).length;
  const selectedCount = selectedSubscribers.size;
  const normalizedQuery = subscriberQuery.trim().toUpperCase();
  const filteredSubscriptions = useMemo(
    () =>
      subscriptions.filter((sub) => {
        const matchesStatus =
          statusFilter === 'all' ||
          (statusFilter === 'due' && sub.isDue && !sub.isExpired) ||
          (statusFilter === 'not-due' && !sub.isDue && !sub.isExpired) ||
          (statusFilter === 'expired' && sub.isExpired);
        return matchesStatus && sub.subscriber.toUpperCase().includes(normalizedQuery);
      }),
    [subscriptions, statusFilter, normalizedQuery],
  );
  const sortedSubscriptions = useMemo(() => {
    if (!tableSettings.sortColumn) return filteredSubscriptions;

    const { sortColumn, sortDirection } = tableSettings;
    const direction = sortDirection === 'asc' ? 1 : -1;
    return [...filteredSubscriptions].sort((a, b) => {
      let comparison = 0;
      switch (sortColumn) {
        case 'subscriber':
          comparison = a.subscriber.localeCompare(b.subscriber);
          break;
        case 'amount':
          comparison = a.amountRaw === b.amountRaw ? 0 : a.amountRaw < b.amountRaw ? -1 : 1;
          break;
        case 'interval':
          comparison = a.interval - b.interval;
          break;
        case 'nextPayment':
          comparison = a.nextPaymentTimestamp - b.nextPaymentTimestamp;
          break;
        case 'status': {
          const statusRank = (sub: MerchantSubscription) =>
            sub.isExpired ? 2 : sub.isDue ? 0 : 1;
          comparison = statusRank(a) - statusRank(b);
          break;
        }
      }
      return comparison * direction;
    });
  }, [filteredSubscriptions, tableSettings.sortColumn, tableSettings.sortDirection]);
  const pageSize = tableSettings.pageSize;
  const pageCount = Math.max(1, Math.ceil(sortedSubscriptions.length / pageSize));
  useEffect(() => {
    setCurrentPage((page) => Math.min(page, pageCount));
  }, [pageCount]);
  const displayedPage = Math.min(currentPage, pageCount);
  const pageSubscriptions = sortedSubscriptions.slice(
    (displayedPage - 1) * pageSize,
    displayedPage * pageSize,
  );
  const visibleColumns = MERCHANT_COLUMNS.filter(
    ({ id }) => tableSettings.columnVisibility[id] !== false,
  );
  const hasActiveFilters = statusFilter !== 'all' || normalizedQuery.length > 0;

  // ── Loading state ──────────────────────────────────────────────────────────
  if (showSkeleton && subscriptions.length === 0) {
    return <SkeletonMerchantSubscriberList rows={5} />;
  }

  // ── Error state ────────────────────────────────────────────────────────────
  if (error) {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-red-700/40 bg-red-950/30 p-6 text-sm"
      >
        <p className="font-semibold text-red-300 mb-2">Failed to load subscriptions</p>
        <p className="text-red-400 mb-4">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="rounded-lg border border-red-700/40 px-4 py-2 text-xs text-red-300 hover:bg-red-900/30 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
        >
          Retry
        </button>
      </div>
    );
  }

  // ── Empty state ────────────────────────────────────────────────────────────
  if (!isLoading && subscriptions.length === 0 && !hasMore) {
    return (
      <div className="rounded-2xl border border-gray-800 bg-gray-900/40 px-6 py-12 text-center">
        <p className="text-3xl mb-3" aria-hidden="true">🏪</p>
        <p className="text-gray-300 font-semibold mb-1">No subscriptions found</p>
        <p className="text-gray-500 text-sm leading-relaxed max-w-sm mx-auto">
          No subscribers have created a subscription with your wallet address as the
          merchant yet. Share your address so subscribers can authorize payments to you.
        </p>
        <button
          type="button"
          onClick={onRefresh}
          className="mt-6 rounded-lg border border-gray-700 px-4 py-2 text-xs text-gray-400 hover:text-gray-200 hover:border-gray-500 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-400"
        >
          Refresh
        </button>
      </div>
    );
  }

  // ── Populated table ────────────────────────────────────────────────────────
  return (
    <div className="rounded-2xl border border-gray-800 bg-gray-900/60 overflow-hidden">
      {/* Table toolbar */}
      <div className="flex flex-col gap-3 px-4 py-3 border-b border-gray-800 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 text-sm text-gray-400">
          <span>
            <span className="font-semibold text-white">{subscriptions.length}</span>{' '}
            {subscriptions.length === 1 ? 'subscriber' : 'subscribers'}
          </span>
          {dueCount > 0 && (
            <span className="text-green-400">
              •{' '}
              <span className="font-semibold">{dueCount}</span>{' '}
              due
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end">
          <label className="flex min-w-0 flex-col gap-1 text-xs text-gray-400 sm:w-48">
            Search subscriber
            <input
              type="search"
              value={subscriberQuery}
              onChange={(event) => {
                setSubscriberQuery(event.target.value);
                setCurrentPage(1);
              }}
              placeholder="Enter a wallet address"
              aria-label="Search subscribers by wallet address"
              className="min-h-[40px] w-full rounded-lg border border-gray-700 bg-gray-900 px-3 text-sm text-gray-100 placeholder:text-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 motion-reduce:transition-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-gray-400 sm:w-36">
            Status
            <select
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value as SubscriptionStatusFilter);
                setCurrentPage(1);
              }}
              aria-label="Filter subscriptions by status"
              className="min-h-[40px] w-full rounded-lg border border-gray-700 bg-gray-900 px-3 text-sm text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 motion-reduce:transition-none"
            >
              <option value="all">All statuses</option>
              <option value="due">Due</option>
              <option value="not-due">Not due</option>
              <option value="expired">Expired</option>
            </select>
          </label>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSubscriberQuery('');
                setStatusFilter('all');
                setCurrentPage(1);
              }}
              className="min-h-[40px] rounded-lg border border-gray-700 px-3 text-xs text-gray-300 hover:border-gray-500 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 motion-reduce:transition-none"
            >
              Clear filters
            </button>
          )}
        </div>
        <div className="flex items-center justify-end gap-2">
          {/* Collect All Due */}
          {dueCount > 0 && (
            <button
              type="button"
              onClick={() => onBatchCollect(selectableSubscribers)}
              className="rounded-lg bg-blue-700 hover:bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              aria-label={`Collect all ${dueCount} due payments`}
            >
              Collect All Due ({dueCount})
            </button>
          )}
          {/* Batch collect */}
          {selectedCount > 0 && (
            <button
              type="button"
              onClick={handleBatchCollect}
              className="rounded-lg bg-green-700 hover:bg-green-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400"
              aria-label={`Collect ${selectedCount} selected payment${selectedCount > 1 ? 's' : ''}`}
            >
              Collect Selected ({selectedCount})
            </button>
          )}
          {/* Refresh */}
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            aria-label="Refresh subscription list"
            className="rounded-lg border border-gray-700 px-3 py-1.5 text-xs text-gray-400 hover:text-gray-200 hover:border-gray-500 disabled:opacity-40 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-400"
          >
            {isLoading ? (
              <span className="flex items-center gap-1">
                <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                </svg>
                Loading…
              </span>
            ) : (
              '↻ Refresh'
            )}
          </button>
        </div>
        <details className="relative text-xs text-gray-400">
          <summary className="min-h-[40px] cursor-pointer rounded-lg border border-gray-700 px-3 py-2 hover:border-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400">
            Display preferences
          </summary>
          <div className="absolute right-0 z-10 mt-2 w-56 space-y-3 rounded-lg border border-gray-700 bg-gray-900 p-3 shadow-xl">
            <fieldset className="space-y-2">
              <legend className="mb-2 font-semibold text-gray-200">Visible columns</legend>
              {MERCHANT_COLUMNS.map(({ id, label }) => (
                <label key={id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={tableSettings.columnVisibility[id] !== false}
                    onChange={(event) =>
                      saveTableSettings({
                        columnVisibility: { [id]: event.target.checked },
                      })
                    }
                    aria-label={`Show ${label} column`}
                    className="h-3.5 w-3.5 rounded border-gray-600 bg-gray-800 text-blue-500 focus:ring-blue-400"
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <label className="flex flex-col gap-1">
              Rows per page
              <select
                value={pageSize}
                onChange={(event) => saveTableSettings({ pageSize: Number(event.target.value) })}
                aria-label="Rows per page"
                className="min-h-[36px] rounded-lg border border-gray-700 bg-gray-800 px-2 text-sm text-gray-100"
              >
                {MERCHANT_PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={resetTableSettings}
              className="w-full rounded-lg border border-gray-700 px-3 py-2 text-left text-gray-300 hover:border-gray-500 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              Reset display preferences
            </button>
          </div>
        </details>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table
          className="w-full text-sm"
          aria-label={`Merchant subscriptions — ${subscriptions.length} subscriber${subscriptions.length !== 1 ? 's' : ''}`}
        >
          <caption className="sr-only">
            Subscriber list for this merchant wallet. Due rows have an active Collect button.
          </caption>
          <thead>
            <tr className="border-b border-gray-800 text-left text-xs text-gray-500 uppercase tracking-wide">
              {/* Select-all checkbox */}
              <th
                scope="col"
                className="px-4 py-2 w-8"
                aria-label="Select all due subscriptions"
              >
                <input
                  type="checkbox"
                  checked={allDueSelected}
                  onChange={toggleSelectAll}
                  disabled={selectableSubscribers.length === 0}
                  aria-label="Select all due subscriptions for batch collection"
                  className="h-3.5 w-3.5 rounded border-gray-600 bg-gray-800 text-blue-500 focus:ring-blue-400 focus:ring-offset-gray-900 disabled:opacity-30"
                />
              </th>
              {visibleColumns.map(({ id, label }) => renderSortableHeader(id, label))}
              <th scope="col" className="px-4 py-2">Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredSubscriptions.length === 0 ? (
              <tr>
                <td colSpan={visibleColumns.length + 2} role="status" className="px-4 py-8 text-center text-sm text-gray-400">
                  No subscriptions match these filters.
                </td>
              </tr>
            ) : pageSubscriptions.map((sub) => {
              const isCollecting = collectingRows.has(sub.subscriber);
              const result = rowResults.get(sub.subscriber);
              const isSelected = selectedSubscribers.has(sub.subscriber);
              const canSelect = sub.isDue && !sub.isExpired && !isCollecting;

              return (
                <tr
                  key={sub.subscriber}
                  className={`border-t border-gray-800 transition-colors ${
                    isSelected
                      ? 'bg-blue-950/30'
                      : isCollecting
                        ? 'bg-gray-800/30'
                        : 'hover:bg-gray-800/30'
                  }`}
                >
                  {/* Checkbox */}
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleRow(sub.subscriber)}
                      disabled={!canSelect}
                      aria-label={`Select ${truncateAddress(sub.subscriber)} for batch collection`}
                      className="h-3.5 w-3.5 rounded border-gray-600 bg-gray-800 text-blue-500 focus:ring-blue-400 focus:ring-offset-gray-900 disabled:opacity-30"
                    />
                  </td>

                  {/* Subscriber address */}
                  {tableSettings.columnVisibility.subscriber !== false && (
                    <td className="px-4 py-3">
                      <span
                        className="font-mono text-xs text-gray-300"
                        title={sub.subscriber}
                      >
                        {truncateAddress(sub.subscriber, 6)}
                      </span>
                    </td>
                  )}

                  {/* Amount */}
                  {tableSettings.columnVisibility.amount !== false && (
                    <td className="px-4 py-3 tabular-nums text-gray-200">
                      {sub.isExpired ? (
                        <span className="text-gray-600">—</span>
                      ) : (
                        sub.amount
                      )}
                    </td>
                  )}

                  {/* Interval */}
                  {tableSettings.columnVisibility.interval !== false && (
                    <td className="px-4 py-3 text-gray-400">
                      {sub.isExpired ? (
                        <span className="text-gray-600">—</span>
                      ) : (
                        sub.intervalLabel
                      )}
                    </td>
                  )}

                  {/* Next payment date */}
                  {tableSettings.columnVisibility.nextPayment !== false && (
                    <td className="px-4 py-3 text-gray-400 text-xs">
                      {sub.isExpired || sub.nextPaymentTimestamp === 0 ? (
                        <span className="text-gray-600">—</span>
                      ) : (
                        <time dateTime={sub.nextPaymentDate}>
                          {new Date(sub.nextPaymentDate).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </time>
                      )}
                    </td>
                  )}

                  {/* Status badge */}
                  {tableSettings.columnVisibility.status !== false && (
                    <td className="px-4 py-3">
                      <StatusBadge sub={sub} />
                    </td>
                  )}

                  {/* Collect button */}
                  <td className="px-4 py-3">
                    <div>
                      {!sub.isExpired && (
                        <button
                          type="button"
                          onClick={() => onCollect(sub.subscriber)}
                          disabled={!sub.isDue || isCollecting}
                          aria-label={
                            sub.isDue
                              ? `Collect payment from ${truncateAddress(sub.subscriber)}`
                              : `Payment from ${truncateAddress(sub.subscriber)} is not yet due`
                          }
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 ${
                            isCollecting
                              ? 'cursor-wait bg-gray-700 text-gray-400 focus-visible:ring-gray-400'
                              : sub.isDue
                                ? 'bg-green-700 hover:bg-green-600 text-white focus-visible:ring-green-400'
                                : 'cursor-not-allowed bg-gray-800 text-gray-600 focus-visible:ring-gray-600'
                          }`}
                        >
                          {isCollecting ? (
                            <span className="flex items-center gap-1.5">
                              <svg
                                className="h-3 w-3 animate-spin"
                                viewBox="0 0 24 24"
                                fill="none"
                                aria-hidden="true"
                              >
                                <circle
                                  className="opacity-25"
                                  cx="12"
                                  cy="12"
                                  r="10"
                                  stroke="currentColor"
                                  strokeWidth="4"
                                />
                                <path
                                  className="opacity-75"
                                  fill="currentColor"
                                  d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
                                />
                              </svg>
                              Collecting…
                            </span>
                          ) : sub.isDue ? (
                            'Collect'
                          ) : (
                            'Not Due'
                          )}
                        </button>
                      )}
                      <RowFeedback result={result} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pageCount > 1 && (
        <nav
          aria-label="Merchant subscription pages"
          className="flex items-center justify-center gap-4 border-t border-gray-800 px-4 py-3"
        >
          <button
            type="button"
            onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
            disabled={displayedPage === 1}
            className="rounded-lg border border-gray-700 px-3 py-1.5 text-xs text-gray-300 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            Previous page
          </button>
          <span aria-live="polite" className="text-xs text-gray-400">
            Page {displayedPage} of {pageCount}
          </span>
          <button
            type="button"
            onClick={() => setCurrentPage((page) => Math.min(pageCount, page + 1))}
            disabled={displayedPage === pageCount}
            className="rounded-lg border border-gray-700 px-3 py-1.5 text-xs text-gray-300 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            Next page
          </button>
        </nav>
      )}

      {hasMore && (
        <div className="flex justify-center border-t border-gray-800 px-4 py-4">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={isLoading}
            aria-label="Load more merchant subscriptions"
            className="rounded-lg border border-gray-700 bg-gray-800 px-6 py-2.5 text-sm font-medium text-gray-300 hover:bg-gray-700 hover:text-white disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            {isLoading ? 'Loading subscriptions…' : 'Load more'}
          </button>
        </div>
      )}

      {!hasMore && subscriptions.length > 0 && !isLoading && (
        <p role="status" aria-label="All subscriptions loaded" className="border-t border-gray-800 px-4 py-3 text-center text-xs text-gray-500">
          All subscriptions loaded
        </p>
      )}

      {/* Summary aria-live region */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        id="collection-status-summary"
      >
        {[...rowResults.entries()]
          .map(([sub, r]) =>
            r.txHash
              ? `Collected from ${truncateAddress(sub)}.`
              : r.error
                ? `Failed to collect from ${truncateAddress(sub)}: ${r.error}`
                : '',
          )
          .filter(Boolean)
          .join(' ')}
      </div>
      {pendingBatch && (
        <div role="dialog" aria-modal="true" aria-labelledby="batch-confirm-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-xl border border-gray-600 bg-gray-900 p-5 text-white">
            <h2 id="batch-confirm-title" className="text-lg font-semibold">Confirm batch collection</h2>
            <p className="mt-2 text-sm">Merchant: <span className="break-all font-mono">{merchantAddress || 'Wallet unavailable'}</span></p>
            <p className="mt-2 text-sm">Collect from {pendingBatch.length} selected subscriptions?</p>
            <div className="mt-4 flex justify-end gap-3">
              <button type="button" onClick={() => setPendingBatch(null)} className="rounded border border-gray-500 px-4 py-2">Cancel</button>
              <button type="button" onClick={confirmBatchCollect} className="rounded bg-blue-600 px-4 py-2">Confirm collection</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
