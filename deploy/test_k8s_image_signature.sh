#!/usr/bin/env bash
# Automated tests for scripts/verify-k8s-image-signature.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
TARGET_SCRIPT="${REPO_ROOT}/scripts/verify-k8s-image-signature.sh"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

VALID_DIGEST="sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
OTHER_DIGEST="sha256:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
VALID_IMAGE="ghcr.io/chrisland58/sorobanpay-api@${VALID_DIGEST}"
IDENTITY="^https://github\\.com/Chrisland58/SorobanPay/\\.github/workflows/.*"

# Create mock cosign and gh binaries
MOCK_COSIGN="${TMP_DIR}/cosign"
cat << 'EOF' > "$MOCK_COSIGN"
#!/usr/bin/env bash
if [[ "${MOCK_COSIGN_FAIL:-false}" == "true" ]]; then
  exit 1
fi
exit 0
EOF
chmod +x "$MOCK_COSIGN"

MOCK_GH="${TMP_DIR}/gh"
cat << 'EOF'
#!/usr/bin/env bash
if [[ "${MOCK_GH_FAIL:-false}" == "true" ]]; then
  exit 1
fi
exit 0
EOF
chmod +x "$MOCK_GH"

assert_fails() {
  local desc="$1"
  shift
  if "$@" >/dev/null 2>&1; then
    echo "FAIL: Expected failure for: ${desc}" >&2
    exit 1
  fi
  echo "PASS (rejected as expected): ${desc}"
}

# 1. Successful path: pinned digest + valid signature + provenance
COSIGN_BIN="$MOCK_COSIGN" GH_BIN="$MOCK_GH" \
  bash "$TARGET_SCRIPT" \
    --image "$VALID_IMAGE" \
    --expected-digest "$VALID_DIGEST" \
    --identity "$IDENTITY" \
    --repo "Chrisland58/SorobanPay" \
    --require-provenance >/dev/null
echo "PASS: valid signed image with matching digest and provenance"

# 2. Failure: unpinned tag (no @sha256:...)
assert_fails "unpinned image tag" \
  env COSIGN_BIN="$MOCK_COSIGN" bash "$TARGET_SCRIPT" \
    --image "ghcr.io/chrisland58/sorobanpay-api:latest" \
    --identity "$IDENTITY"

# 3. Failure: mismatched digest
assert_fails "mismatched expected digest" \
  env COSIGN_BIN="$MOCK_COSIGN" bash "$TARGET_SCRIPT" \
    --image "$VALID_IMAGE" \
    --expected-digest "$OTHER_DIGEST" \
    --identity "$IDENTITY"

# 4. Failure: unsigned image / cosign failure
assert_fails "unsigned image (cosign verify fails)" \
  env COSIGN_BIN="$MOCK_COSIGN" MOCK_COSIGN_FAIL=true bash "$TARGET_SCRIPT" \
    --image "$VALID_IMAGE" \
    --identity "$IDENTITY"

# 5. Failure: provenance verification failure
assert_fails "provenance attestation failure" \
  env COSIGN_BIN="$MOCK_COSIGN" GH_BIN="$MOCK_GH" MOCK_GH_FAIL=true bash "$TARGET_SCRIPT" \
    --image "$VALID_IMAGE" \
    --identity "$IDENTITY" \
    --repo "Chrisland58/SorobanPay" \
    --require-provenance

# 6. Failure: missing required --identity
assert_fails "missing --identity" \
  env COSIGN_BIN="$MOCK_COSIGN" bash "$TARGET_SCRIPT" \
    --image "$VALID_IMAGE"

echo "All k8s image signature verification tests passed."
