import { useCallback, useEffect, useRef, useState } from 'react';
import { SorobanRpc } from '@stellar/stellar-sdk';
import { NETWORK_NAME } from '@/constants/network';

export type PollerStatus = 'idle' | 'confirming' | 'success' | 'failed' | 'timeout';

export interface TransactionPollerState {
  status: PollerStatus;
  txHash: string | null;
  errorMessage: string | null;
  explorerUrl: string | null;
}

export interface UseTransactionPollerOptions {
  rpcUrl?: string;
  onSuccess?: (txHash: string) => void;
  onFailed?: (errorMessage: string, txHash: string) => void;
  onTimeout?: (txHash: string, explorerUrl: string) => void;
}

const INITIAL_DELAY_MS = 2_000;
const BACKOFF_FACTOR = 1.5;
const MAX_DELAY_MS = 10_000;
const POLL_TIMEOUT_MS = 60_000;

export function buildExplorerUrl(txHash: string, networkName = NETWORK_NAME): string {
  const network = networkName === 'Mainnet' ? 'public' : 'testnet';
  return `https://stellar.expert/explorer/${network}/tx/${txHash}`;
}

export function extractFailureMessage(
  response: SorobanRpc.Api.GetTransactionResponse,
): string {
  if (response.status !== SorobanRpc.Api.GetTransactionStatus.FAILED) {
    return 'Transaction failed';
  }
  const failedResponse = response as SorobanRpc.Api.GetFailedTransactionResponse;
  const metaXdr = failedResponse.resultMetaXdr;
  if (!metaXdr) return 'Transaction failed on-chain (no result metadata available)';
  const metaStr = typeof metaXdr === 'string' ? metaXdr : metaXdr.toXDR('base64');
  const codeMatch = metaStr.match(
    /Error\(Contract,\s*#(\d+)\)|contract\s+error[:\s#]+(\d+)|ContractError\((\d+)\)/i,
  );
  if (codeMatch) {
    const code = codeMatch[1] ?? codeMatch[2] ?? codeMatch[3];
    return `Transaction failed on-chain: contract error #${code}`;
  }
  return 'Transaction failed on-chain (details unavailable)';
}

export function useTransactionPoller(
  options: UseTransactionPollerOptions = {},
): {
  state: TransactionPollerState;
  startPolling: (txHash: string, server: SorobanRpc.Server) => () => void;
  refresh: () => void;
  reset: () => void;
} {
  const { onSuccess, onFailed, onTimeout } = options;
  const [state, setState] = useState<TransactionPollerState>({
    status: 'idle',
    txHash: null,
    errorMessage: null,
    explorerUrl: null,
  });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRef = useRef(false);
  const lastRequestRef = useRef<{ txHash: string; server: SorobanRpc.Server } | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const startPolling = useCallback(
    (txHash: string, server: SorobanRpc.Server) => {
      clearTimer();
      activeRef.current = true;
      lastRequestRef.current = { txHash, server };
      const explorerUrl = buildExplorerUrl(txHash);
      setState({ status: 'confirming', txHash, errorMessage: null, explorerUrl });
      const startedAt = Date.now();
      let delay = INITIAL_DELAY_MS;

      const finish = (status: PollerStatus, errorMessage: string | null = null) => {
        if (!activeRef.current) return;
        activeRef.current = false;
        clearTimer();
        setState((previous) => ({ ...previous, status, errorMessage }));
        if (status === 'success') onSuccess?.(txHash);
        if (status === 'failed') onFailed?.(errorMessage ?? 'Transaction failed', txHash);
        if (status === 'timeout') onTimeout?.(txHash, explorerUrl);
      };

      const poll = async () => {
        if (!activeRef.current) return;
        if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
          finish('timeout');
          return;
        }
        try {
          const response = await server.getTransaction(txHash);
          if (!activeRef.current) return;
          if (response.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
            finish('success');
            return;
          }
          if (response.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
            finish('failed', extractFailureMessage(response));
            return;
          }
        } catch {
          // RPC/SDK failures are retriable while the bounded poll is active.
        }
        if (!activeRef.current) return;
        delay = Math.min(delay * BACKOFF_FACTOR, MAX_DELAY_MS);
        timerRef.current = setTimeout(() => void poll(), delay);
      };

      timerRef.current = setTimeout(() => void poll(), INITIAL_DELAY_MS);
      return () => {
        activeRef.current = false;
        clearTimer();
      };
    },
    [clearTimer, onSuccess, onFailed, onTimeout],
  );

  const refresh = useCallback(() => {
    const request = lastRequestRef.current;
    if (request) startPolling(request.txHash, request.server);
  }, [startPolling]);

  const reset = useCallback(() => {
    activeRef.current = false;
    clearTimer();
    lastRequestRef.current = null;
    setState({ status: 'idle', txHash: null, errorMessage: null, explorerUrl: null });
  }, [clearTimer]);

  useEffect(() => () => {
    activeRef.current = false;
    clearTimer();
  }, [clearTimer]);

  return { state, startPolling, refresh, reset };
}
