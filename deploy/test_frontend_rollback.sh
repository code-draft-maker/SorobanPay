#!/usr/bin/env bash
# =============================================================================
# deploy/test_frontend_rollback.sh
#
# Automated coverage for scoped frontend rollback in deploy/rollback.sh,
# verifying prior frontend artifact restoration, backend/DB preservation,
# cache invalidation recording, and failure handling.
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROLLBACK_SCRIPT="${SCRIPT_DIR}/rollback.sh"

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1" >&2; exit 1; }

# 1. Successful path: restore prior frontend artifact without touching API/DB
out="$(bash "$ROLLBACK_SCRIPT" --rollback-frontend "frontend-v1.2.3" "staging-cdn")"
echo "$out" | grep -q "Target frontend artifact: frontend-v1.2.3" || fail "Missing target frontend artifact"
echo "$out" | grep -q "Preserving backend services (sorobanpay-api, sorobanpay-indexer, sorobanpay-webhook-worker) and database state untouched." || fail "Missing backend/database preservation message"
if echo "$out" | grep -q "Rolling back sorobanpay-api"; then
  fail "Frontend rollback must not roll back sorobanpay-api"
fi
echo "$out" | grep -q "Cache invalidation recorded for target 'staging-cdn': purged index.html and asset manifest; hashed static assets retained." || fail "Missing expected cache invalidation record"
pass "scoped frontend rollback preserves backend/DB and records cache invalidation"

# 2. Failure handling: missing frontend artifact argument
if bash "$ROLLBACK_SCRIPT" --rollback-frontend >/dev/null 2>&1; then
  fail "Should fail when frontend artifact argument is missing"
fi
pass "reject missing frontend artifact argument"

# 3. Failure handling: empty frontend artifact argument
if bash "$ROLLBACK_SCRIPT" --rollback-frontend "" "staging-cdn" >/dev/null 2>&1; then
  fail "Should fail when frontend artifact argument is empty"
fi
pass "reject empty frontend artifact argument"

echo "All frontend rollback tests passed."
