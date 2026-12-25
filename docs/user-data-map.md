# SorobanPay — User-Data Map for Support and Privacy Requests

This document maps where user and merchant data lives across SorobanPay so support and privacy operators give accurate responses and never promise impossible deletion. For retention windows and deletion workflows, see the [Data Retention and Deletion Policy](./data-retention-and-deletion-policy.md).

---

## 1. Data Inventory and Storage Map

| Data Category | Storage Location | Lifecycle State | Retention Control | User-Facing Limitation |
| :--- | :--- | :--- | :--- | :--- |
| **On-Chain State & Events** | Stellar Ledger & Soroban Smart Contract (`contracts/`) | On-chain (source of truth) | Protocol-managed (ledger rent / TTL) | **Immutable.** Cannot be edited, scrubbed, or deleted by operators. |
| **Indexed Payment & Subscription Metadata** | PostgreSQL (`Payment`, `Subscription`, `Event`) | Indexed off-chain | 7 years statutory; PII pseudonymized (`DELETED_USER_<UUID>`) on request | Financial amounts, token contracts, and tx hashes remain for reconciliation. |
| **Webhook Deliveries & Endpoints** | PostgreSQL (`WebhookDelivery`, `WebhookEndpoint`) | Retained off-chain | 30 days (delivered), 90 days (failed); 14 days after endpoint removal | Delivery payloads and HTTP status codes are pruned automatically on schedule. |
| **Audit & Cancellation Records** | PostgreSQL (`AuditLog`, `CancellationAudit`) | Logged (append-only) | `AUDIT_RETENTION_YEARS` (default 7 years); suspended if `legalHold = true` | Cannot be deleted early while under statutory retention or active legal hold. |
| **Transient Tokens & Idempotency Keys** | Redis / In-memory cache | Cached | Automatic TTL (15m access, 7d refresh, 24h idempotency) or logout revocation | Cleared immediately on revocation or TTL expiry; no long-term archive. |
| **Application & Diagnostic Logs** | Structured log sinks (stdout / log aggregator) | Logged | Log-sink rotation; **no secrets or PII logged** | Support diagnostics must never request or log private keys, tokens, or raw PII. |

---

## 2. Support & Privacy Response Rules

1. **Contract as Source of Truth:** On-chain subscription and payment state in Soroban smart contracts is authoritative. Off-chain database records mirror on-chain events for querying and billing UX.
2. **No Impossible Deletion Promises:** Always inform requesters that Stellar ledger transactions and contract events are permanent and public; only off-chain PII and mutable records can be anonymized or purged.
3. **Log & Wallet Safety:** Never ask users for seed phrases, private keys, or session tokens, and never copy PII into support tickets or application logs.
4. **Escalation for Legal Holds:** If a deletion request targets records with `legalHold = true`, defer pruning and route to Security & Compliance per the [Data Retention and Deletion Policy](./data-retention-and-deletion-policy.md).
