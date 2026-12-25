# Short-Lived OIDC Credentials for Cloud Deployments

SorobanPay deployment workflows use GitHub Actions OpenID Connect (OIDC) workload identity so cloud deployment jobs request scoped, short-lived credentials instead of relying on long-lived repository secrets.

## Supported Deploy Targets

| Target | Workflow | Job | Auth Mechanism |
|---|---|---|---|
| Vercel (Frontend Preview) | `.github/workflows/deploy-testnet.yml` | `deploy-frontend` | GitHub OIDC (`id-token: write`) when `VERCEL_OIDC_ENABLED=true` |

## Configuration

1. **Enable Vercel OIDC Federation** in your Vercel project settings for this GitHub repository/branch.
2. **Set repository variables/secrets**:
   - Variable `VERCEL_OIDC_ENABLED`: set to `true`
   - Secret `VERCEL_ORG_ID`: Vercel organization ID
   - Secret `VERCEL_PROJECT_ID`: Vercel project ID
3. **Least-Privilege Permissions**:
   - `id-token: write` is granted **only** to the `deploy-frontend` job, never at the workflow top level or on `deploy-contract`.
   - No OIDC tokens or secrets are printed to workflow logs.

## Fallback

If `VERCEL_OIDC_ENABLED` is not `true`, `deploy-frontend` falls back to `secrets.VERCEL_TOKEN` if configured, or skips deployment with a warning.

## Verification

Run the workflow OIDC policy test:

```bash
bash deploy/test_oidc_workflow.sh
```
