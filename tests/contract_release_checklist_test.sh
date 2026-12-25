#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOC_FILE="${ROOT_DIR}/docs/contract-release-verification-checklist.md"

validate_checklist() {
  local target_file="$1"

  [[ -f "$target_file" ]] || { echo "Missing checklist: $target_file" >&2; return 1; }

  local required_patterns=(
    "## 1. Pre-Deploy Verification"
    "## 2. Post-Deploy Verification"
    "## 3. Evidence to Retain"
    "## 4. Stop Condition"
    "stellar network ls"
    "stellar contract build"
    "sha256sum"
    "stellar contract invoke"
    "HALT immediately"
  )

  for pattern in "${required_patterns[@]}"; do
    if ! grep -Fq "$pattern" "$target_file"; then
      echo "Checklist missing required content: $pattern" >&2
      return 1
    fi
  done
}

# 1. Successful path: repository checklist passes all checks
validate_checklist "$DOC_FILE"

# 2. Failure case: missing stop condition must fail validation
TMP_MISSING_STOP="$(mktemp)"
trap 'rm -f "$TMP_MISSING_STOP"' EXIT
grep -Fv "HALT immediately" "$DOC_FILE" > "$TMP_MISSING_STOP"

if validate_checklist "$TMP_MISSING_STOP" 2>/dev/null; then
  echo "Expected validation to fail when stop condition is missing" >&2
  exit 1
fi

echo "contract_release_checklist_test.sh passed"
