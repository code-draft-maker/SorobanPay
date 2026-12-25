# Testnet Deployment Health Gate

After a testnet rollout in [`.github/workflows/testnet-deploy.yml`](../.github/workflows/testnet-deploy.yml), [`scripts/testnet-health-gate.sh`](../scripts/testnet-health-gate.sh) runs a read-only smoke check and blocks workflow success if any check fails.

## Checks Performed
1. **Network & RPC**: Confirms `STELLAR_NETWORK=testnet` and verifies Soroban RPC `getHealth` returns `"status":"healthy"`.
2. **Frontend**: Confirms `FRONTEND_URL` returns HTTP `200` and includes the deployed `CONTRACT_ID`.
3. **Backend (optional)**: If `BACKEND_HEALTH_URL` is set, confirms it returns HTTP `200`.
4. **Contract**: Runs a read-only `stellar contract invoke --simulate-only` check against `CONTRACT_ID` on `testnet` to confirm the contract is reachable.

## Configuration
- `CONTRACT_ID` (required): Deployed Soroban contract ID.
- `FRONTEND_URL` (required): Deployed frontend base URL.
- `BACKEND_HEALTH_URL` (optional): Backend health endpoint URL.
- `RPC_URL` (default: `https://soroban-testnet.stellar.org`): Soroban RPC endpoint.
- `STELLAR_NETWORK` (default: `testnet`): Target network.
- `STELLAR_IDENTITY` (default: `alice`): Stellar CLI identity used for simulation.
