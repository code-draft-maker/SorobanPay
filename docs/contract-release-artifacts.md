# Reproducible contract release artifacts

When a GitHub Release is published for a tag, `.github/workflows/contract-release-artifacts.yml` checks out that tag, builds the subscription contract with the tracked `Cargo.lock`, and attaches these assets to the release:

- `soroban_subscription_contract.wasm`
- `contract-release-metadata.json` with the source commit, tag, Rust compiler, Cargo version, target, profile, build command, and WASM SHA-256 digest
- `rustc-version.txt` and `cargo-version.txt`
- `SHA256SUMS`

The build command is:

```bash
cargo build --locked \
  --manifest-path contracts/subscription/Cargo.toml \
  --target wasm32-unknown-unknown \
  --release
```

To verify a downloaded WASM asset and checksum file placed in the same directory:

```bash
sha256sum --check SHA256SUMS
```

To reproduce the artifact, check out the `source_commit` recorded in `contract-release-metadata.json`, install the exact Rust version shown in `rustc-version.txt` with the `wasm32-unknown-unknown` target, and run the recorded build command. Compare the resulting WASM digest with `wasm_sha256` in the metadata. Release builds use no deployment credentials or other secrets.
