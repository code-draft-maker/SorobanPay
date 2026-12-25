#!/usr/bin/env bash
# =============================================================================
# Automated test for OIDC workload identity configuration in deploy-testnet.yml
#
# Validates:
#   1. Successful path: deploy-frontend grants id-token: write and supports OIDC
#   2. Boundary case: top-level permissions do not grant id-token: write globally
#   3. Boundary case: deploy-contract does not request id-token: write
#   4. Safety: workflow does not echo or log OIDC tokens
#
# Usage: bash deploy/test_oidc_workflow.sh
# =============================================================================
set -euo pipefail

WORKFLOW=".github/workflows/deploy-testnet.yml"
PASS=0
FAIL=0

ok()   { echo "  PASS: $*"; PASS=$((PASS+1)); }
fail() { echo "  FAIL: $*"; FAIL=$((FAIL+1)); }

if [[ ! -f "$WORKFLOW" ]]; then
  echo "FAIL: $WORKFLOW not found"
  exit 1
fi

# 1. deploy-frontend grants id-token: write and configures OIDC deploy step
if grep -q "id-token: write" "$WORKFLOW" && grep -q "VERCEL_OIDC_ENABLED" "$WORKFLOW"; then
  ok "deploy-frontend configures id-token: write and VERCEL_OIDC_ENABLED"
else
  fail "deploy-frontend missing id-token: write or VERCEL_OIDC_ENABLED"
fi

# 2. Top-level permissions (before 'jobs:') must NOT grant id-token: write
TOP_LEVEL=$(sed '/^jobs:/q' "$WORKFLOW")
if echo "$TOP_LEVEL" | grep -q "id-token: write"; then
  fail "top-level permissions must not grant id-token: write globally"
else
  ok "top-level permissions do not grant id-token: write globally"
fi

# 3. deploy-contract job must NOT grant id-token: write
CONTRACT_JOB=$(sed -n '/^  deploy-contract:/,/^  deploy-frontend:/p' "$WORKFLOW")
if echo "$CONTRACT_JOB" | grep -q "id-token: write"; then
  fail "deploy-contract must not request id-token: write"
else
  ok "deploy-contract does not request id-token: write"
fi

# 4. No raw token logging
if grep -qE "echo.*(VERCEL_OIDC_TOKEN|ACTIONS_ID_TOKEN_REQUEST_TOKEN)" "$WORKFLOW"; then
  fail "workflow must not echo OIDC tokens"
else
  ok "workflow does not echo OIDC tokens"
fi

echo ""
echo "Results: ${PASS} passed, ${FAIL} failed"
[[ "$FAIL" -eq 0 ]]
