# SorobanPay Frontend

Next.js frontend for the SorobanPay recurring-payment protocol on Stellar/Soroban.

## Table of Contents

- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [Merchant table display preferences](#merchant-table-display-preferences)
- [Transaction builder interface](#transaction-builder-interface)
  - [How `buildAndSubmitSubscribe` works](#how-buildandsubmitsubscribe-works)
  - [Two-phase flow (recommended)](#two-phase-flow-recommended)
  - [Legacy all-in-one flow](#legacy-all-in-one-flow)
  - [Other exported builders](#other-exported-builders)
  - [How to extend the builder](#how-to-extend-the-builder)
- [Component overview](#component-overview)
- [Running tests](#running-tests)

---

## Quick start

```bash
cd frontend
cp .env.example .env.local   # fill in CONTRACT_ID, RPC_URL, etc.
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and connect your Freighter wallet.

---

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `NEXT_PUBLIC_CONTRACT_ID` | ✅ | Deployed SorobanPay contract address (C…). Run `bash deploy/deploy.sh` to get one. |
| `NEXT_PUBLIC_RPC_URL` | ✅ | Soroban RPC endpoint (e.g. `https://soroban-testnet.stellar.org`). |
| `NEXT_PUBLIC_NETWORK_PASSPHRASE` | ✅ | Stellar network passphrase matching the RPC target. |
| `NEXT_PUBLIC_NETWORK_NAME` | optional | Display label shown in the UI (`Testnet` / `Mainnet`). |

## Merchant table display preferences

The merchant portal remembers visible subscriber-table columns, the selected
sort column and direction, and rows per page in this browser's local
preferences. The default page size is 10; available sizes are 10, 25, 50, and
100. Use **Display preferences → Reset display preferences** to restore the
defaults. Preferences are local to the browser profile and are not synced.

These settings only change the client-side presentation of subscriptions
already loaded from the contract. **Load more** still fetches the next page of
events, and display preferences do not change the underlying subscription
data, payment eligibility, or wallet authorization. Search and status filters
remain temporary and are not persisted. No wallet credentials or subscriber
addresses are stored in these preferences.

---

## Transaction builder interface

All on-chain interactions are encapsulated in
[`src/lib/transaction_builder.ts`](src/lib/transaction_builder.ts).
The file exposes typed async functions that build, sign, and submit Soroban
transactions through Freighter without any global state.

### How `buildAndSubmitSubscribe` works

Every subscription builder follows the same five-step pipeline:

```
Step 1  getAccount(publicKey)
        Fetches the current account sequence number from the Soroban RPC.
        The TransactionBuilder needs this to construct a valid XDR envelope.

Step 2  TransactionBuilder.addOperation(contract.call('subscribe', …))
        Encodes the contract call with the five arguments (subscriber,
        merchant, token, amount, interval) converted to ScVal types.
        No network I/O at this point.

Step 3  server.prepareTransaction(tx)
        Sends a simulation request to the RPC. The RPC runs the contract
        in a sandbox, injects the exact resource fee, and returns updated
        XDR. This step also surfaces contract-level errors early (e.g.
        invalid interval, self-subscription) before asking the user to sign.

Step 4  signTx(preparedTx.toXDR(), networkPassphrase)
        Passes the prepared XDR to Freighter via wallet_manager.signTx().
        Freighter shows the user a signing prompt. Returns signed XDR on
        approval; throws on user rejection.

Step 5  server.sendTransaction(parsedTx)
        Submits the signed transaction to the RPC. The node returns a
        status of PENDING, DUPLICATE, or ERROR immediately. The function
        throws on ERROR; otherwise it returns the transaction hash plus the
        server instance for downstream polling.
```

### Two-phase flow (recommended)

`buildSignAndSubmitSubscribe` implements steps 1–5 and returns as soon as
the transaction is accepted by the RPC. The UI transitions to a "confirming"
state and polls via `useTransactionPoller`:

```ts
import { buildSignAndSubmitSubscribe } from '@/lib/transaction_builder';
import { useTransactionPoller } from '@/hooks/useTransactionPoller';

const { txHash, server } = await buildSignAndSubmitSubscribe(
  { subscriber, merchant, token, amount, interval },
  CONTRACT_ID,
  publicKey,
  NETWORK_PASSPHRASE,
  RPC_URL,
);

// Hand off to the poller — component renders a live progress indicator
useTransactionPoller.startPolling(txHash, server);
```

This approach is preferred for user-facing flows because:

- The UI can show an intermediate "confirming on-chain…" state.
- `useTransactionPoller` uses exponential back-off, reducing RPC load.
- Signing and submission errors are handled before confirmation polling begins.

### Resuming transaction tracking

After a subscription transaction is accepted by the RPC, SorobanPay stores only
the transaction hash, submitting account, network passphrase, and network name
locally so the `/subscribe` page can offer tracking after a refresh or route
change. Resume is always an explicit user action: it verifies the active
Freighter account and network, then polls the saved hash. It never signs or
submits the transaction again.

### Legacy all-in-one flow

`buildAndSubmitSubscribe` wraps `buildSignAndSubmitSubscribe` and additionally
polls in-process (fixed 1 s interval, 60 s timeout) until the transaction is
confirmed or times out. It returns only the confirmed `txHash`.

```ts
import { buildAndSubmitSubscribe } from '@/lib/transaction_builder';

// Blocks until confirmed or throws on timeout
const { txHash } = await buildAndSubmitSubscribe(
  { subscriber, merchant, token, amount, interval },
  CONTRACT_ID,
  publicKey,
  NETWORK_PASSPHRASE,
  RPC_URL,
);
```

> **Deprecated.** Prefer the two-phase approach above. The in-process poll
> uses a fixed 1 s interval and provides no intermediate UI feedback.

### Other exported builders

| Function | Contract entry point | Who authorises |
|---|---|---|
| `buildAndSubmitExecutePayment` | `execute_payment` | Merchant |
| `buildAndSubmitBatchExecutePayment` | `execute_payment` (sequential) | Merchant |

`buildAndSubmitBatchExecutePayment` iterates entries and calls
`buildAndSubmitExecutePayment` per subscriber. Failures are captured per-entry
and do not stop the batch — the caller receives a `BatchExecutePaymentResult`
with `successCount`, `failureCount`, and per-entry details.

When the on-chain `batch_execute_payment` entry point is deployed, the
client-side loop should be replaced with a single multi-operation transaction
for atomicity and lower fees.

### How to extend the builder

To wrap a new Soroban entry point (e.g. `pause(subscriber, merchant)`):

**1. Add parameter and result interfaces** near the top of the file,
following the `SubscribeParams` / `SubscribeResult` naming pattern:

```ts
export interface PauseParams {
  /** Subscriber Stellar G-address */
  subscriber: string;
  /** Merchant Stellar G-address */
  merchant: string;
}

export interface PauseResult {
  txHash: string;
}
```

**2. Validate all addresses** before any network calls using the helpers
from `validation.ts`:

```ts
if (!isValidGAddress(params.subscriber)) {
  throw new Error(`Invalid subscriber address: ${params.subscriber}`);
}
```

**3. Build the operation** with the correct ScVal conversions:

```ts
contract.call(
  'pause',
  new Address(params.subscriber).toScVal(),
  new Address(params.merchant).toScVal(),
)
```

Type mapping reference:

| TypeScript | ScVal conversion |
|---|---|
| `string` (G/C address) | `new Address(value).toScVal()` |
| `number` / `bigint` (i128) | `nativeToScVal(BigInt(value), { type: 'i128' })` |
| `number` / `bigint` (u64) | `nativeToScVal(BigInt(value), { type: 'u64' })` |
| `boolean` | `nativeToScVal(value, { type: 'bool' })` |

**4. Wrap `prepareTransaction` in a try/catch** and surface a readable error:

```ts
try {
  preparedTx = await server.prepareTransaction(tx);
} catch (err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  throw new Error(`Transaction preparation failed: ${msg}`);
}
```

**5. Choose a polling strategy:**

- Return `{ txHash, server }` early (like `buildSignAndSubmitSubscribe`) if
  the UI needs a live progress indicator.
- Poll in-process with `pollForConfirmation` (like `buildAndSubmitExecutePayment`)
  for simpler fire-and-forget flows.

**6. Export and wire up** the new function, then import it in the component
that needs it.

---

## Component overview

| Component | Location | Purpose |
|---|---|---|
| `SubscriptionForm` | `src/components/SubscriptionForm.tsx` | Full subscription creation form; calls `buildSignAndSubmitSubscribe` |
| `FeeEstimate` | `src/components/FeeEstimate.tsx` | Simulates the transaction and shows the estimated resource fee |
| `ShareQRCode` | `src/components/ShareQRCode.tsx` | Generates a QR code for a subscription payment link |
| `AddressBook` | `src/components/AddressBookModal.tsx` | Saved label ↔ address pairs, persisted in localStorage |

## Merchant payment reports

Open `/reports` with a connected merchant wallet to view payments for that
wallet. Choose the inclusive date range and status, then select **Authorize
reports with Freighter**. Freighter signs a one-time API challenge; the
resulting short-lived API token is kept in memory only and is cleared when the
connected wallet changes. No wallet secret or token is written to browser
storage or logs.

The report table and **Export CSV** use the same merchant, date, and status
filters. CSV exports are streamed by the API; browsers with the File System
Access API can save the stream without buffering the full file. Other browsers
use a standard blob download. Amounts remain decimal strings in the display,
and the CSV contains both human-readable and raw integer amounts.

---

## Running tests

```bash
# Unit tests (Jest)
cd frontend
npm test

# End-to-end tests (Playwright)
npm run test:e2e
```

Individual test files for the transaction builder:

```
src/lib/transaction_builder.test.ts              # subscribe happy path
src/lib/transaction_builder.execute_payment.test.ts
src/lib/transaction_builder.timeout.test.ts
src/lib/transaction_builder.rpc-failures.test.ts
src/lib/transaction_builder.scval.test.ts        # ScVal encoding edge cases
```


## Transaction Activity Persistence

`App.tsx` wraps the router with `TransactionActivityProvider` and renders `TransactionActivityCenter` outside `<Routes>` so pending and finalized transaction statuses remain visible across route changes, linked to their original transaction hash and network, and can be dismissed once finalized.
