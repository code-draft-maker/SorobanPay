#!/usr/bin/env bash
set -euo pipefail

INGRESS_FILE="${1:-deploy/k8s/ingress.yaml}"
KUSTOMIZATION_FILE="${2:-deploy/k8s/kustomization.yaml}"

validate_ingress_manifest() {
  local file="$1"
  local kustomization="$2"

  if [ ! -f "$file" ]; then
    echo "FAIL: Ingress manifest not found: $file" >&2
    return 1
  fi

  local protocols
  protocols=$(grep -E 'nginx\.ingress\.kubernetes\.io/ssl-protocols:' "$file" | sed -E 's/.*ssl-protocols:[[:space:]]*"?([^"]*)"?/\1/' || true)

  if [ -z "$protocols" ]; then
    echo "FAIL: Missing nginx.ingress.kubernetes.io/ssl-protocols annotation in $file" >&2
    return 1
  fi

  # Reject obsolete protocol versions (SSLv2, SSLv3, TLSv1, TLSv1.0, TLSv1.1)
  if echo "$protocols" | grep -qE '(^|[[:space:]])(SSLv2|SSLv3|TLSv1(\.0|\.1)?)([[:space:]]|$)'; then
    echo "FAIL: Obsolete TLS/SSL protocol detected in $file: $protocols" >&2
    return 1
  fi

  if ! echo "$protocols" | grep -qE 'TLSv1\.2'; then
    echo "FAIL: TLSv1.2 baseline missing in $file: $protocols" >&2
    return 1
  fi

  if ! grep -qE 'nginx\.ingress\.kubernetes\.io/ssl-redirect:[[:space:]]*"?true"?' "$file"; then
    echo "FAIL: ssl-redirect must be enabled in $file" >&2
    return 1
  fi

  if [ -n "$kustomization" ] && ! grep -qE '^[[:space:]]*-[[:space:]]*ingress\.yaml[[:space:]]*$' "$kustomization"; then
    echo "FAIL: ingress.yaml is not included in $kustomization" >&2
    return 1
  fi
}

# 1. Successful path: repository ingress manifest
validate_ingress_manifest "$INGRESS_FILE" "$KUSTOMIZATION_FILE"
echo "PASS: Repository ingress manifest enforces minimum TLS 1.2/1.3 policy"

# 2. Boundary / failure cases using temporary fixtures
TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

for bad_proto in "TLSv1.0 TLSv1.2" "TLSv1.1 TLSv1.2" "SSLv3 TLSv1.2" "TLSv1"; do
  cat > "$TMP_DIR/bad.yaml" <<EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: bad-ingress
  annotations:
    nginx.ingress.kubernetes.io/ssl-protocols: "$bad_proto"
    nginx.ingress.kubernetes.io/ssl-redirect: "true"
EOF
  if validate_ingress_manifest "$TMP_DIR/bad.yaml" "" 2>/dev/null; then
    echo "FAIL: Expected rejection for obsolete protocol: $bad_proto" >&2
    exit 1
  fi
done

cat > "$TMP_DIR/missing.yaml" <<EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: missing-tls-policy
EOF
if validate_ingress_manifest "$TMP_DIR/missing.yaml" "" 2>/dev/null; then
  echo "FAIL: Expected rejection when ssl-protocols annotation is missing" >&2
  exit 1
fi

echo "PASS: All boundary and failure cases rejected as expected"
