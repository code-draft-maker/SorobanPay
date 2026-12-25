# Soroban contract compatibility and storage invariants

## Supported toolchain

The contract pins `soroban-sdk` 22.x in `Cargo.toml` and locks dependencies in
`Cargo.lock`. This is the supported host interface generation. A future SDK
major version is not supported until contract unit, property, and upgrade
fixtures are reviewed against that version. Older host generations are excluded
because their serialization and resource behavior are not part of the supported
matrix.

For a compatibility review, record the Rust toolchain, SDK lockfile version,
Soroban host version, target, and results for both native tests and optimized
WASM builds. This repository workflow does not run that matrix in this change.

## Persistent storage lifecycle

Subscription records, merchant indexes, and subscriber rosters are persistent
and use the same minimum and maximum TTL extension policy. Subscribe and update
extend the active subscription entry; subscribe and transfer extend enumeration
records; cancellation removes subscription, index, and roster entries. Tests
should advance ledger sequence around the extension threshold and verify the
active record remains readable and cancelled records are not enumerated.

## Authority and fee recipient invariants

The administrator must be an external address. A protocol fee recipient cannot
be the contract address, which would trap funds in the contract. Migration
checks the stored administrator before updating schema version, and fee
configuration validates its recipient before writing configuration.
