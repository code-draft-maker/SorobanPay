#!/usr/bin/env bash
# =============================================================================
# Automated tests for deploy/pr_preview.sh
#
# Covers:
#   1. Successful deploy outputs isolated preview URL on stdout
#   2. Successful teardown for a valid PR number
#   3. Successful expire for a valid TTL
#   4. Failure on missing/non-numeric --pr, non-positive --ttl-hours, unknown cmd
#   5. No secrets or PII leaked into stdout/stderr
#
# Usage: bash deploy/test_pr_preview.sh
# =============================================================================
set -euo pipefail

PASS=0
FAIL=0

ok()   { echo "  PASS: $*"; PASS=$((PASS+1)); }
fail() { echo "  FAIL: $*"; FAIL=$((FAIL+1)); }

SCRIPT="deploy/pr_preview.sh"
chmod +x "$SCRIPT"

echo "Running pr_preview.sh tests..."

# 1. Successful deploy
out_file="$(mktemp)"
err_file="$(mktemp)"
trap 'rm -f "$out_file" "$err_file"' EXIT

if DRY_RUN=true STELLAR_SECRET_KEY="S_TOP_SECRET_KEY" "$SCRIPT" deploy --pr 42 --sha abcdef123456 --domain preview.example.com --ttl-hours 24 >"$out_file" 2>"$err_file"; then
  url="$(cat "$out_file")"
  if [[ "$url" == "https://pr-42.preview.example.com" ]]; then
    ok "deploy outputs expected isolated preview URL"
  else
    fail "deploy output unexpected URL: '$url'"
  fi
  if grep -q "S_TOP_SECRET_KEY" "$out_file" "$err_file"; then
    fail "secret leaked in output"
  else
    ok "no secret leaked in deploy output"
  fi
else
  fail "deploy failed unexpectedly"
fi

# 2. Successful teardown
if DRY_RUN=true "$SCRIPT" teardown --pr 42 >/dev/null 2>&1; then
  ok "teardown succeeds for valid PR"
else
  fail "teardown failed unexpectedly"
fi

# 3. Successful expire
if DRY_RUN=true "$SCRIPT" expire --ttl-hours 48 >/dev/null 2>&1; then
  ok "expire succeeds for valid TTL"
else
  fail "expire failed unexpectedly"
fi

# 4. Boundary & failure cases
if DRY_RUN=true "$SCRIPT" deploy --pr 0 >/dev/null 2>&1; then
  fail "deploy should reject --pr 0"
else
  ok "deploy rejects --pr 0"
fi

if DRY_RUN=true "$SCRIPT" deploy --pr abc >/dev/null 2>&1; then
  fail "deploy should reject non-numeric --pr"
else
  ok "deploy rejects non-numeric --pr"
fi

if DRY_RUN=true "$SCRIPT" teardown >/dev/null 2>&1; then
  fail "teardown should require --pr"
else
  ok "teardown requires --pr"
fi

if DRY_RUN=true "$SCRIPT" expire --ttl-hours 0 >/dev/null 2>&1; then
  fail "expire should reject --ttl-hours 0"
else
  ok "expire rejects --ttl-hours 0"
fi

if DRY_RUN=true "$SCRIPT" unknown-cmd >/dev/null 2>&1; then
  fail "should reject unknown subcommand"
else
  ok "rejects unknown subcommand"
fi

echo ""
echo "Results: ${PASS} passed, ${FAIL} failed"
[[ "$FAIL" -eq 0 ]]
