export interface SavedTransaction {
  hash: string;
  account: string;
  networkPassphrase: string;
  networkName: string;
  savedAt: number;
}

export const SAVED_TRANSACTION_STORAGE_KEY = 'sorobanpay.savedTransaction';

export function isSavedTransaction(value: unknown): value is SavedTransaction {
  if (!value || typeof value !== 'object') return false;
  const transaction = value as Partial<SavedTransaction>;
  return (
    typeof transaction.hash === 'string' &&
    typeof transaction.account === 'string' &&
    typeof transaction.networkPassphrase === 'string' &&
    typeof transaction.networkName === 'string' &&
    typeof transaction.savedAt === 'number'
  );
}

export function saveSubmittedTransaction(transaction: Omit<SavedTransaction, 'savedAt'>): void {
  if (typeof window === 'undefined') return;
  const record: SavedTransaction = { ...transaction, savedAt: Date.now() };
  window.localStorage.setItem(SAVED_TRANSACTION_STORAGE_KEY, JSON.stringify(record));
}

export function loadSavedTransaction(): SavedTransaction | null {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SAVED_TRANSACTION_STORAGE_KEY) ?? 'null');
    return isSavedTransaction(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function clearSavedTransaction(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(SAVED_TRANSACTION_STORAGE_KEY);
}

export function validateResumeContext(
  saved: SavedTransaction,
  activeAccount: string | null,
  activeNetworkPassphrase: string | null,
  appAccount: string | null,
  appNetworkPassphrase: string,
): string | null {
  if (!activeAccount || activeAccount !== appAccount || activeAccount !== saved.account) {
    return 'account';
  }
  if (
    !activeNetworkPassphrase ||
    activeNetworkPassphrase !== appNetworkPassphrase ||
    activeNetworkPassphrase !== saved.networkPassphrase
  ) {
    return 'network';
  }
  return null;
}
