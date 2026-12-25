# Synthetic Checks

SorobanPay runs non-mutating synthetic checks against the public frontend and API journey via `scripts/synthetic-check.mjs` and `.github/workflows/synthetic-checks.yml`.

## What is checked
- **Frontend landing**: `GET <FRONTEND_URL>/` (expects HTTP `200`)
- **API health**: `GET <API_URL>/health` (expects HTTP `200`)
- **API version**: `GET <API_URL>/version` (expects HTTP `200`)

## Configuration
Set the following repository variables and secrets to enable the scheduled workflow (runs every 15 minutes):

| Name | Type | Required | Description |
|---|---|---|---|
| `SYNTHETIC_FRONTEND_URL` | Variable | Yes | Public frontend base URL |
| `SYNTHETIC_API_URL` | Variable | Yes | Public API base URL |
| `SYNTHETIC_ALERT_WEBHOOK_URL` | Secret | No | Webhook URL notified on sustained failure |
| `SYNTHETIC_API_KEY` | Secret | No | Optional bearer token (never logged) |

## Running locally
```bash
FRONTEND_URL=https://app.example.com API_URL=https://api.example.com node scripts/synthetic-check.mjs
```

## Automated tests
```bash
node --test tests/synthetic-check.test.mjs
```
