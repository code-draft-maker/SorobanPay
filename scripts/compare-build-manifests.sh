#!/usr/bin/env bash
# =============================================================================
# SorobanPay — Reproducible Build Manifest Comparison
# =============================================================================
# Compares two artifact-manifest.json files to verify that rebuilding a recorded
# source revision produced equivalent git_sha, toolchain, and build_inputs.
#
# Usage:
#   bash scripts/compare-build-manifests.sh <manifest_a> <manifest_b>
#
# Security:
#   Never prints environment variables, secrets, or credentials.
# =============================================================================
set -euo pipefail

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  sed -n '2,12p' "${BASH_SOURCE[0]}"
  exit 0
fi

if [[ $# -ne 2 ]]; then
  echo "ERROR: Expected 2 arguments: <manifest_a> <manifest_b>" >&2
  exit 1
fi

MANIFEST_A="$1"
MANIFEST_B="$2"

if [[ ! -f "$MANIFEST_A" || ! -r "$MANIFEST_A" ]]; then
  echo "ERROR: Missing or unreadable manifest: '${MANIFEST_A}'" >&2
  exit 1
fi

if [[ ! -f "$MANIFEST_B" || ! -r "$MANIFEST_B" ]]; then
  echo "ERROR: Missing or unreadable manifest: '${MANIFEST_B}'" >&2
  exit 1
fi

python3 - "$MANIFEST_A" "$MANIFEST_B" <<'PY'
import json
import sys

path_a, path_b = sys.argv[1], sys.argv[2]

def load_manifest(path):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except Exception as exc:
        print(f"ERROR: Invalid JSON in '{path}': {exc}", file=sys.stderr)
        sys.exit(1)
    if not isinstance(data, dict):
        print(f"ERROR: Manifest '{path}' must be a JSON object", file=sys.stderr)
        sys.exit(1)
    for key in ("git_sha", "toolchain", "build_inputs"):
        if not data.get(key):
            print(f"ERROR: Manifest '{path}' missing required field '{key}'", file=sys.stderr)
            sys.exit(1)
    return data

a = load_manifest(path_a)
b = load_manifest(path_b)

mismatches = []

if a["git_sha"] != b["git_sha"]:
    mismatches.append(f"git_sha: '{a['git_sha']}' != '{b['git_sha']}'")

for section in ("toolchain", "build_inputs"):
    sec_a = a[section]
    sec_b = b[section]
    if not isinstance(sec_a, dict) or not isinstance(sec_b, dict):
        mismatches.append(f"{section}: expected JSON object in both manifests")
        continue
    all_keys = sorted(set(sec_a.keys()) | set(sec_b.keys()))
    for k in all_keys:
        if sec_a.get(k) != sec_b.get(k):
            mismatches.append(f"{section}.{k}: '{sec_a.get(k)}' != '{sec_b.get(k)}'")

if mismatches:
    print("ERROR: Build manifests are not equivalent:", file=sys.stderr)
    for m in mismatches:
        print(f"  - {m}", file=sys.stderr)
    sys.exit(1)

print(f"OK: Build manifests match on git_sha ({a['git_sha']}), toolchain, and build_inputs.")
PY
