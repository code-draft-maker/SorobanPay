#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
actual="$(mktemp)"
trap 'rm -f "$actual"' EXIT
sed -nE 's/^    ([A-Za-z][A-Za-z0-9_]*)[[:space:]]*=[[:space:]]*([0-9]+),/\1=\2/p' "$root/contracts/subscription/src/error.rs" | sort > "$actual"
diff -u "$root/contracts/subscription/error-codes.txt" "$actual"
