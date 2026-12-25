#!/usr/bin/env bash
# Focused automated coverage for scripts/db-upgrade-validation.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_SCRIPT="${SCRIPT_DIR}/scripts/db-upgrade-validation.sh"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

assert_success() {
  local name="$1"
  shift
  if ! "$@"; then
    echo "FAIL: ${name} (expected success)" >&2
    exit 1
  fi
  echo "PASS: ${name}"
}

assert_failure() {
  local name="$1"
  shift
  if "$@" >/dev/null 2>&1; then
    echo "FAIL: ${name} (expected failure)" >&2
    exit 1
  fi
  echo "PASS: ${name}"
}

# 1. Successful minor-version upgrade path (dry-run)
assert_success "valid minor-version upgrade (15.8 -> 15.10)" \
  env DRY_RUN=true SOURCE_PG_VERSION=15.8 TARGET_PG_VERSION=15.10 \
  REPORT_FILE="${TMP_DIR}/report-ok.json" LOG_FILE="${TMP_DIR}/log-ok.log" \
  "$TARGET_SCRIPT"

grep -q '"status": "passed"' "${TMP_DIR}/report-ok.json"
grep -q '"duration_seconds":' "${TMP_DIR}/report-ok.json"

# 2. Boundary: same version (15.10 -> 15.10) succeeds
assert_success "same minor version (15.10 -> 15.10)" \
  env DRY_RUN=true SOURCE_PG_VERSION=15.10 TARGET_PG_VERSION=15.10 \
  REPORT_FILE="${TMP_DIR}/report-same.json" LOG_FILE="${TMP_DIR}/log-same.log" \
  "$TARGET_SCRIPT"

# 3. Failure: major-version jump rejected (15.8 -> 16.0)
assert_failure "reject major-version jump (15.8 -> 16.0)" \
  env DRY_RUN=true SOURCE_PG_VERSION=15.8 TARGET_PG_VERSION=16.0 \
  REPORT_FILE="${TMP_DIR}/report-major.json" LOG_FILE="${TMP_DIR}/log-major.log" \
  "$TARGET_SCRIPT"

# 4. Failure: downgrade rejected (15.10 -> 15.8)
assert_failure "reject downgrade (15.10 -> 15.8)" \
  env DRY_RUN=true SOURCE_PG_VERSION=15.10 TARGET_PG_VERSION=15.8 \
  REPORT_FILE="${TMP_DIR}/report-downgrade.json" LOG_FILE="${TMP_DIR}/log-downgrade.log" \
  "$TARGET_SCRIPT"

# 5. Failure: production database URL guard
assert_failure "reject production database URL" \
  env DRY_RUN=true SOURCE_PG_VERSION=15.8 TARGET_PG_VERSION=15.10 \
  TARGET_DATABASE_URL="postgresql://user:pass@prod-db.internal:5432/sorobanpay" \
  REPORT_FILE="${TMP_DIR}/report-prod.json" LOG_FILE="${TMP_DIR}/log-prod.log" \
  "$TARGET_SCRIPT"

# 6. Failure: invalid version format
assert_failure "reject invalid version format" \
  env DRY_RUN=true SOURCE_PG_VERSION=15 TARGET_PG_VERSION=15.10 \
  REPORT_FILE="${TMP_DIR}/report-fmt.json" LOG_FILE="${TMP_DIR}/log-fmt.log" \
  "$TARGET_SCRIPT"
