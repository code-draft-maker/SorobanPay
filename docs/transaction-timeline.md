# Transaction Timeline

`TransactionTimeline` (`frontend/src/components/TransactionTimeline.tsx`) displays the 4-step on-chain confirmation journey after a subscription transaction is submitted:

1. Transaction signed in Freighter
2. Submitted to Stellar RPC
3. Included in ledger
4. Subscription active (with Stellar Expert link)

## Mobile & Accessibility Behavior

- **No horizontal overflow:** The timeline container uses `overflow-x-hidden`, `min-w-0`, and `flex-wrap` so step labels, timestamps, and explorer links wrap cleanly on narrow viewports.
- **Non-color status indicators:** Each step renders an explicit `Completed` or `Pending` text badge alongside its label so status is readable without relying on color alone.
- **Readable timestamps:** Step timestamps use `tabular-nums` and are omitted gracefully if `confirmedAt` is invalid.
