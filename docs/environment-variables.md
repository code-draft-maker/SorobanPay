# Environment Variable Ownership and Lifecycle Matrix

This document defines the ownership, visibility, requirement status, safe example values, and rotation/restart lifecycle for all environment variables across SorobanPay services.

> [!IMPORTANT]
> Never commit real credentials, private keys, or production secrets to `.env.example` files or documentation. Always use placeholder values in examples.

## Ownership & Lifecycle Matrix

| Variable | Owning Service | Visibility | Required / Optional | Safe Example | Rotation / Restart Effect |
| --- | --- | --- | --- | --- | --- |
| `POSTGRES_USER` | PostgreSQL / Compose | Public | Required (Compose) | `sorobanpay` | Requires PostgreSQL container recreation if changed after volume init. |
| `POSTGRES_PASSWORD` | PostgreSQL / Compose | Secret | Required (Compose) | `devpassword` | Rotate in DB first, then update `DATABASE_URL` and restart Backend. |
| `POSTGRES_DB` | PostgreSQL / Compose | Public | Required (Compose) | `sorobanpay` | Requires PostgreSQL container recreation if changed after volume init. |
| `DATABASE_URL` | Backend | Secret | Required | `postgresql://user:password@localhost:5432/sorobanpay?schema=public` | Requires Backend restart to open new connection pool. |
| `REDIS_URL` | Backend | Secret | Optional (Required for multi-instance SEP-10 & retry queue) | `redis://localhost:6379` | Requires Backend restart; falls back to PostgreSQL for cache if unset. |
| `CACHE_TTL_SUBSCRIPTIONS` | Backend | Public | Optional (default: `60`) | `60` | Requires Backend restart to apply new TTLs. |
| `CACHE_TTL_ANALYTICS` | Backend | Public | Optional (default: `300`) | `300` | Requires Backend restart to apply new TTLs. |
| `CACHE_TTL_SUBSCRIPTION_DETAIL` | Backend | Public | Optional (default: `30`) | `30` | Requires Backend restart to apply new TTLs. |
| `RPC_URL` | Backend | Public | Required | `https://soroban-testnet.stellar.org` | Requires Backend restart; must match `NETWORK_PASSPHRASE`. |
| `NETWORK_PASSPHRASE` | Backend | Public | Required | `Test SDF Network ; September 2015` | Requires Backend restart; must match `RPC_URL`. |
| `CONTRACT_ID` | Backend | Public | Required | `CXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX` | Requires Backend restart; contract remains the source of truth for on-chain state. |
| `PORT` | Backend | Public | Optional (default: `3001`, Compose: `4000`) | `3001` | Requires Backend restart and reverse-proxy/Compose port alignment. |
| `API_BASE_URL` | Backend | Public | Optional (default: `http://localhost:3001`) | `http://localhost:3001` | Requires Backend restart; updates generated absolute links. |
| `WEBHOOK_SECRET` | Backend | Secret | Optional (Required if webhooks enabled) | `replace-with-64-hex-char-secret` | Rotate in webhook sender and Backend, then restart Backend. |
| `RATE_LIMIT_TRUST_PROXY` | Backend | Public | Optional (default: `false`) | `false` | Requires Backend restart. |
| `OTEL_SDK_DISABLED` | Backend | Public | Optional (default: `false`) | `false` | Requires Backend restart. |
| `OTEL_SAMPLING_RATE` | Backend | Public | Optional (default: `1.0`) | `1.0` | Requires Backend restart. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Backend | Public | Optional (default: `http://localhost:4318`) | `http://localhost:4318` | Requires Backend restart. |
| `OTEL_SERVICE_NAME` | Backend | Public | Optional (default: `sorobanpay-backend`) | `sorobanpay-backend` | Requires Backend restart. |
| `EMAIL_DRY_RUN` | Backend | Public | Optional (default: `true`) | `true` | Requires Backend restart. |
| `SMTP_HOST` | Backend | Public | Optional (Required when `EMAIL_DRY_RUN=false`) | `smtp.example.com` | Requires Backend restart. |
| `SMTP_PORT` | Backend | Public | Optional (default: `587`) | `587` | Requires Backend restart. |
| `SMTP_USER` | Backend | Secret | Optional (Required when `EMAIL_DRY_RUN=false`) | `smtp-user-placeholder` | Requires Backend restart. |
| `SMTP_PASS` | Backend | Secret | Optional (Required when `EMAIL_DRY_RUN=false`) | `smtp-pass-placeholder` | Rotate at SMTP provider, update env, and restart Backend. |
| `SMTP_FROM` | Backend | Public | Optional (default: `noreply@sorobanpay.com`) | `noreply@sorobanpay.com` | Requires Backend restart. |
| `ADMIN_JWT_SECRET` | Backend | Secret | Required (Admin routes) | `change-me-in-dev-only` | Requires Backend restart; invalidates existing admin JWTs immediately. |
| `AUDIT_RETENTION_YEARS` | Backend | Public | Optional (default: `7`) | `7` | Requires Backend restart. |
| `NEXT_PUBLIC_STELLAR_NETWORK` | Frontend | Public | Optional (default: `testnet`) | `testnet` | Requires Frontend rebuild/redeploy (inlined at build time). |
| `NEXT_PUBLIC_CONTRACT_ID` | Frontend | Public | Required | `CXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX` | Requires Frontend rebuild/redeploy (inlined at build time). |
| `NEXT_PUBLIC_RPC_URL` | Frontend | Public | Optional (derived from network) | `https://soroban-testnet.stellar.org` | Requires Frontend rebuild/redeploy (inlined at build time). |
| `NEXT_PUBLIC_NETWORK_PASSPHRASE` | Frontend | Public | Optional (derived from network) | `Test SDF Network ; September 2015` | Requires Frontend rebuild/redeploy (inlined at build time). |
| `NEXT_PUBLIC_FF_STAGED_PAYMENTS` | Frontend | Public | Optional (default: `false`) | `false` | Requires Frontend rebuild/redeploy (inlined at build time). |
| `NEXT_PUBLIC_FF_BATCH_EXECUTE` | Frontend | Public | Optional (default: `false`) | `false` | Requires Frontend rebuild/redeploy (inlined at build time). |
| `NEXT_PUBLIC_FF_PAYMENT_RETRY` | Frontend | Public | Optional (default: `false`) | `false` | Requires Frontend rebuild/redeploy (inlined at build time). |
