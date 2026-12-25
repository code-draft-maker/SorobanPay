"use client";

import { useEffect, useState } from 'react';
import { SorobanRpc } from '@stellar/stellar-sdk';
import { getAddress, getNetwork } from '@stellar/freighter-api';
import { useTransactionPoller } from '@/hooks/useTransactionPoller';
import {
  loadSavedTransaction,
  clearSavedTransaction,
  validateResumeContext,
  type SavedTransaction,
} from '@/lib/saved_transaction';

export default function ResumeTransactionBanner({
  publicKey,
  networkPassphrase,
  rpcUrl,
}: {
  publicKey: string | null;
  networkPassphrase: string;
  rpcUrl: string;
}) {
  const [saved, setSaved] = useState<SavedTransaction | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const { state, startPolling } = useTransactionPoller({
    onSuccess: () => {
      clearSavedTransaction();
      setSaved(null);
    },
  });

  useEffect(() => setSaved(loadSavedTransaction()), []);

  async function resume() {
    if (!saved) return;
    setVerifying(true);
    setMessage(null);
    try {
      const [accountResult, networkResult] = await Promise.all([getAddress(), getNetwork()]);
      if (accountResult.error || !accountResult.address) {
        setMessage('Unable to verify the active wallet account. Reconnect and try again.');
        return;
      }
      const contextError = validateResumeContext(
        saved,
        accountResult.address,
        networkResult.error ? null : networkResult.networkPassphrase ?? null,
        publicKey,
        networkPassphrase,
      );
      if (contextError === 'account') {
        setMessage('The active wallet account does not match the account that submitted this transaction.');
        return;
      }
      if (networkResult.error || !networkResult.networkPassphrase) {
        setMessage('Unable to verify the active wallet network. Reconnect and try again.');
        return;
      }
      if (contextError === 'network') {
        setMessage('The active wallet network does not match this saved transaction.');
        return;
      }
      startPolling(saved.hash, new SorobanRpc.Server(rpcUrl));
    } catch {
      setMessage('Unable to verify the active wallet context.');
    } finally {
      setVerifying(false);
    }
  }

  if (!saved) return null;

  const statusMessage =
    state.status === 'success'
      ? 'Transaction confirmed on-chain.'
      : state.status === 'failed'
        ? state.errorMessage ?? 'Transaction failed on-chain.'
        : state.status === 'timeout'
          ? 'Status is unknown; use the explorer to continue tracking.'
          : state.status === 'confirming'
            ? 'Checking transaction status…'
            : null;

  return (
    <section className="w-full max-w-lg rounded-xl border border-blue-700 bg-blue-950/30 p-4 text-sm text-blue-100">
      <p className="font-semibold">Saved transaction available</p>
      <p className="mt-1 break-all font-mono text-xs text-blue-200">{saved.hash}</p>
      <p className="mt-1 text-xs text-blue-300">{saved.networkName} · Resume only checks the submitted hash; it does not resubmit.</p>
      {message && <p role="alert" className="mt-2 text-xs text-red-300">{message}</p>}
      {statusMessage && <p className="mt-2 text-xs">{statusMessage}</p>}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={resume}
          disabled={verifying || state.status === 'confirming'}
          className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          {verifying ? 'Verifying…' : 'Resume tracking'}
        </button>
        {state.explorerUrl && (
          <a
            href={state.explorerUrl}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg border border-blue-600 px-3 py-2 text-xs font-semibold"
          >
            Explorer
          </a>
        )}
        <button
          type="button"
          onClick={() => {
            clearSavedTransaction();
            setSaved(null);
          }}
          className="ml-auto text-xs text-blue-300 underline"
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}
