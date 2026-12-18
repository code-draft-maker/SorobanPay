# Container Scan Exception Workflow

Container image scans in [`.github/workflows/docker-scan.yml`](../.github/workflows/docker-scan.yml) run Trivy with `exit-code: '1'` on `CRITICAL` and `HIGH` findings.

## Requesting an Exception

Add an entry to [`.github/container-scan-exceptions.json`](../.github/container-scan-exceptions.json) with all required fields:

- `id`: CVE or Trivy vulnerability ID (e.g. `CVE-2026-0001`).
- `owner`: GitHub handle or team responsible for remediation.
- `rationale`: Why the finding is acceptable or mitigated.
- `scope`: Target image (`backend`, `frontend`, or `*`).
- `expiry`: ISO date (`YYYY-MM-DD`) after which CI rejects the exception.

## CI Enforcement

Before Trivy runs, [`scripts/validate-container-exceptions.js`](../scripts/validate-container-exceptions.js) validates the manifest:

- Missing fields, invalid dates, or expired entries fail the workflow immediately.
- Only non-expired entries matching the matrix `service` scope are written to `.trivyignore-<service>`.
- Any `CRITICAL` or `HIGH` finding outside the generated ignore list still fails the build.
