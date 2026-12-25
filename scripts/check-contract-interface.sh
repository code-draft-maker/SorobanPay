#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
actual="$(mktemp)"
trap 'rm -f "$actual"' EXIT
rg -o 'pub fn [A-Za-z0-9_]+' "$root/contracts/subscription/src/lib.rs" \
  | sed 's/.*pub fn //' | sort -u > "$actual"
if ! diff -u "$root/contracts/subscription/interface-methods.txt" "$actual"; then
  echo 'Contract methods changed. Review caller compatibility and update the interface artifact intentionally.' >&2
  exit 1
fi
