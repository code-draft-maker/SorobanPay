# Contributing to SorobanPay

Thank you for your interest in contributing! This guide covers development setup (including Windows/WSL2), code conventions, commit format, testing requirements, the PR process, issue triage, and security disclosure.

---

## Table of Contents

0. [Quick Start: Your First Small Contribution](#0-quick-start-your-first-small-contribution)
1. [Code of Conduct](#1-code-of-conduct)
2. [Development Environment Setup](#2-development-setup)
3. [Code Style Guide (Rust + TypeScript)](#3-code-conventions)
4. [Testing Requirements for PRs](#4-testing-requirements)
5. [Branch Naming, PR Template & Maintainer Review Process](#5-pr-process)
6. [Issue Templates & Triage Guide](#6-issue-triage-guide)
7. [Security Vulnerability Reporting](#7-security-vulnerability-reporting)
8. [Labels Reference](#8-labels-reference)

---

## 0. Quick Start: Your First Small Contribution

If you are making a single small change (such as a documentation fix, a small bug fix, or a focused test), follow this shortest path from clone to PR:

1. **Pick your area and install only what you need** (see [Development Environment Setup](#2-development-setup) for versions):
   - **Contract (`contracts/`):** Rust + `wasm32-unknown-unknown` + Stellar CLI
   - **Backend (`backend/`):** Node.js ≥ 18 + PostgreSQL ≥ 14
   - **Frontend (`frontend/`):** Node.js ≥ 18
2. **Create a branch** from `main` (e.g. `fix/short-description` or `docs/short-description`).
3. **Make your change** and keep it focused:
   - Keep the Soroban contract as the source of truth for on-chain state.
   - Preserve existing API and wallet safety guarantees, and never log secrets or personally identifying data.
   - Add or update a focused test covering the happy path and any relevant boundary or failure case.
4. **Run the smallest relevant local checks:**
   - **Contract:** `make test` (and `cargo fmt --check` for formatting)
   - **Backend:** `cd backend && npx tsc --noEmit && npm test`
   - **Frontend:** `cd frontend && npm run type-check && npm test`
5. **Open a PR:** Use a clear title, reference the issue (`Closes #<id>`), and verify all CI formatting and test checks pass.

---

## 1. Code of Conduct

This project follows the [Contributor Covenant Code of Conduct](CODE_OF_CONDUCT.md). By participating you agree to its terms. Report unacceptable behaviour via GitHub Security Advisories (private) or by messaging a maintainer directly.

---

## 2. Development Setup

### macOS / Linux

**Prerequisites:**

| Tool | Min version | Install |
|------|------------|---------|
| Rust | stable | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| `wasm32-unknown-unknown` | — | `rustup target add wasm32-unknown-unknown` |
| Stellar CLI | ≥ 21.x | `cargo install --locked stellar-cli --features opt` |
| Node.js | ≥ 18.x | https://nodejs.org or `nvm install --lts` |
| PostgreSQL | ≥ 14 | `brew install postgresql@16` / `apt install postgresql` |

**Clone and build:**

```bash
git clone https://github.com/Chrisland58/SorobanPay.git
cd SorobanPay

# Smart contract
make build
make test

# Backend
cd backend
cp .env.example .env          # fill in DATABASE_URL, RPC_URL, CONTRACT_ID
npm install
npx prisma migrate dev --name init

# Frontend
cd ../frontend
cp .env.example .env.local    # fill in NEXT_PUBLIC_CONTRACT_ID
npm install
npm run dev
```

**Verify everything works:**

```bash
make test                          # contract tests pass
cd frontend && npm run type-check  # frontend TypeScript clean
cd backend  && npx tsc --noEmit    # backend TypeScript clean
```

### Windows (WSL2)

WSL2 is the recommended environment for Windows contributors. Native Windows is not supported.

**Step 1 — Enable WSL2** (PowerShell as Administrator):

```powershell
wsl --install
# Restart when prompted, then open "Ubuntu" from the Start menu
```

**Step 2 — Install dependencies inside WSL2:**

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y build-essential pkg-config libssl-dev

# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
rustup target add wasm32-unknown-unknown

# Stellar CLI
cargo install --locked stellar-cli --features opt

# Node.js via nvm
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.0/install.sh | bash
source ~/.bashrc
nvm install --lts

# PostgreSQL
sudo apt install -y postgresql postgresql-contrib
sudo service postgresql start
sudo -u postgres psql -c "CREATE USER soroban WITH PASSWORD 'soroban'; CREATE DATABASE sorobanpay OWNER soroban;"
```

**Step 3 — Clone inside the WSL2 filesystem** (not `/mnt/c/`) for best performance:

```bash
cd ~
git clone https://github.com/Chrisland58/SorobanPay.git
cd SorobanPay
```

Install the [WSL VS Code extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-wsl) and open with `code .` from the WSL terminal.

**Common WSL2 issues:**

| Symptom | Fix |
|---------|-----|
| `cargo: command not found` | `source "$HOME/.cargo/env"` or restart terminal |
| PostgreSQL not starting | `sudo service postgresql start` |
| Port not accessible in Windows browser | WSL2 forwards ports automatically — open `http://localhost:3000` |
| Slow file I/O | Always clone to `~/`, never `/mnt/c/` |

---

## 3. Code Conventions

### Rust (smart contract)

Format and lint before every commit:

```bash
cd contracts/subscription
cargo fmt
cargo clippy -- -D warnings
```

Style rules:
- Call `require_auth()` as the **first statement** in every entry point — before any storage reads, logging, or cross-contract calls.
- Return `Result<(), ContractError>` from all fallible entry points.
- Emit events **after** all state mutations succeed, never before.
- Add `///` rustdoc comments to every public item. See `contracts/subscription/src/lib.rs` for the established doc style.
- Keep helper functions private (`fn`) unless they are part of the public contract API.

### TypeScript (frontend + backend)

```bash
# Frontend
cd frontend && npm run lint && npm run type-check

# Backend
cd backend && npx tsc --noEmit
```

Style rules:
- Prefer `const` over `let`; never use `var`.
- Explicit return types on all exported functions.
- Parse external data (RPC responses, env vars) with type guards — avoid unchecked `as` casts.
- Never log secrets (DB URLs, private keys, webhook secrets).
- Async functions must return `Promise`; do not mix callbacks and promises.

### Commit messages — Conventional Commits

All commits must follow [Conventional Commits](https://www.conventionalcommits.org):

```
<type>[optional scope]: <short description>

[optional body]

[optional footer(s)]
```

**Types:**

| Type | When |
|------|------|
| `feat` | New feature |
| `fix` | Bug fix |
| `docs` | Documentation only |
| `test` | Tests only |
| `refactor` | Neither fix nor feature |
| `chore` | Dependencies, build, CI |
| `perf` | Performance improvement |
| `ci` | CI/CD config changes |
| `revert` | Reverts a previous commit |

**Examples:**

```
feat(contract): add execute_payment_batch entry point
fix(frontend): prevent double-submission on slow Freighter response
docs: add CONTRIBUTING.md and CODE_OF_CONDUCT.md
test(backend): cover reconciler duplicate-event handling
chore: bump soroban-sdk to 22.0.0
```

**Breaking changes** — use `!` or a `BREAKING CHANGE:` footer:

```
feat(contract)!: remove is_paused from SubscriptionData

BREAKING CHANGE: Off-chain decoders must drop the is_paused field.
```

---

## 4. Testing Requirements

### Smart contract

```bash
cd contracts/subscription && cargo test
```

The suite covers lifecycle, all error paths, authorization, time-lock, events, and property tests.

Rules:
- Every new `ContractError` variant must have at least one test that triggers it.
- Every new entry point must have: happy path, auth failure, and the most common error path.
- Tests live in `contracts/subscription/src/test.rs`.

### Frontend

```bash
cd frontend
npm test              # Jest unit tests
npm run type-check    # TypeScript strict mode
npx playwright test   # E2E (required for UI-affecting changes)
```

Rule: New React components need at least one Jest test covering the primary render path and interactive states.

### Backend

```bash
cd backend && npm test
```

Rules:
- New service methods need unit tests with mocked Prisma and RPC clients.
- New API routes need integration tests in `backend/tests/`.
- Retry logic tests must cover both success-after-retry and exhausted-retries paths.

### CI gates (all must pass before merge)

1. `cargo fmt -- --check`
2. `cargo clippy -- -D warnings`
3. `cargo test`
4. `cargo audit`
5. Frontend: `lint`, `type-check`, `test`, `npm audit --audit-level=high`
6. Backend: `tsc --noEmit`, `test`, `npm audit --audit-level=high`

---

## 5. PR Process

### Branch naming

```
fix/<issue-number>-<short-description>
feat/<issue-number>-<short-description>
docs/<issue-number>-<short-description>
chore/<description>
```

### Opening a PR

1. Branch from `main`:
   ```bash
   git checkout main && git pull origin main
   git checkout -b feat/201-add-get-subscription
   ```
2. Commit using Conventional Commits.
3. Run CI checks locally (see [Testing Requirements](#4-testing-requirements)).
4. Push and open a PR:
   ```bash
   git push -u origin feat/201-add-get-subscription
   ```

### PR description template

All pull requests automatically load [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md):

```markdown
## Summary
<!-- 1–3 sentences: what does this PR do and why? -->

## Related issue
Closes #<number>

## Changes
-
-

## Testing
<!-- Tests added/updated, how you verified -->

## Breaking changes
<!-- List them, or "None" -->

## Checklist
- [ ] Tests added or updated
- [ ] `make test` passes (contract)
- [ ] `npm run type-check` passes (frontend)
- [ ] Conventional commits used
- [ ] Documentation updated where applicable
```

### Maintainer review process

- **Initial triage SLA**: Maintainers aim to provide an initial review or feedback within **48–72 hours** of PR submission once all CI checks are green.
- **1 approving review** required for standard frontend, backend, and documentation PRs.
- **2 approving reviews** required for any change to `contracts/subscription/src/` or `deploy/`.
- **Review criteria**: `require_auth` placement, event emission order, error handling completeness, unit/integration test coverage, and zero secrets in the diff.
- **Feedback resolution**: Address all review comments with follow-up commits (do not force-push over reviewed commits during active review unless requested) and re-request review.
- **Merge strategy**: Squash merge for features/fixes; merge commit for release branches. Delete your feature branch after merge.

---

## 6. Issue Templates & Triage Guide

When opening a new issue on GitHub, select the appropriate template from [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/):

| Template | File | Purpose |
|----------|------|---------|
| **Bug Report** | [`.github/ISSUE_TEMPLATE/bug_report.md`](.github/ISSUE_TEMPLATE/bug_report.md) | Report reproducible bugs across contract, backend, or frontend |
| **Feature Request** | [`.github/ISSUE_TEMPLATE/feature_request.md`](.github/ISSUE_TEMPLATE/feature_request.md) | Propose new protocol features, UI workflows, or API endpoints |
| **Smart Contract Issue** | [`.github/ISSUE_TEMPLATE/smart_contract.md`](.github/ISSUE_TEMPLATE/smart_contract.md) | Report or propose Soroban contract entry point, storage, or TTL changes |
| **Documentation** | [`.github/ISSUE_TEMPLATE/documentation.md`](.github/ISSUE_TEMPLATE/documentation.md) | Report missing, outdated, or unclear documentation |
| **Template Chooser Config** | [`.github/ISSUE_TEMPLATE/config.yml`](.github/ISSUE_TEMPLATE/config.yml) | Directs security disclosures to private GitHub Security Advisories |

For maintainers and trusted contributors.

### Issue naming conventions

Issue titles must be concise and follow this pattern:

```
<Type>: <Short imperative description>
```

**Types:**

| Type | When to use |
|------|------------|
| `Bug:` | Confirmed or suspected unintended behaviour |
| `Feature:` | New capability or enhancement |
| `Docs:` | Documentation additions or corrections |
| `Chore:` | Dependency updates, CI config, tooling |
| `Security:` | Security concern — prefer a private advisory instead |
| `Perf:` | Performance regressions or improvements |

**Good titles:**

```
Bug: execute_payment returns NoActiveSubscription after TTL expiry mid-cycle
Feature: Add pause/resume entry point to contract
Docs: Document all deploy.sh environment variables
Chore: Bump soroban-sdk to 22.x
```

**Avoid:**

```
something is broken          (too vague)
add stuff to the frontend    (not imperative, no type)
#77                          (no description)
```

> **Security issues** — do not use a public issue title that describes the vulnerability. Use GitHub Security Advisories instead (see [Security Vulnerability Reporting](#7-security-vulnerability-reporting)).

### Triage steps

1. Read and understand the issue — ask for clarification before labelling.
2. Search for duplicates before accepting.
3. Assign labels (see [Labels Reference](#8-labels-reference)).
4. Set priority:
   - `P0` — blocks production or poses security risk; address immediately
   - `P1` — significant user-facing regression; next release
   - `P2` — meaningful improvement; schedule when capacity allows
   - `P3` — nice-to-have; backlog
5. Assign a milestone if targeting a specific version.
6. Reproduce bugs before confirming.
7. Close stale issues (90 days no activity) with a 14-day notice comment.

---

## 7. Security Vulnerability Reporting

**Do not open a public GitHub issue or pull request for security vulnerabilities.**

Public bug reports (e.g. UI defects, harmless error responses) belong in [GitHub Issues](https://github.com/Chrisland58/SorobanPay/issues), and user support requests belong in [GitHub Discussions](https://github.com/Chrisland58/SorobanPay/discussions).

For security vulnerabilities (authorization bypasses, reentrancy, secret leakage, or fund risks), report privately via:

1. **GitHub Security Advisories (Preferred)**: Repository → **Security** → **Advisories** → **New draft security advisory** (Acknowledgment ≤ 24h).
2. **Encrypted Email**: `security@sorobanpay.org` (PGP: `0x4A6B8F9C2D1E5A7B`) (Acknowledgment ≤ 48h).

We coordinate disclosure within **90 days** (faster for Critical severity). Responsible researchers are credited in release notes and public security advisories (GHSA).

See our authoritative policies:
- [SECURITY.md](SECURITY.md)
- [docs/security-reporting-and-vulnerability-response-policy.md](docs/security-reporting-and-vulnerability-response-policy.md)
- [docs/security.md](docs/security.md)

---

## 8. Labels Reference

| Label | Purpose |
|-------|---------|
| `bug` | Confirmed unintended behaviour |
| `enhancement` | New feature or improvement |
| `documentation` | Docs or comment updates |
| `test` | Test coverage improvements |
| `contract` | Changes to `contracts/subscription/src/` |
| `frontend` | Changes to the Next.js frontend |
| `backend` | Changes to the Express backend or cron jobs |
| `deployment` | Build, deploy, or CI changes |
| `security` | Security-related (sensitive issues → GitHub Advisories) |
| `duplicate` | Covered by an existing issue |
| `wontfix` | Out of scope or intentional design |
| `good first issue` | Small, well-bounded; newcomer-friendly |
| `help wanted` | Community contributions welcome |
| `P0` / `P1` / `P2` / `P3` | Priority levels |

---

## 9. Internationalisation (i18n)

SorobanPay uses [`next-intl`](https://next-intl-docs.vercel.app/) for internationalisation.

### Adding a New Locale

1. **Create message translation file**:
   Add `frontend/messages/<locale>.json` modeled after `frontend/messages/en.json`.
2. **Register locale**:
   Add the locale code to `locales` in `frontend/src/i18n.ts`. If the locale is right-to-left (e.g. Arabic, Hebrew), also add it to `rtlLocales`.
3. **Add language label**:
   Add the localized display name to the `"languageSelector"` block in all message files.
4. **Test**:
   Verify that the language selector in the header switches to your new language and that layout direction matches (LTR or RTL).


## GitHub Actions Pinning

All third-party GitHub Actions in `.github/workflows/*.yml` must be pinned to a full-length 40-character commit SHA with a trailing version comment (e.g., `uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4`). Automated monthly updates are configured in `.github/dependabot.yml` (`github-actions` ecosystem).
