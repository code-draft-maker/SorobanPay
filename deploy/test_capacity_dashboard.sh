#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DASHBOARD_FILE="${SCRIPT_DIR}/grafana/sorobanpay-capacity-dashboard.json"

validate_dashboard() {
  local file="$1"
  node -e '
    const fs = require("fs");
    const path = process.argv[1];
    if (!fs.existsSync(path)) {
      console.error("Missing dashboard file:", path);
      process.exit(1);
    }
    const data = JSON.parse(fs.readFileSync(path, "utf8"));
    if (!data.title || !data.uid || !Array.isArray(data.panels) || data.panels.length < 4) {
      console.error("Dashboard missing required top-level fields or panels");
      process.exit(1);
    }
    const raw = JSON.stringify(data);
    for (const workload of ["api", "indexer", "webhook-worker"]) {
      if (!raw.includes(workload)) {
        console.error("Dashboard missing workload:", workload);
        process.exit(1);
      }
    }
    if (!raw.includes("docs/runbooks/slo-alerts.md")) {
      console.error("Dashboard missing runbook link");
      process.exit(1);
    }
    for (const panel of data.panels) {
      const steps = panel?.fieldConfig?.defaults?.thresholds?.steps;
      if (!Array.isArray(steps) || steps.length < 2) {
        console.error("Panel missing thresholds:", panel.title);
        process.exit(1);
      }
    }
  ' "$file"
}

echo "1. Testing valid capacity dashboard..."
validate_dashboard "${DASHBOARD_FILE}"
echo "   PASS: valid capacity dashboard"

echo "2. Testing missing file failure case..."
if validate_dashboard "${SCRIPT_DIR}/grafana/nonexistent-dashboard.json" 2>/dev/null; then
  echo "   FAIL: expected missing file to fail"
  exit 1
fi
echo "   PASS: missing file rejected"

echo "3. Testing invalid JSON boundary case..."
TMP_BAD_JSON="$(mktemp)"
trap 'rm -f "${TMP_BAD_JSON}"' EXIT
echo "{ invalid json" > "${TMP_BAD_JSON}"
if validate_dashboard "${TMP_BAD_JSON}" 2>/dev/null; then
  echo "   FAIL: expected invalid JSON to fail"
  exit 1
fi
echo "   PASS: invalid JSON rejected"

echo "All capacity dashboard checks passed."
