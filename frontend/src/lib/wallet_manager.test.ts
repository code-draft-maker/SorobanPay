/**
 * wallet_manager.test.ts
 *
 * Unit tests for wallet_manager.ts helper functions:
 *   detectFreighter, connectWallet, signTx
 *
 * Issue #433 – Frontend unit tests with Jest and RTL
 */

// ── Mock @stellar/freighter-api ────────────────────────────────────────────

const mockIsConnected = jest.fn();
const mockIsAllowed = jest.fn();
const mockSetAllowed = jest.fn();
const mockRequestAccess = jest.fn();
const mockGetAddress = jest.fn();
const mockGetNetwork = jest.fn();
const mockSignTransaction = jest.fn();

jest.mock('@stellar/freighter-api', () => ({
  isConnected: (...args: unknown[]) => mockIsConnected(...args),
  isAllowed: (...args: unknown[]) => mockIsAllowed(...args),
  setAllowed: (...args: unknown[]) => mockSetAllowed(...args),
  requestAccess: (...args: unknown[]) => mockRequestAccess(...args),
  getAddress: (...args: unknown[]) => mockGetAddress(...args),
  getNetwork: (...args: unknown[]) => mockGetNetwork(...args),
  signTransaction: (...args: unknown[]) => mockSignTransaction(...args),
}));

import {
  detectFreighter,
  connectWallet,
  restoreWalletSession,
  signTx,
} from '@/lib/wallet_manager';
import {
  clearWalletDiagnostics,
  getLastWalletDiagnostic,
  isUnsupportedWalletOperationErrorInstance,
} from '@/lib/wallet_operation_fallbacks';

// ── detectFreighter ────────────────────────────────────────────────────────

describe('detectFreighter', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns true when isConnected responds { isConnected: true }', async () => {
    mockIsConnected.mockResolvedValueOnce({ isConnected: true });
    expect(await detectFreighter()).toBe(true);
  });

  it('returns false when isConnected responds { isConnected: false }', async () => {
    mockIsConnected.mockResolvedValueOnce({ isConnected: false });
    expect(await detectFreighter()).toBe(false);
  });

  it('returns false when isConnected throws', async () => {
    mockIsConnected.mockRejectedValueOnce(new Error('extension unavailable'));
    expect(await detectFreighter()).toBe(false);
  });
});

// ── connectWallet ──────────────────────────────────────────────────────────

describe('connectWallet', () => {
  const PUBLIC_KEY = 'G' + 'A'.repeat(55);

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsConnected.mockResolvedValue({ isConnected: true });
    mockIsAllowed.mockResolvedValue({ isAllowed: true });
    mockSetAllowed.mockResolvedValue({});
    mockRequestAccess.mockResolvedValue({ error: null });
    mockGetAddress.mockResolvedValue({ address: PUBLIC_KEY, error: null });
  });

  it('returns the public key on success', async () => {
    expect(await connectWallet()).toBe(PUBLIC_KEY);
  });

  it('calls setAllowed when not yet allowed', async () => {
    mockIsAllowed.mockResolvedValueOnce({ isAllowed: false });
    await connectWallet();
    expect(mockSetAllowed).toHaveBeenCalled();
  });

  it('does NOT call setAllowed when already allowed', async () => {
    await connectWallet();
    expect(mockSetAllowed).not.toHaveBeenCalled();
  });

  it('throws when Freighter is not installed', async () => {
    mockIsConnected.mockResolvedValueOnce({ isConnected: false });
    await expect(connectWallet()).rejects.toThrow(/not installed/i);
  });

  it('throws when requestAccess returns an error', async () => {
    mockRequestAccess.mockResolvedValueOnce({ error: 'user denied' });
    await expect(connectWallet()).rejects.toThrow(/access was denied/i);
  });

  it('throws when getAddress returns an error', async () => {
    mockGetAddress.mockResolvedValueOnce({ address: '', error: 'key unavailable' });
    await expect(connectWallet()).rejects.toThrow(/Could not retrieve public key/i);
  });

  it('throws when getAddress returns an empty address', async () => {
    mockGetAddress.mockResolvedValueOnce({ address: '', error: null });
    await expect(connectWallet()).rejects.toThrow(/empty public key/i);
  });
});

// ── restoreWalletSession ───────────────────────────────────────────────────

describe('restoreWalletSession', () => {
  const PUBLIC_KEY = 'G' + 'A'.repeat(55);

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAddress.mockResolvedValue({ address: PUBLIC_KEY, error: null });
  });

  it('returns the active public key without prompting for access', async () => {
    expect(await restoreWalletSession()).toBe(PUBLIC_KEY);
    expect(mockSetAllowed).not.toHaveBeenCalled();
    expect(mockRequestAccess).not.toHaveBeenCalled();
  });

  it('returns null when Freighter returns an error', async () => {
    mockGetAddress.mockResolvedValueOnce({ address: '', error: 'not allowed' });
    expect(await restoreWalletSession()).toBeNull();
  });

  it('returns null when Freighter returns an empty address', async () => {
    mockGetAddress.mockResolvedValueOnce({ address: '', error: null });
    expect(await restoreWalletSession()).toBeNull();
  });

  it('returns null when getAddress throws', async () => {
    mockGetAddress.mockRejectedValueOnce(new Error('extension unavailable'));
    expect(await restoreWalletSession()).toBeNull();
  });
});

// ── signTx ─────────────────────────────────────────────────────────────────

