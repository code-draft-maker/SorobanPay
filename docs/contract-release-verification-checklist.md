# Contract Release Verification Checklist

This checklist provides repeatable pre-deploy and post-deploy verification steps for SorobanPay contract releases across `testnet` and `mainnet`. The on-chain contract remains the source of truth for state, version, schema, and admin configuration.

> **Related Guides:**
> - [Contract Upgrade Approval and Verification Checklist](./contract-upgrade-approval-and-verification-checklist.md)
> - [Release Process](./release-process.md)
> - [Deployment Guide](./deployment.md)

---

## 1. Pre-Deploy Verification

Run these checks before installing or deploying the contract Wasm:

- [ ] **Network & RPC Target**: Confirm the target network (`testnet` or `mainnet`) and RPC endpoint match the release ticket:
  ```bash
  stellar network ls
  ```
- [ ] **Wasm Build & SHA-256 Identity**: Build, optimize, and record the Wasm SHA-256 digest:
  ```bash
  stellar contract build --manifest-path contracts/subscription/Cargo.toml
  stellar contract optimize --wasm target/wasm32-unknown-unknown/release/subscription.wasm
  sha256sum target/wasm32-unknown-unknown/release/subscription.optimized.wasm
  ```
- [ ] **Address & Admin Verification**: Confirm the target contract ID (for upgrades) and intended admin public address. Never log private keys, seed phrases, or personally identifying data.
- [ ] **Schema & Version Baseline**: Confirm the expected `CURRENT_SCHEMA_VERSION` and contract version in the release tag, and verify upgrade tests pass:
  ```bash
  cargo test --manifest-path contracts/subscription/Cargo.toml --features upgrade-test -- upgrade
  ```

---

## 2. Post-Deploy Verification

Run these checks immediately after deployment or upgrade on the target network:

- [ ] **On-Chain Wasm Hash**: Verify the deployed contract's Wasm hash matches the recorded SHA-256 digest.
- [ ] **Version & Schema Query**: Query the contract's on-chain version and schema version:
  ```bash
  stellar contract invoke --id <CONTRACT_ID> --network <testnet|mainnet> -- version
  ```
- [ ] **Admin & State Sanity Check**: Query the on-chain admin address and confirm it matches the expected multisig or operator public address:
  ```bash
  stellar contract invoke --id <CONTRACT_ID> --network <testnet|mainnet> -- get_admin
  ```
- [ ] **Read-Only Smoke Check**: Execute a read-only contract call (e.g., querying a known or sentinel subscription ID) to confirm expected decoding and API behavior.

---

## 3. Evidence to Retain

Record the following non-sensitive artifacts in the release ticket or deployment log:

- Git commit SHA and release tag
- Network name (`testnet` or `mainnet`) and RPC endpoint identifier
- Optimized Wasm SHA-256 digest
- Deployed contract ID and deployment/upgrade transaction hash(es)
- Outputs of post-deploy `version` and `get_admin` queries (public addresses only; no secrets, tokens, or PII)

---

## 4. Stop Condition

**HALT immediately** if any of the following occur:

- The on-chain `version` or schema version does not match the expected release version.
- The on-chain `get_admin` address does not match the expected operator/multisig address.
- Any read-only smoke check fails to decode state or returns an unexpected schema/deserialization error.

**Required Action on Stop:**
1. Do **not** promote the release to `mainnet` or route user traffic to the contract.
2. Do **not** re-run `migrate()` without root-cause analysis.
3. Retain all command outputs and transaction hashes, and follow the rollback procedure in [Operations Runbook](./operations.md).
