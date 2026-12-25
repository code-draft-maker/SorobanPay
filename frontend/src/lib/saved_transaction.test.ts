import {
  clearSavedTransaction,
  loadSavedTransaction,
  saveSubmittedTransaction,
  validateResumeContext,
  SAVED_TRANSACTION_STORAGE_KEY,
} from '@/lib/saved_transaction';

describe('saved transaction storage', () => {
  beforeEach(() => window.localStorage.clear());

  it('saves and loads a known transaction', () => {
    saveSubmittedTransaction({
      hash: 'abc123',
      account: 'GACCOUNT',
      networkPassphrase: 'Test SDF Network ; September 2015',
      networkName: 'Testnet',
    });
    expect(loadSavedTransaction()?.hash).toBe('abc123');
  });

  it('rejects malformed saved data', () => {
    window.localStorage.setItem(SAVED_TRANSACTION_STORAGE_KEY, '{"hash":"abc123"}');
    expect(loadSavedTransaction()).toBeNull();
  });

  it('clears saved data', () => {
    saveSubmittedTransaction({
      hash: 'abc123',
      account: 'GACCOUNT',
      networkPassphrase: 'Test SDF Network ; September 2015',
      networkName: 'Testnet',
    });
    clearSavedTransaction();
    expect(loadSavedTransaction()).toBeNull();
  });

  it('accepts matching account and network context', () => {
    const saved = {
      hash: 'abc123',
      account: 'GACCOUNT',
      networkPassphrase: 'Test passphrase',
      networkName: 'Testnet',
      savedAt: 1,
    };
    expect(validateResumeContext(saved, 'GACCOUNT', 'Test passphrase', 'GACCOUNT', 'Test passphrase')).toBeNull();
  });

  it('rejects account and network context mismatch', () => {
    const saved = {
      hash: 'abc123',
      account: 'GACCOUNT',
      networkPassphrase: 'Test passphrase',
      networkName: 'Testnet',
      savedAt: 1,
    };
    expect(validateResumeContext(saved, 'GOTHER', 'Test passphrase', 'GOTHER', 'Test passphrase')).toBe('account');
    expect(validateResumeContext(saved, 'GACCOUNT', 'Mainnet passphrase', 'GACCOUNT', 'Test passphrase')).toBe('network');
  });
});
