# SorobanPay — Event Schema Compatibility and Deprecation Policy

This document defines the rules for evolving `SubscriptionProtocol` on-chain event schemas without silently breaking indexers, webhooks, or other off-chain consumers.

For the canonical XDR types, topic layouts, and payload definitions, see [event-schema.md](event-schema.md).

---

## 1. Compatibility Rules

Indexers depend on exact `topic` positions and `value` XDR types. Changes are classified as **backward-compatible** or **breaking**:

### Backward-Compatible Changes (Allowed in Minor/Patch Releases)
- Adding a **new event type** with a distinct `topic[0]` discriminant symbol.
- Appending **new optional fields** to the end of a `SCV_VEC` payload (only when consumers ignore trailing elements).
- Adding **documentation or clarifications** that do not alter wire encoding.

### Breaking Changes (Require Major Version & Deprecation Window)
- Renaming or removing an existing `topic[0]` discriminant symbol.
- Reordering, removing, or changing the `ScVal` type of any `topic[i]` element.
- Changing the `ScVal` discriminant of `value` (e.g., `SCV_I128` to `SCV_VEC`) or reordering existing `SCV_VEC` elements.
- Changing amount scaling/decimals or address encoding semantics.
- Introducing secrets or personally identifying data (PII) into event topics or payloads.

---

## 2. Version Signaling

- **Contract-level versioning:** Major schema transitions must be accompanied by `contract_deployed` or `contract_migrated` events so indexers can correlate ledger ranges with schema versions.
- **Topic-level versioning (when breaking an existing event):** Introduce a new `topic[0]` symbol (e.g., `executed_v2`) rather than mutating the existing symbol's payload shape in place.
- **Schema reference:** Every schema change must update [event-schema.md](event-schema.md) and its [Changelog](event-schema.md#changelog) in the same PR.

---

## 3. Deprecation Windows

When a breaking event schema change is necessary:
1. **Announce:** Mark the legacy event as deprecated in [event-schema.md](event-schema.md) and `CHANGELOG.md` with a target removal date/ledger.
2. **Dual-Emit / Parallel Support:** Support both the legacy event (or `v1` topic) and the new event (`v2` topic) for at least **30 days** (or one full release cycle, whichever is longer) on testnet/mainnet before removing the legacy event.
3. **Sunset:** Remove the deprecated event only after the deprecation window closes and downstream indexers have migrated.

---

## 4. Review Checklist

Before merging any PR that adds or modifies an event in `contracts/`:

- [ ] **Contract as source of truth:** Event reflects on-chain state accurately without off-chain assumptions.
- [ ] **No secrets or PII:** Topics and payloads contain only public addresses, amounts, and protocol identifiers.
- [ ] **Compatibility verified:** Change is backward-compatible, or follows the breaking-change version signaling and 30-day deprecation window.
- [ ] **Schema reference updated:** [event-schema.md](event-schema.md) reflects the exact `topic` and `value` XDR types.
- [ ] **Tests updated:** Contract and/or indexer tests cover the emitted event shape.
