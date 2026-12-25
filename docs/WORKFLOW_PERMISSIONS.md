# GitHub Actions Workflow Permissions

All GitHub Actions workflows in `.github/workflows/` must follow the principle of least privilege by declaring explicit `permissions:` blocks (at the job or workflow level) and avoiding broad `permissions: write-all` grants.

## Automated CI Check

The script [`scripts/check-workflow-permissions.js`](../scripts/check-workflow-permissions.js) is executed by [`.github/workflows/workflow-permissions-check.yml`](../.github/workflows/workflow-permissions-check.yml) on changes to `.github/workflows/**`.

To run the check locally:

```bash
node scripts/check-workflow-permissions.js
```

To run the unit tests:

```bash
node --test tests/workflow-permissions.test.js
```
