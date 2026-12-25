# Wallet Recovery Checklist (Account & Network Changes)

Use this checklist when recovering from an account switch, network mismatch, or pending transaction in SorobanPay. The Soroban smart contract is the source of truth for on-chain subscription and payment state.

---

## 1. Account Switch Recovery

| Step | Action | In-App State | Support Evidence |
| --- | --- | --- | --- |
| 1 | Confirm the active account in Freighter matches the intended subscriber address. | `useWallet().publicKey` reflects the active account; `isSubmitting` resets to `false`. | Redacted public key prefix/suffix (no seed phrases or private keys). |
| 2 | Wait for allowance and balance checks to finish for the new account. | Form re-queries balance and allowance; `AbortController` cancels any prior account's in-flight signing prompt. | Browser console/network status showing aborted stale request. |
| 3 | **Do not resubmit** an in-flight transaction from the previous account until you verify its on-chain status. | Submission modal is `idle`; previous draft inputs remain intact. | Transaction hash (if already broadcast) queried on Stellar Expert / Horizon / Soroban RPC. |

---

## 2. Network Mismatch Recovery

| Step | Action | In-App State | Support Evidence |
| --- | --- | --- | --- |
| 1 | Check the network banner/indicator in SorobanPay against Freighter's selected network (Testnet vs. Mainnet). | Network status indicator displays a mismatch warning and blocks submission. | Screenshot or log of expected vs. active network passphrase (no auth tokens). |
| 2 | Switch Freighter to the network configured for the current SorobanPay environment. | Wallet context refreshes; mismatch warning clears and contract calls target the configured RPC. | Updated network indicator state. |
| 3 | **Do not resubmit** if you switched networks mid-flow; re-verify the recipient, token, and amount before signing. | Form state resets submission status to `idle`. | Contract ID and transaction simulation result. |

---

## 3. Pending Transaction Recovery

| Step | Action | In-App State | Support Evidence |
| --- | --- | --- | --- |
| 1 | **Do not resubmit** while a transaction is pending or awaiting ledger inclusion. | Transaction detail panel shows `pending` / polling state. | Submitted transaction hash (`txHash`). |
| 2 | Check the transaction hash on-chain (Soroban RPC / Stellar Expert) to confirm `SUCCESS` or `FAILED`. | On-chain contract state is authoritative; UI poller updates once ledger closes. | Ledger sequence, `txHash`, and contract event/status. |
| 3 | Only initiate a new transaction if the prior `txHash` is confirmed `FAILED` or expired, and no subscription/payment state was recorded on-chain. | `isSubmitting` is `false` and subscription status reflects on-chain state. | Confirmed failure status for the prior `txHash` (never include PII or secrets in support tickets). |

---

## Related Documentation

- [Wallet Account Switching Safety & Lifecycle Boundary Guide](./wallet-account-switching-safety.md)
- [Offline Transaction Status Recovery](./offline-transaction-status-recovery.md)
- [Freighter Troubleshooting](./freighter-troubleshooting.md)
