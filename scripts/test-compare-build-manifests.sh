#!/usr/bin/env bash
# Focused tests for scripts/compare-build-manifests.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPARE_SCRIPT="${SCRIPT_DIR}/compare-build-manifests.sh"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

cat > "${TMP_DIR}/base.json" <<'EOF'
{
  "artifact_id": "run-1",
  "git_sha": "abc123def456",
  "build_time": "2026-01-01T00:00:00Z",
  "toolchain": {
    "rustc": "rustc 1.84.0",
    "cargo": "cargo 1.84.0",
    "node": "v20.18.0",
    "npm": "10.8.2"
  },
  "build_inputs": {
    "source_date_epoch": "1735689600",
    "cargo_lock_sha256": "aaa111",
    "frontend_lock_sha256": "bbb222",
    "backend_lock_sha256": "ccc333"
  }
}
EOF

# 1. Successful path: different artifact_id/build_time, identical git_sha/toolchain/build_inputs
cat > "${TMP_DIR}/rebuilt.json" <<'EOF'
{
  "artifact_id": "run-2",
  "git_sha": "abc123def456",
  "build_time": "2026-01-02T00:00:00Z",
  "toolchain": {
    "rustc": "rustc 1.84.0",
    "cargo": "cargo 1.84.0",
    "node": "v20.18.0",
    "npm": "10.8.2"
  },
  "build_inputs": {
    "source_date_epoch": "1735689600",
    "cargo_lock_sha256": "aaa111",
    "frontend_lock_sha256": "bbb222",
    "backend_lock_sha256": "ccc333"
  }
}
EOF

bash "$COMPARE_SCRIPT" "${TMP_DIR}/base.json" "${TMP_DIR}/rebuilt.json"

# 2. Failure case: git_sha mismatch
sed 's/abc123def456/deadbeef0000/' "${TMP_DIR}/rebuilt.json" > "${TMP_DIR}/bad_sha.json"
if bash "$COMPARE_SCRIPT" "${TMP_DIR}/base.json" "${TMP_DIR}/bad_sha.json" >/dev/null 2>&1; then
  echo "FAIL: Expected git_sha mismatch to fail" >&2
  exit 1
fi

# 3. Failure case: toolchain mismatch
sed 's/rustc 1.84.0/rustc 1.85.0/' "${TMP_DIR}/rebuilt.json" > "${TMP_DIR}/bad_toolchain.json"
if bash "$COMPARE_SCRIPT" "${TMP_DIR}/base.json" "${TMP_DIR}/bad_toolchain.json" >/dev/null 2>&1; then
  echo "FAIL: Expected toolchain mismatch to fail" >&2
  exit 1
fi

# 4. Failure case: build_inputs mismatch
sed 's/aaa111/zzz999/' "${TMP_DIR}/rebuilt.json" > "${TMP_DIR}/bad_inputs.json"
if bash "$COMPARE_SCRIPT" "${TMP_DIR}/base.json" "${TMP_DIR}/bad_inputs.json" >/dev/null 2>&1; then
  echo "FAIL: Expected build_inputs mismatch to fail" >&2
  exit 1
fi

# 5. Boundary case: missing required field
echo '{"git_sha": "abc123def456"}' > "${TMP_DIR}/missing_fields.json"
if bash "$COMPARE_SCRIPT" "${TMP_DIR}/base.json" "${TMP_DIR}/missing_fields.json" >/dev/null 2>&1; then
  echo "FAIL: Expected missing required fields to fail" >&2
  exit 1
fi

# 6. Boundary case: missing file
if bash "$COMPARE_SCRIPT" "${TMP_DIR}/base.json" "${TMP_DIR}/nonexistent.json" >/dev/null 2>&1; then
  echo "FAIL: Expected missing file to fail" >&2
  exit 1
fi

echo "PASS: All compare-build-manifests tests passed."
