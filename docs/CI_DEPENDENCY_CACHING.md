# CI Dependency Installation & Caching

## Consolidation

Node.js setup and dependency installation are consolidated into [`.github/actions/setup-node-ci/action.yml`](../.github/actions/setup-node-ci/action.yml) and used by:

- [`.github/workflows/backend-ci.yml`](../.github/workflows/backend-ci.yml)
- [`.github/workflows/frontend-ci.yml`](../.github/workflows/frontend-ci.yml)

## Baseline & Duration Tracking

The composite action times `npm ci` in milliseconds, exports `install-duration-ms`, and writes the duration to `$GITHUB_STEP_SUMMARY` on every run so baseline and post-cache durations are recorded automatically.

## Cache Correctness & Branch Isolation

- `actions/setup-node` keys the npm cache on the exact `package-lock.json` hash (`backend/package-lock.json` or `frontend/package-lock.json`).
- GitHub Actions isolates caches by branch scope: pull requests can read from the base branch cache but cannot write to it, preventing untrusted artifacts from leaking across branches.
