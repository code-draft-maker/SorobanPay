#!/usr/bin/env bash
# Verify container image signature (Cosign) and build provenance before Kubernetes rollout.
# Refuses unsigned images, unpinned tags, or mismatched digests.
set -euo pipefail

IMAGE_REF=""
EXPECTED_DIGEST=""
IDENTITY_REGEXP=""
OIDC_ISSUER="https://token.actions.githubusercontent.com"
REPO=""
REQUIRE_PROVENANCE=false

COSIGN_BIN="${COSIGN_BIN:-cosign}"
GH_BIN="${GH_BIN:-gh}"

usage() {
  cat << 'EOF'
Usage: verify-k8s-image-signature.sh [OPTIONS]

Options:
  --image IMAGE_REF           Container image reference pinned with @sha256:...
  --expected-digest DIGEST    Expected sha256:... digest (fails on mismatch)
  --identity REGEXP           Approved OIDC certificate identity regexp
  --oidc-issuer URL           OIDC issuer URL (default: https://token.actions.githubusercontent.com)
  --repo OWNER/REPO           GitHub repository for provenance attestation check
  --require-provenance        Require `gh attestation verify` in addition to Cosign signature
  -h, --help                  Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --image) IMAGE_REF="$2"; shift 2 ;;
    --expected-digest) EXPECTED_DIGEST="$2"; shift 2 ;;
    --identity) IDENTITY_REGEXP="$2"; shift 2 ;;
    --oidc-issuer) OIDC_ISSUER="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    --require-provenance) REQUIRE_PROVENANCE=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "ERROR: Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

if [[ -z "$IMAGE_REF" ]]; then
  echo "ERROR: --image is required" >&2
  exit 1
fi

if [[ -z "$IDENTITY_REGEXP" ]]; then
  echo "ERROR: --identity is required" >&2
  exit 1
fi

# Require immutable sha256 digest in image reference
if [[ ! "$IMAGE_REF" =~ @(sha256:[a-fA-F0-9]{64})$ ]]; then
  echo "ERROR: Image reference must be pinned with an immutable @sha256:<64-hex> digest: ${IMAGE_REF}" >&2
  exit 1
fi
ACTUAL_DIGEST="${BASH_REMATCH[1]}"

if [[ -n "$EXPECTED_DIGEST" && "$ACTUAL_DIGEST" != "$EXPECTED_DIGEST" ]]; then
  echo "ERROR: Image digest mismatch: expected '${EXPECTED_DIGEST}', got '${ACTUAL_DIGEST}'" >&2
  exit 1
fi

if ! command -v "$COSIGN_BIN" >/dev/null 2>&1; then
  echo "ERROR: cosign binary not found: ${COSIGN_BIN}" >&2
  exit 1
fi

# Verify cryptographic signature against approved OIDC identity
if ! "$COSIGN_BIN" verify \
  --certificate-identity-regexp "$IDENTITY_REGEXP" \
  --certificate-oidc-issuer "$OIDC_ISSUER" \
  "$IMAGE_REF" >/dev/null 2>&1; then
  echo "ERROR: Container image signature verification failed for ${IMAGE_REF}" >&2
  exit 1
fi

# Optionally verify GitHub build provenance attestation
if [[ "$REQUIRE_PROVENANCE" == "true" ]]; then
  if [[ -z "$REPO" ]]; then
    echo "ERROR: --repo is required when --require-provenance is enabled" >&2
    exit 1
  fi
  if ! command -v "$GH_BIN" >/dev/null 2>&1; then
    echo "ERROR: gh CLI binary not found: ${GH_BIN}" >&2
    exit 1
  fi
  if ! "$GH_BIN" attestation verify "oci://${IMAGE_REF}" --repo "$REPO" >/dev/null 2>&1; then
    echo "ERROR: Provenance attestation verification failed for ${IMAGE_REF}" >&2
    exit 1
  fi
fi

echo "Verified container image signature and digest (${ACTUAL_DIGEST}) for Kubernetes rollout"
