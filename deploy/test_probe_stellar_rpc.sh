#!/usr/bin/env bash
# Offline tests for deploy/probe_stellar_rpc.sh using a stubbed curl binary.
set -euo pipefail

SCRIPT="$(cd "$(dirname "$0")" && pwd)/probe_stellar_rpc.sh"
TMP_ROOT="$(mktemp -d)"
PASS=0
FAIL=0

cleanup() {
  rm -rf "$TMP_ROOT"
}
trap cleanup EXIT

pass() { echo "  PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL + 1)); }

# 1. Syntax check
if bash -n "$SCRIPT" 2>/dev/null; then
  pass "syntax check"
else
  fail "syntax check"
fi

# Create stubbed curl
STUB_BIN="$TMP_ROOT/bin"
mkdir -p "$STUB_BIN"
cat > "$STUB_BIN/curl" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
out_file=""
url=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -o) out_file="$2"; shift 2 ;;
    -w|-H|-d|--max-time) shift 2 ;;
    -sS) shift ;;
    *) url="$1"; shift ;;
  esac
done

case "$url" in
  *healthy*)
    printf '{"jsonrpc":"2.0","id":1,"result":{"status":"healthy"}}' > "$out_file"
    printf '200 0.042'
    ;;
  *rpc-error*)
    printf '{"jsonrpc":"2.0","id":1,"error":{"code":-32603,"message":"internal"}}' > "$out_file"
    printf '200 0.015'
    ;;
  *http-503*)
    printf 'Service Unavailable' > "$out_file"
    printf '503 0.020'
    ;;
  *)
    exit 7
    ;;
esac
STUB
chmod +x "$STUB_BIN/curl"

# 2. Healthy endpoint
out="$(PATH="$STUB_BIN:$PATH" STELLAR_RPC_URL="https://healthy.rpc.example.com" bash "$SCRIPT" 2>&1)"
if [[ "$out" == *"OK endpoint=https://healthy.rpc.example.com status=healthy latency="* ]]; then
  pass "healthy endpoint reports OK and latency"
else
  fail "healthy endpoint output unexpected: $out"
fi

# 3. Credential and query-string redaction
set +e
out="$(PATH="$STUB_BIN:$PATH" STELLAR_RPC_URL="https://user:supersecret@healthy.rpc.example.com/v1?api_key=token123" bash "$SCRIPT" 2>&1)"
rc=$?
set -e
if [[ $rc -eq 0 && "$out" != *"supersecret"* && "$out" != *"token123"* && "$out" == *"https://healthy.rpc.example.com/v1"* ]]; then
  pass "credentials and query strings redacted from logs"
else
  fail "redaction failed (rc=$rc): $out"
fi

# 4. Failing endpoint (HTTP 503) alerts and exits non-zero
set +e
out="$(PATH="$STUB_BIN:$PATH" STELLAR_RPC_URLS="https://healthy.rpc.example.com,https://http-503.rpc.example.com" bash "$SCRIPT" 2>&1)"
rc=$?
set -e
if [[ $rc -ne 0 && "$out" == *"ALERT endpoint=https://http-503.rpc.example.com"* ]]; then
  pass "unhealthy endpoint triggers ALERT and non-zero exit"
else
  fail "unhealthy endpoint handling failed (rc=$rc): $out"
fi

# 5. Missing configuration exits non-zero
set +e
out="$(env -u STELLAR_RPC_URLS -u STELLAR_RPC_URL -u SOROBAN_RPC_URL bash "$SCRIPT" 2>&1)"
rc=$?
set -e
if [[ $rc -ne 0 && "$out" == *"ALERT:"* ]]; then
  pass "missing RPC configuration exits non-zero with ALERT"
else
  fail "missing configuration handling failed (rc=$rc): $out"
fi

echo "Results: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