describe('signTx', () => {
  const UNSIGNED_XDR = 'AAAAAQ==';
  const SIGNED_XDR = 'AQAAAA==';
  const PASSPHRASE = 'Test SDF Network ; September 2015';

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAddress.mockResolvedValue({ address: 'G' + 'A'.repeat(55), error: null });
    mockGetNetwork.mockResolvedValue({ networkPassphrase: PASSPHRASE, error: null });
  });

  it('returns the signed XDR on success', async () => {
    mockSignTransaction.mockResolvedValueOnce({ signedTxXdr: SIGNED_XDR });
    expect(await signTx(UNSIGNED_XDR, PASSPHRASE)).toBe(SIGNED_XDR);
  });

  it('passes the network passphrase to signTransaction', async () => {
    mockSignTransaction.mockResolvedValueOnce({ signedTxXdr: SIGNED_XDR });
    await signTx(UNSIGNED_XDR, PASSPHRASE);
    expect(mockSignTransaction).toHaveBeenCalledWith(UNSIGNED_XDR, {
      networkPassphrase: PASSPHRASE,
    });
  });

  it('verifies the active account and network before signing when an expected account is supplied', async () => {
    mockSignTransaction.mockResolvedValueOnce({ signedTxXdr: SIGNED_XDR });
    await signTx(UNSIGNED_XDR, PASSPHRASE, 'G' + 'A'.repeat(55));
    expect(mockGetAddress).toHaveBeenCalled();
    expect(mockGetNetwork).toHaveBeenCalled();
    expect(mockSignTransaction).toHaveBeenCalled();
  });

  it('does not sign when the Freighter account changed', async () => {
    mockGetAddress.mockResolvedValueOnce({ address: 'G' + 'B'.repeat(55), error: null });
    await expect(signTx(UNSIGNED_XDR, PASSPHRASE, 'G' + 'A'.repeat(55))).rejects.toThrow(/account changed/i);
    expect(mockSignTransaction).not.toHaveBeenCalled();
  });

  it('does not sign when the Freighter network changed', async () => {
    mockGetNetwork.mockResolvedValueOnce({ networkPassphrase: 'unexpected network', error: null });
    await expect(signTx(UNSIGNED_XDR, PASSPHRASE, 'G' + 'A'.repeat(55))).rejects.toThrow(/network changed/i);
    expect(mockSignTransaction).not.toHaveBeenCalled();
  });

  it('returns a generic error when Freighter cannot verify the account', async () => {
    mockGetAddress.mockResolvedValueOnce({ address: '', error: 'sensitive provider detail' });
    try {
      await signTx(UNSIGNED_XDR, PASSPHRASE, 'G' + 'A'.repeat(55));
      throw new Error('Expected stale wallet verification to fail');
    } catch (error) {
      expect((error as Error).message).toMatch(/unable to verify the current freighter account/i);
      expect((error as Error).message).not.toContain('sensitive provider detail');
    }
    expect(mockSignTransaction).not.toHaveBeenCalled();
  });

  it('throws when signTransaction returns an error field', async () => {
    mockSignTransaction.mockResolvedValueOnce({ error: 'User declined' });
    await expect(signTx(UNSIGNED_XDR, PASSPHRASE)).rejects.toThrow(
      /Transaction signing failed/i,
    );
  });

  it('throws when signTransaction returns an empty signedTxXdr', async () => {
    mockSignTransaction.mockResolvedValueOnce({ signedTxXdr: '' });
    await expect(signTx(UNSIGNED_XDR, PASSPHRASE)).rejects.toThrow(
      /empty signed transaction/i,
    );
  });

  it('maps unsupported signing operations to actionable fallback and records privacy-safe diagnostics (#1789)', async () => {
    clearWalletDiagnostics();
    const secret = 'S' + 'B'.repeat(55);
    mockSignTransaction.mockResolvedValueOnce({
      error: `Method signTransaction is not supported for signer ${secret}`,
    });

    try {
      await signTx(UNSIGNED_XDR, PASSPHRASE);
      throw new Error('Expected unsupported wallet error');
    } catch (error) {
      expect(isUnsupportedWalletOperationErrorInstance(error)).toBe(true);
      const errMsg = (error as Error).message;
      expect(errMsg).toMatch(/does not support signing/i);
      expect(errMsg).toMatch(/freighter/i);
      expect(errMsg).not.toContain(secret);
      expect(errMsg).not.toContain('Method signTransaction');
    }

    const diag = getLastWalletDiagnostic();
    expect(diag).not.toBeNull();
    expect(diag?.operation).toBe('sign_transaction');
    expect(diag?.sanitizedProviderError).not.toContain(secret);
    expect(diag?.sanitizedProviderError).toContain('[SECRET_KEY_REDACTED]');
  });

  it('maps thrown unsupported getNetwork errors to actionable network fallback', async () => {
    clearWalletDiagnostics();
    mockGetNetwork.mockRejectedValueOnce(new Error('getNetwork is not a function'));

    try {
      await signTx(UNSIGNED_XDR, PASSPHRASE, 'G' + 'A'.repeat(55));
      throw new Error('Expected unsupported getNetwork error');
    } catch (error) {
      expect(isUnsupportedWalletOperationErrorInstance(error)).toBe(true);
      expect((error as Error).message).toMatch(/active stellar network/i);
      expect((error as Error).message).not.toContain('is not a function');
    }
    expect(mockSignTransaction).not.toHaveBeenCalled();
  });
});
