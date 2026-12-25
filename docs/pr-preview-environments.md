# Pull Request Preview Environments

SorobanPay provides short-lived, isolated preview environments for pull requests via [`.github/workflows/pr-preview.yml`](../.github/workflows/pr-preview.yml) and [`deploy/pr_preview.sh`](../deploy/pr_preview.sh).

## How It Works

1. **Provisioning (`opened`, `synchronize`, `reopened`)**:
   - Creates an isolated namespace `pr-<number>` with minimal permissions (`contents: read`, `pull-requests: write`).
   - Posts or updates a PR comment with the preview URL (`https://pr-<number>.<domain>`) and expiration window.
   - Never logs secrets or personally identifying data.
2. **Teardown (`closed`)**:
   - Automatically tears down the `pr-<number>` namespace when the pull request is closed or merged.
3. **Expiration (`schedule`)**:
   - A daily scheduled job cleans up preview environments older than `PREVIEW_TTL_HOURS` (default: `48` hours).

## Local / Manual Usage

```bash
# Dry-run deploy (default)
DRY_RUN=true ./deploy/pr_preview.sh deploy --pr 123 --sha abcdef1

# Dry-run teardown
DRY_RUN=true ./deploy/pr_preview.sh teardown --pr 123

# Dry-run expiration sweep
DRY_RUN=true ./deploy/pr_preview.sh expire --ttl-hours 48
```

## Automated Tests

```bash
bash deploy/test_pr_preview.sh
```
