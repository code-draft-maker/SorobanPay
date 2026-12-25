#!/usr/bin/env bash
# Focused automated tests for scripts/testnet-health-gate.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
GATE_SCRIPT="$REPO_ROOT/scripts/testnet-health-gate.sh"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

MOCK_CURL="$TMP_DIR/mock_curl"
MOCK_STELLAR="$TMP_DIR/mock_stellar"

cat > "$MOCK_CURL" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
ARGS="$*"
if [[ "$ARGS" == *"getHealth"* ]]; then
  if [ "${MOCK_RPC_HEALTH:-ok}" = "ok" ]; then
    echo '{"jsonrpc":"2.0","id":1,"result":{"status":"healthy"}}'
    exit 0
  fi
  echo '{"jsonrpc":"2.0","id":1,"error":{"message":"unhealthy"}}'
  exit 0
fi

if [[ "$ARGS" == *"-w %{http_code}"* ]]; then
  if [[ "$ARGS" == *"https://backend.example.com/health"* ]]; then
    echo "${MOCK_BACKEND_STATUS:-200}"
  else
    echo "${MOCK_FRONTEND_STATUS:-200}"
  fi
  exit 0
fi

if [[ "$ARGS" == *"https://frontend.example.com"* ]]; then
  echo "${MOCK_FRONTEND_BODY:-<html>C123TESTCONTRACT</html>}"
  exit 0
fi

exit 1
EOF
chmod +x "$MOCK_CURL"

cat > "$MOCK_STELLAR" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [ "${MOCK_CONTRACT_FOUND:-yes}" = "yes" ]; then
  echo "Simulation validation error (contract reachable)"
  exit 0
fi
echo "error: contract not found"
exit 1
EOF
chmod +x "$MOCK_STELLAR"

assert_fails() {
  local desc="$1"
  shift
  if "$@" >/dev/null 2>&1; then
    echo "FAIL: expected failure for: $desc" >&2
    exit 1
  fi
  echo "PASS (failed as expected): $desc"
}

# 1. Successful path (with backend health URL and GITHUB_STEP_SUMMARY)
SUMMARY_FILE="$TMP_DIR/summary.md"
CONTRACT_ID="C123TESTCONTRACT" \
FRONTEND_URL="https://frontend.example.com" \
BACKEND_HEALTH_URL="https://backend.example.com/health" \
CURL_BIN="$MOCK_CURL" \
STELLAR_BIN="$MOCK_STELLAR" \
GITHUB_STEP_SUMMARY="$SUMMARY_FILE" \
bash "$GATE_SCRIPT" >/dev/null

if ! grep -q "Testnet Health Gate: PASSED" "$SUMMARY_FILE"; then
  echo "FAIL: expected summary output in GITHUB_STEP_SUMMARY" >&2
  exit 1
fi
echo "PASS: successful path"

# 2. Boundary / failure cases
assert_fails "missing CONTRACT_ID" \
  env CONTRACT_ID="" FRONTEND_URL="https://frontend.example.com" CURL_BIN="$MOCK_CURL" STELLAR_BIN="$MOCK_STELLAR" bash "$GATE_SCRIPT"

assert_fails "missing FRONTEND_URL" \
  env CONTRACT_ID="C123TESTCONTRACT" FRONTEND_URL="" CURL_BIN="$MOCK_CURL" STELLAR_BIN="$MOCK_STELLAR" bash "$GATE_SCRIPT"

assert_fails "non-testnet STELLAR_NETWORK" \
  env CONTRACT_ID="C123TESTCONTRACT" FRONTEND_URL="https://frontend.example.com" STELLAR_NETWORK="mainnet" CURL_BIN="$MOCK_CURL" STELLAR_BIN="$MOCK_STELLAR" bash "$GATE_SCRIPT"

assert_fails "unhealthy RPC" \
  env CONTRACT_ID="C123TESTCONTRACT" FRONTEND_URL="https://frontend.example.com" MOCK_RPC_HEALTH="fail" CURL_BIN="$MOCK_CURL" STELLAR_BIN="$MOCK_STELLAR" bash "$GATE_SCRIPT"

assert_fails "frontend non-200" \
  env CONTRACT_ID="C123TESTCONTRACT" FRONTEND_URL="https://frontend.example.com" MOCK_FRONTEND_STATUS="503" CURL_BIN="$MOCK_CURL" STELLAR_BIN="$MOCK_STELLAR" bash "$GATE_SCRIPT"

assert_fails "contract ID missing from frontend" \
  env CONTRACT_ID="C123TESTCONTRACT" FRONTEND_URL="https://frontend.example.com" MOCK_FRONTEND_BODY="<html>wrong</html>" CURL_BIN="$MOCK_CURL" STELLAR_BIN="$MOCK_STELLAR" bash "$GATE_SCRIPT"

assert_fails "backend health non-200" \
  env CONTRACT_ID="C123TESTCONTRACT" FRONTEND_URL="https://frontend.example.com" BACKEND_HEALTH_URL="https://backend.example.com/health" MOCK_BACKEND_STATUS="500" CURL_BIN="$MOCK_CURL" STELLAR_BIN="$MOCK_STELLAR" bash "$GATE_SCRIPT"

assert_fails "contract not found on testnet" \
  env CONTRACT_ID="C123TESTCONTRACT" FRONTEND_URL="https://frontend.example.com" MOCK_CONTRACT_FOUND="no" CURL_BIN="$MOCK_CURL" STELLAR_BIN="$MOCK_STELLAR" bash "$GATE_SCRIPT"

echo "All testnet health gate tests passed."
