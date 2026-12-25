/**
 * wallet_manager.ts
 *
 * Freighter wallet integration layer.
 * All @stellar/freighter-api calls are isolated here.
 *
 * Requirements: 9.1, 9.2, 9.3, 9.4
 * FE-36: Firefox-compatible Freighter detection via polling loop.
 */

import {
  isConnected,
  isAllowed,
  setAllowed,
  requestAccess,
  getAddress,
  getNetwork,
  signTransaction,
} from '@stellar/freighter-api';
import {
  mapUnsupportedWalletOperation,
  UnsupportedWalletOperationError,
  type WalletOperation,
} from '@/lib/wallet_operation_fallbacks';

function throwIfUnsupportedOperation(
  error: unknown,
  operation: WalletOperation,
): void {
  const fallback = mapUnsupportedWalletOperation(error, {
    operation,
    providerName: 'Freighter',
  });
  if (fallback) {
    throw new UnsupportedWalletOperationError(fallback);
  }
}

// ─── Freighter detection ──────────────────────────────────────────────────────

/**
 * Poll for the Freighter extension up to `timeoutMs` milliseconds, checking
 * every `intervalMs`. Returns true as soon as Freighter responds, or false
 * when the timeout is reached without a successful response.
 *
 * Firefox injects content scripts asynchronously, so `window.freighter` may
 * not be defined at the initial React render. A polling loop allows the
 * extension up to 3 seconds to appear before we conclude it is absent.
 * On Chrome/Brave where Freighter is injected synchronously, the first poll
 * succeeds immediately — the extra delay is zero.
 *
 * FE-36: https://github.com/Chrisland58/SorobanPay/issues/371
 */
export async function detectFreighter(
  timeoutMs = 3000,
  intervalMs = 100,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      const result = await isConnected();
      if (result.isConnected === true) return true;
    } catch {
      // isConnected() throws when Freighter is absent — keep polling
    }

    // Wait one interval before the next attempt (unless we've hit the deadline)
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise<void>((resolve) =>
      setTimeout(resolve, Math.min(intervalMs, remaining)),
    );
  }

  // Last-ditch attempt at the very end of the polling window
  try {
    const result = await isConnected();
    return result.isConnected === true;
  } catch {
    return false;
  }
}

// ─── Wallet connection ────────────────────────────────────────────────────────

/**
 * Request wallet access and return the connected Stellar public key (G-address).
 *
 * - Throws if Freighter is not installed (includes install URL in message).
 * - Throws if the user denies the access request.
 *
 * Only the key returned from the explicit requestAccess call in this session
 * is returned — never from cached credentials (Req 9.3).
 */
export async function connectWallet(): Promise<string> {
  const installed = await detectFreighter();
  if (!installed) {
    throw new Error(
      'Freighter wallet is not installed. ' +
        'Install it from https://www.freighter.app to continue.',
    );
  }

  // Grant site allowance if not already granted
  const allowed = await isAllowed();
  if (!allowed.isAllowed) {
    await setAllowed();
  }

  // Request explicit account access for this session
  const access = await requestAccess();
  if (access.error) {
    throwIfUnsupportedOperation(access.error, 'unknown_operation');
    throw new Error(`Access was denied: ${access.error}`);
  }

  // Retrieve the public key from the current session response
  const keyResult = await getAddress();
  if (keyResult.error) {
    throwIfUnsupportedOperation(keyResult.error, 'unknown_operation');
    throw new Error(`Could not retrieve public key: ${keyResult.error}`);
  }
  if (!keyResult.address) {
    throw new Error('Freighter returned an empty public key.');
  }

  return keyResult.address;
}

/**
 * Silently retrieve the public key for an already-authorised session.
 *
 * Unlike `connectWallet`, this never prompts the user: it only succeeds when
 * Freighter already has an active allowance for the site. Returns `null` when
 * the extension is unavailable, access was not granted, or the key is empty.
 */
export async function restoreWalletSession(): Promise<string | null> {
  try {
    const result = await getAddress();
    if (result.error || !result.address) return null;
    return result.address;
  } catch {
    return null;
  }
}

// ─── Transaction signing ──────────────────────────────────────────────────────

/**
 * Sign a Stellar transaction XDR using the connected Freighter account.
 *
 * @param xdr              Base-64 encoded unsigned transaction XDR.
 * @param networkPassphrase Stellar network passphrase (testnet or mainnet).
 * @returns Signed transaction XDR as a base-64 string.
 * @throws  If Freighter returns an error or the user rejects the request.
 */
export async function signTx(
  xdr: string,
  networkPassphrase: string,
  expectedPublicKey?: string,
): Promise<string> {
  if (expectedPublicKey) {
    let accountResult: Awaited<ReturnType<typeof getAddress>>;
    let networkResult: Awaited<ReturnType<typeof getNetwork>>;
    try {
      [accountResult, networkResult] = await Promise.all([getAddress(), getNetwork()]);
    } catch (err) {
      throwIfUnsupportedOperation(err, 'get_network');
      throw new Error('Unable to verify the current Freighter account and network. Reconnect your wallet and try again.');
    }

    if (accountResult.error || !accountResult.address) {
      if (accountResult.error) {
        throwIfUnsupportedOperation(accountResult.error, 'unknown_operation');
      }
      throw new Error('Unable to verify the current Freighter account. Reconnect your wallet and try again.');
    }
    if (accountResult.address !== expectedPublicKey) {
      throw new Error('The Freighter account changed before signing. Review the transaction with your current wallet and try again.');
    }
    if (networkResult.error || !networkResult.networkPassphrase) {
      if (networkResult.error) {
        throwIfUnsupportedOperation(networkResult.error, 'get_network');
      }
      throw new Error('Unable to verify the current Freighter network. Reconnect your wallet and try again.');
    }
    if (networkResult.networkPassphrase !== networkPassphrase) {
      throw new Error('The Freighter network changed before signing. Switch back to the expected network and try again.');
    }
  }

  let result: Awaited<ReturnType<typeof signTransaction>>;
  try {
    result = await signTransaction(xdr, { networkPassphrase });
  } catch (err) {
    throwIfUnsupportedOperation(err, 'sign_transaction');
    throw err;
  }

  if ('error' in result && result.error) {
    throwIfUnsupportedOperation(result.error, 'sign_transaction');
    throw new Error(`Transaction signing failed: ${result.error}`);
  }

  const signed = (result as { signedTxXdr: string }).signedTxXdr;
  if (!signed) {
    throw new Error('Freighter returned an empty signed transaction XDR.');
  }

  return signed;
}
