#!/usr/bin/env bash
set -euo pipefail

K8S_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

fail() {
  echo "FAIL: $1" >&2
  exit 1
}

# Successful path: default-deny-all covers both Ingress and Egress
DENY_FILE="${K8S_DIR}/network-policy-default-deny.yaml"
[ -f "$DENY_FILE" ] || fail "Missing ${DENY_FILE}"
grep -q "name: default-deny-all" "$DENY_FILE" || fail "default-deny-all policy name missing"
grep -q -- "- Ingress" "$DENY_FILE" || fail "default-deny-all missing Ingress"
grep -q -- "- Egress" "$DENY_FILE" || fail "default-deny-all missing Egress"

# Successful path: workload policies exist and declare expected ports
for policy in api indexer postgresql webhook-worker; do
  FILE="${K8S_DIR}/network-policy-${policy}.yaml"
  [ -f "$FILE" ] || fail "Missing ${FILE}"
  grep -q "port: 53" "$FILE" || fail "${policy} policy missing DNS port 53"
done

grep -q "port: 3001" "${K8S_DIR}/network-policy-api.yaml" || fail "api policy missing port 3001"
grep -q "port: 5432" "${K8S_DIR}/network-policy-postgresql.yaml" || fail "postgresql policy missing port 5432"

# Boundary / failure cases:
# 1. postgresql must not have external HTTPS (443) egress
if grep -q "port: 443" "${K8S_DIR}/network-policy-postgresql.yaml"; then
  fail "postgresql policy must not allow port 443 egress"
fi

# 2. api ingress must be restricted to ingress-nginx
grep -q "kubernetes.io/metadata.name: ingress-nginx" "${K8S_DIR}/network-policy-api.yaml" \
  || fail "api policy must restrict ingress to ingress-nginx"

echo "PASS: All Kubernetes NetworkPolicy checks passed."
