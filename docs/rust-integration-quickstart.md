# Rust Integration Quickstart

This guide provides a minimal, reproducible example for external Rust developers to construct, simulate, and test invocations against a deployed SorobanPay subscription contract.

## Pinned SDK & Dependencies

Pin `soroban-sdk` to match the contract's host interface (`22.0.0` in [`contracts/subscription/Cargo.toml`](../contracts/subscription/Cargo.toml)):

```toml
[dependencies]
soroban-sdk = "22.0.0"

[dev-dependencies]
soroban-sdk = { version = "22.0.0", features = ["testutils"] }
```

## Network & Authorization Configuration

Set the target network and contract identifiers via environment variables (never hardcode or log secret keys):

- `SOROBAN_RPC_URL`: e.g. `https://soroban-testnet.stellar.org`
- `SOROBAN_NETWORK_PASSPHRASE`: `Test SDF Network ; September 2015` (Testnet) or `Public Global Stellar Network ; September 2015` (Mainnet)
- `SOROBAN_CONTRACT_ID`: Deployed SorobanPay subscription contract address (`C...`)

State-mutating calls (such as `create_subscription`, `cancel_subscription`, or `charge`) require `require_auth()` from the caller/subscriber or merchant. Read-only queries (such as `get_subscription`) do not require authorization.

## Minimal Reproducible Example (Testnet / Simulation)

Using `soroban_sdk::Env` and the generated contract client:

```rust
use soroban_sdk::{
    testutils::Address as _,
    Address, Env, String,
};

// Import or generate the contract client via `soroban_sdk::contractimport!`
// soroban_sdk::contractimport!(file = "../target/wasm32-unknown-unknown/release/soroban_subscription_contract.wasm");

pub fn simulate_subscription_flow(env: &Env, contract_id: &Address) {
    // In unit/integration tests, mock auths; in production, sign the simulated
    // transaction footprint with the caller's wallet/keypair before submitting.
    env.mock_all_auths();

    let subscriber = Address::generate(env);
    let merchant = Address::generate(env);
    let token = Address::generate(env);

    // Construct arguments for `create_subscription`
    let amount: i128 = 10_000_000; // 1.0000000 XLM (7 decimals)
    let interval_seconds: u64 = 2_592_000; // 30 days
    let _label = String::from_str(env, "pro-plan");

    // Invoke via generated Client (e.g., `Client::new(env, contract_id)`)
    // let sub_id = client.create_subscription(&subscriber, &merchant, &token, &amount, &interval_seconds);
    // let sub = client.get_subscription(&sub_id);
}
```

### CLI Simulation Equivalent

You can also simulate a read-only call against Testnet without submitting a transaction or exposing secrets:

```bash
stellar contract invoke \
  --id "$SOROBAN_CONTRACT_ID" \
  --network testnet \
  --source-account "$SOROBAN_PUBLIC_KEY" \
  --send=no \
  -- get_subscription --subscription_id 1
```

## Expected Non-Secret Outputs

A successful simulation or invocation returns structured contract data without any secret keys or PII:

```json
{
  "id": 1,
  "status": "Active",
  "amount": "10000000",
  "interval_seconds": 2592000
}
```

If the subscription does not exist or authorization is missing, the contract returns a structured error (e.g. `Error(Contract, #...)` or `HostError: Error(Auth, InvalidAction)`).
