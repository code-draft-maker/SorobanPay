# Backend Authorization and Role Matrix

This document maps SorobanPay backend route groups to their authentication mechanisms, tenant scoping, and required permissions/claims.

## 1. Authentication Mechanisms

| Mechanism | Middleware | Secret / Header | Token Payload / Context | Failure Statuses |
|---|---|---|---|---|
| **Merchant JWT** | `requireMerchant` (`backend/src/middleware/merchantAuth.ts`) | `Authorization: Bearer <jwt>` signed with `JWT_SECRET` | `{ address: string; iat: number; exp: number }` → sets `res.locals.merchantAddress` | `401` (missing/invalid/expired token), `503` (`JWT_SECRET` unset) |
| **Admin JWT** | `requireAdmin` (`backend/src/middleware/adminAuth.ts`) | `Authorization: Bearer <jwt>` signed with `ADMIN_JWT_SECRET` | `{ sub: string; role: "admin"; iat: number; exp: number }` | `401` (missing/invalid/expired token), `403` (wrong role), `503` (`ADMIN_JWT_SECRET` unset) |
| **Tenant Context** | `tenantAuthMiddleware` / `requireTenant` (`backend/src/middleware/tenantAuth.ts`) | `Authorization: Bearer <jwt>` (`tenant_id` claim) or `X-Tenant-ID` header | Sets `req.tenantId` and `req.user` | `400` (`requireTenant` when `req.tenantId` is missing) |
| **Unauthenticated** | None | — | Public / health / auth token issuance | — |

## 2. Route Group Matrix

| Route Group | Base Path(s) | Auth Mechanism | Tenant Scope | Required Permissions / Notes |
|---|---|---|---|---|
| **Auth** | `/api/v1/auth` | Unauthenticated | None | Issues merchant JWTs (`POST /v1/auth/token`) |
| **Health & Version** | `/health`, `/`, `/api` | Unauthenticated | Global | Liveness, readiness, and API version metadata |
| **Subscriptions** | `/api/v1/subscriptions` | `requireMerchant` | Merchant (`res.locals.merchantAddress`) | Merchant-scoped subscription management |
| **Analytics** | `/api/v1/analytics` | `requireMerchant` | Merchant (`res.locals.merchantAddress`) | Merchant-scoped revenue analytics |
| **Reports** | `/api/v1/reports` | `requireMerchant` | Merchant (`res.locals.merchantAddress`) | Merchant-scoped payment report exports |
| **Admin Dashboard** | `/api/v1/admin` | `requireAdmin` | Global (cross-tenant) | Requires `role: "admin"` signed with `ADMIN_JWT_SECRET` |
| **Tenant Admin** | `/v1/admin` | `tenantAuthMiddleware` / admin | Tenant (`req.tenantId`) | Tenant administration operations |
| **Payments, Webhooks, Summaries, Reconcile, Notifications** | `/api/v1/payments`, `/api/v1/webhooks`, `/api/v1/summaries`, `/api/v1/reconcile`, `/api/v1/notifications` | `tenantAuthMiddleware` (global) + route-level checks | Tenant / Merchant | Scoped by `req.tenantId` or route-level auth |
| **GraphQL** | `/graphql` | `tenantAuthMiddleware` | Tenant (`req.tenantId`) | Inherits global tenant context when enabled |

## 3. Security & Isolation Guarantees

- **Separate Secrets**: Merchant (`JWT_SECRET`) and Admin (`ADMIN_JWT_SECRET`) tokens use distinct signing secrets; a merchant token cannot authenticate against admin routes.
- **No Secret/PII Logging**: Auth middlewares never log raw tokens, secrets, or personally identifying data.
- **On-Chain Source of Truth**: Backend authorization gates off-chain API access; on-chain state transitions remain enforced by the Soroban smart contract's `require_auth()`.
