#!/usr/bin/env bash
# Automated testnet deployment health gate after rollout.
# Verifies configured network, contract metadata/reachability, frontend, and optional backend health.
# Does not log secrets or personally identifying data.

set -euo pipefail

CONTRACT_ID="${CONTRACT_ID:-}"
FRONTEND_URL="${FRONTEND_URL:-}"
BACKEND_HEALTH_URL="${BACKEND_HEALTH_URL:-}"
STELLAR_NETWORK="${STELLAR_NETWORK:-testnet}"
STELLAR_IDENTITY="${STELLAR_IDENTITY:-alice}"
RPC_URL="${RPC_URL:-https://soroban-testnet.stellar.org}"
NETWORK_PASSPHRASE="${NETWORK_PASSPHRASE:-Test SDF Network ; September 2015}"

CURL_BIN="${CURL_BIN:-curl}"
STELLAR_BIN="${STELLAR_BIN:-stellar}"

fail() {
  echo "::error::$1" >&2
  exit 1
}

if [ -z "$CONTRACT_ID" ]; then
  fail "CONTRACT_ID is required for the testnet health gate"
fi

if [ -z "$FRONTEND_URL" ]; then
  fail "FRONTEND_URL is required for the testnet health gate"
fi

if [ "$STELLAR_NETWORK" != "testnet" ]; then
  fail "Expected STELLAR_NETWORK=testnet, got '$STELLAR_NETWORK'"
fi

echo "Running testnet health gate (network=$STELLAR_NETWORK)"

# 1. Verify Soroban RPC health
RPC_HEALTH=$("$CURL_BIN" -sf -X POST "$RPC_URL" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' 2>/dev/null || true)

if [ -z "$RPC_HEALTH" ] || ! echo "$RPC_HEALTH" | grep -q '"status":"healthy"'; then
  fail "Soroban RPC health check failed at $RPC_URL"
fi
echo "RPC healthy ($RPC_URL)"

# 2. Verify frontend reachability (HTTP 200) and contract ID injection
HTTP_STATUS=$("$CURL_BIN" -s -o /dev/null -w "%{http_code}" "$FRONTEND_URL" || echo "000")
if [ "$HTTP_STATUS" != "200" ]; then
  fail "Frontend returned HTTP $HTTP_STATUS (expected 200) at $FRONTEND_URL"
fi
echo "Frontend reachable (HTTP 200)"

PAGE_CONTENT=$("$CURL_BIN" -sf "$FRONTEND_URL" || true)
if ! echo "$PAGE_CONTENT" | grep -q "$CONTRACT_ID"; then
  fail "Configured CONTRACT_ID not found in frontend response"
fi
echo "Contract ID present in frontend"

# 3. Verify optional backend health endpoint
if [ -n "$BACKEND_HEALTH_URL" ]; then
  BACKEND_STATUS=$("$CURL_BIN" -s -o /dev/null -w "%{http_code}" "$BACKEND_HEALTH_URL" || echo "000")
  if [ "$BACKEND_STATUS" != "200" ]; then
    fail "Backend health check returned HTTP $BACKEND_STATUS (expected 200)"
  fi
  echo "Backend healthy (HTTP 200)"
fi

# 4. Verify contract metadata/reachability on testnet via read-only simulation
CONTRACT_CHECK=$("$STELLAR_BIN" contract invoke \
  --id "$CONTRACT_ID" \
  --source "$STELLAR_IDENTITY" \
  --network "$STELLAR_NETWORK" \
  --simulate-only \
  -- subscribe \
  --subscriber GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA \
  --merchant   GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB \
  --token      CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC \
  --amount     1 \
  --interval   86400 2>&1 || true)

if [ -z "$CONTRACT_CHECK" ] || echo "$CONTRACT_CHECK" | grep -qi "not found\|contract not found"; then
  fail "Contract $CONTRACT_ID not found on $STELLAR_NETWORK"
fi
echo "Contract reachable on $STELLAR_NETWORK ($CONTRACT_ID)"

# 5. Publish concise result
echo "Testnet health gate passed: network=$STELLAR_NETWORK contract=$CONTRACT_ID"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Testnet Health Gate: PASSED"
    echo "- **Network:** \`$STELLAR_NETWORK\` (\`$NETWORK_PASSPHRASE\`)"
    echo "- **Contract ID:** \`$CONTRACT_ID\`"
    echo "- **Frontend:** HTTP 200"
    if [ -n "$BACKEND_HEALTH_URL" ]; then
      echo "- **Backend:** HTTP 200"
    fi
  } >> "$GITHUB_STEP_SUMMARY"
fi
