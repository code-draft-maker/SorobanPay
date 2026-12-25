# Merchant API Pagination Guide

This guide explains how to consume cursor-based and paginated endpoints in the SorobanPay Merchant API without skipping or duplicating records when new on-chain or off-chain events arrive.

> **Source of Truth**: On-chain Soroban contract state is always authoritative. API cursors index projected off-chain views and should never be used to infer finality or bypass wallet/contract verification.

---

## Stability Guarantees by Endpoint

| Endpoint | Pagination Model | Ordering | Stability Guarantee |
|---|---|---|---|
| `GET /api/payments` | Cursor (`cursor`, `limit`) | `(createdAt DESC, id DESC)` | **Keyset-stable**: newly arriving payments prepend without shifting existing pages. |
| `GET /api/subscriptions` | Cursor (`cursor`, `limit`) | `(updatedAt DESC, id DESC)` | **Keyset-stable**: updates to older subscriptions may move them to the front; deduplicate by `id`. |
| `GET /api/analytics/payments` | Cursor (`cursor`, `limit`) | `(ledgerSequence ASC, id ASC)` | **Append-only**: historical ledger records are immutable; safe for incremental sync. |
| `GET /api/audit-logs` | Offset (`offset`, `limit`) | `(timestamp DESC, id DESC)` | **Snapshot-unstable**: new logs can shift offsets; use narrow time windows (`from`/`to`). |

---

## Request & Response Examples

### 1. Next-Page Traversal

Pass the `nextCursor` returned by the previous response as the `cursor` query parameter.

**Request**
```bash
curl -G "https://api.sorobanpay.example.com/api/payments" \
  -H "Authorization: Bearer <jwt>" \
  --data-urlencode "limit=2" \
  --data-urlencode "cursor=eyJjcmVhdGVkQXQiOiIyMDI2LTEyLTE4VDEyOjAwOjAwWiIsImlkIjoicGF5XzEwMiJ9"
```

**Response (`200 OK`)**
```json
{
  "data": [
    { "id": "pay_101", "status": "settled", "amount": "25000000" },
    { "id": "pay_100", "status": "settled", "amount": "10000000" }
  ],
  "pagination": {
    "nextCursor": "eyJjcmVhdGVkQXQiOiIyMDI2LTEyLTE4VDExOjU1OjAwWiIsImlkIjoicGF5XzEwMCJ9",
    "hasMore": true
  }
}
```

### 2. Empty-Page Handling

When no more records match, `data` is `[]`, `nextCursor` is `null`, and `hasMore` is `false`. Stop paginating when `hasMore === false` or `nextCursor === null`.

**Request**
```bash
curl -G "https://api.sorobanpay.example.com/api/payments" \
  -H "Authorization: Bearer <jwt>" \
  --data-urlencode "limit=2" \
  --data-urlencode "cursor=eyJjcmVhdGVkQXQiOiIyMDI2LTEyLTE4VDExOjU1OjAwWiIsImlkIjoicGF5XzEwMCJ9"
```

**Response (`200 OK`)**
```json
{
  "data": [],
  "pagination": {
    "nextCursor": null,
    "hasMore": false
  }
}
```

### 3. Restart & Recovery Behavior

If a consumer crashes or restarts mid-sync:
1. **Persist the last processed `nextCursor`** (not individual item IDs) in durable storage.
2. **Resume from the persisted `cursor`** on startup.
3. **Deduplicate by record `id`** (idempotent upsert) in case the process crashed after receiving a page but before committing the cursor.
4. **Never log raw JWTs, merchant secrets, or PII** when recording cursor checkpoints.

```javascript
async function syncPayments(startCursor = null) {
  let cursor = startCursor;
  do {
    const url = new URL("https://api.sorobanpay.example.com/api/payments");
    url.searchParams.set("limit", "50");
    if (cursor) url.searchParams.set("cursor", cursor);

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${process.env.SOROBANPAY_JWT}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const { data, pagination } = await res.json();
    for (const item of data) {
      await upsertPaymentIdempotent(item);
    }

    cursor = pagination.nextCursor;
    if (cursor) await saveCheckpoint(cursor);
  } while (cursor);
}
```
