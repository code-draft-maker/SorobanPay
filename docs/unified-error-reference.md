# Unified Error Reference

This reference maps common SorobanPay errors across the **Frontend / Wallet**, **Backend API**, and **Soroban Contract** layers to user-safe explanations, non-sensitive diagnostics, and recovery steps.

> **Safety & Privacy:** Never log or surface private keys, seed phrases, API secrets, bearer tokens, or personally identifying information (PII) in error messages or diagnostics. The Soroban contract remains the source of truth for on-chain state.

## 1. Frontend & Wallet Errors

| Code / Pattern | Source Layer | User-Safe Explanation | Diagnostic Info (Safe) | Recommended Recovery |
| --- | --- | --- | --- | --- |
| `WALLET_NOT_CONNECTED` | Frontend / Wallet | "Please connect your Stellar wallet to continue." | `walletProvider`, `networkPassphrase` | Prompt user to connect Freighter or supported wallet; verify network matches. |
| `USER_REJECTED_SIGNATURE` | Frontend / Wallet | "Transaction signing was cancelled in your wallet." | `actionType`, `txContext` | Allow user to retry signing; do not auto-resubmit. |
| `NETWORK_MISMATCH` | Frontend / Wallet | "Your wallet is connected to the wrong Stellar network." | `expectedNetwork`, `walletNetwork` | Instruct user to switch wallet network (e.g., Testnet vs. Mainnet). |
| `TX_SUBMISSION_TIMEOUT` | Frontend / RPC | "The network took too long to confirm your transaction." | `txHash` (if generated), `rpcEndpoint` | Check transaction status via Horizon/Soroban RPC before retrying to avoid duplicates. |

## 2. Backend API Errors

| HTTP Status / Code | Source Layer | User-Safe Explanation | Diagnostic Info (Safe) | Recommended Recovery |
| --- | --- | --- | --- | --- |
| `400` / `VALIDATION_ERROR` | Backend API | "Some request fields are invalid. Please check your input." | `requestId`, `fieldErrors` (field names only) | Fix invalid parameters and resend request. |
| `401` / `UNAUTHORIZED` | Backend API | "Authentication failed. Please sign in again." | `requestId`, `authScheme` | Refresh session or API token; never log token values. |
| `403` / `FORBIDDEN` | Backend API | "You do not have permission to perform this action." | `requestId`, `tenantId` (opaque ID) | Verify tenant/role permissions. |
| `409` / `IDEMPOTENCY_CONFLICT` | Backend API | "This request conflicts with an already-processed operation." | `requestId`, `idempotencyKeyHash` | Fetch the existing resource state instead of retrying. |
| `429` / `RATE_LIMITED` | Backend API | "Too many requests. Please wait a moment and try again." | `requestId`, `retryAfterSeconds` | Back off exponentially using the `Retry-After` header. |
| `502` / `503` / `UPSTREAM_UNAVAILABLE` | Backend API | "A downstream service is temporarily unavailable." | `requestId`, `upstreamService` | Retry with jittered exponential backoff; check RPC failover status. |

## 3. Soroban Contract Errors

| Contract Error | Source Layer | User-Safe Explanation | Diagnostic Info (Safe) | Recommended Recovery |
| --- | --- | --- | --- | --- |
| `AlreadyInitialized` | Soroban Contract | "This contract instance is already configured." | `contractId`, `ledgerSequence` | Query on-chain state; do not re-initialize. |
| `Unauthorized` | Soroban Contract | "The signing account is not authorized for this contract action." | `contractId`, `functionName` | Ensure the transaction is signed by the required admin/owner address. |
| `InsufficientBalance` | Soroban Contract | "Insufficient token balance to complete this payment." | `contractId`, `assetCode` | Top up the account balance and retry. |
| `PaymentNotFound` / `SubscriptionNotFound` | Soroban Contract | "The requested payment or subscription could not be found on-chain." | `contractId`, `resourceId` | Verify the ID and sync off-chain indexer state with the contract. |
| `InvalidState` / `AlreadyCancelled` | Soroban Contract | "This operation is not valid for the current on-chain state." | `contractId`, `currentState` | Refresh state from the contract before presenting actions to the user. |
| `ResourceLimitExceeded` | Soroban Contract | "The transaction exceeded Soroban resource limits." | `contractId`, `txHash` | Re-simulate the transaction to obtain updated CPU/memory/footprint estimates. |
