#!/usr/bin/env bash
set -euo pipefail

# Focused automated checks for docs/local-testnet-workflow.md (Issue #1817)

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOC_FILE="${ROOT_DIR}/docs/local-testnet-workflow.md"

if [[ ! -f "${DOC_FILE}" ]]; then
  echo "FAIL: Missing ${DOC_FILE}" >&2
  exit 1
fi

# 1. Verify required workflow sections are documented
required_patterns=(
  "Prerequisites"
  "Environment Variables"
  "Verification"
  "Expected output"
  "Reset Options"
  "Test SDF Network ; September 2015"
)

for pattern in "${required_patterns[@]}"; do
  if ! grep -qF "${pattern}" "${DOC_FILE}"; then
    echo "FAIL: Missing required documentation section/content: ${pattern}" >&2
    exit 1
  fi
done

# 2. Verify referenced environment templates and scripts exist
referenced_files=(
  ".env.example"
  "backend/.env.example"
  "frontend/.env.example"
  "scripts/seed-and-reset.sh"
  "deploy/deploy.sh"
)

for rel_path in "${referenced_files[@]}"; do
  if [[ ! -f "${ROOT_DIR}/${rel_path}" ]]; then
    echo "FAIL: Referenced file does not exist: ${rel_path}" >&2
    exit 1
  fi
done

# 3. Boundary check: ensure no Stellar secret keys (S... 56 chars) are leaked in docs
if grep -qE '\bS[A-Z2-7]{55}\b' "${DOC_FILE}"; then
  echo "FAIL: Potential Stellar secret key detected in ${DOC_FILE}" >&2
  exit 1
fi

echo "PASS: local-testnet-workflow documentation and references verified."
