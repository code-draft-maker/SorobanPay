#!/usr/bin/env bash
set -euo pipefail

RULES_FILE="deploy/prometheus/slo-rules.yml"
RUNBOOK_FILE="docs/runbooks/slo-alerts.md"

assert_contains() {
  local file="$1"
  local pattern="$2"
  local label="$3"
  if ! grep -qF "$pattern" "$file"; then
    echo "FAIL: $label ($pattern not found in $file)" >&2
    exit 1
  fi
}

# Success path: expiry and renewal failure alerts with owner routing and hostnames
assert_contains "$RULES_FILE" "IngressCertificateExpiringSoon" "warning expiry alert"
assert_contains "$RULES_FILE" "IngressCertificateExpiryCritical" "critical expiry alert"
assert_contains "$RULES_FILE" "IngressCertificateRenewalFailed" "renewal failure alert"
assert_contains "$RULES_FILE" "owner: platform-infra" "owner routing label"
assert_contains "$RULES_FILE" "hostnames:" "affected hostnames annotation"

# Boundary cases: 14-day warning, 3-day critical, Ready=False failure condition
assert_contains "$RULES_FILE" "(14 * 86400)" "14-day expiry threshold"
assert_contains "$RULES_FILE" "(3 * 86400)" "3-day critical expiry threshold"
assert_contains "$RULES_FILE" 'condition="False"' "renewal failure condition"

# Runbook documentation alignment
assert_contains "$RUNBOOK_FILE" "IngressCertificateExpiringSoon" "runbook expiry section"
assert_contains "$RUNBOOK_FILE" "IngressCertificateRenewalFailed" "runbook renewal failure section"
assert_contains "$RUNBOOK_FILE" "cmctl renew" "documented recovery action"

echo "PASS: ingress certificate expiry and renewal alerts verified."
