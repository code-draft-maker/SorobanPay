# SorobanPay SLOs & Alert Response Runbooks

This document defines the user-impact Service Level Objectives (SLOs), alert thresholds, owning services, and incident response procedures for SorobanPay.

## SLO Summary

| Signal | Owning Service | Objective | Alert Name | Threshold | Window (`for`) |
| --- | --- | --- | --- | --- | --- |
| API Availability | `api` | >= 99.9% non-5xx responses | `APIAvailabilitySLOBreach` | `< 0.999` | `5m` |
| API Latency (p95) | `api` | <= 500ms p95 response time | `APILatencySLOBreach` | `> 0.5s` | `5m` |
| Indexer Freshness | `indexer` | <= 60s behind latest ledger | `IndexerFreshnessSLOBreach` | `> 60s` | `3m` |
| Webhook Delivery Lag (p95) | `webhook-worker` | <= 30s p95 delivery lag | `WebhookDeliveryLagSLOBreach` | `> 30s` | `5m` |
| Ingress TLS Expiry (Warning) | `ingress` (`platform-infra`) | >= 14d remaining | `IngressCertificateExpiringSoon` | `< 14d` | `10m` |
| Ingress TLS Expiry (Critical) | `ingress` (`platform-infra`) | >= 3d remaining | `IngressCertificateExpiryCritical` | `< 3d` | `5m` |
| Ingress TLS Renewal | `ingress` (`platform-infra`) | `Ready=True` | `IngressCertificateRenewalFailed` | `condition="False"` | `15m` |

Prometheus rules are defined in [deploy/prometheus/slo-rules.yml](../../deploy/prometheus/slo-rules.yml) and visualized in [deploy/grafana/sorobanpay-slo-dashboard.json](../../deploy/grafana/sorobanpay-slo-dashboard.json).

---

## Response Runbooks

### APIAvailabilitySLOBreach

- **Owning Service:** `api`
- **Severity:** `critical`
- **Trigger:** `sorobanpay:api_availability:ratio_rate5m < 0.999` for `5m`
- **Triage Steps:**
  1. Check API pod/container health and recent deployments.
  2. Inspect 5xx error logs in the `api` service for database connection errors, Soroban RPC timeouts, or unhandled exceptions.
  3. Verify PostgreSQL and Redis connectivity.
- **Mitigation:** Roll back recent faulty deployments or scale `api` replicas if saturated.

### APILatencySLOBreach

- **Owning Service:** `api`
- **Severity:** `warning`
- **Trigger:** `sorobanpay:api_latency:p95_seconds5m > 0.5` for `5m`
- **Triage Steps:**
  1. Identify slow endpoints from HTTP duration histograms.
  2. Check database query latency, connection pool saturation, and Soroban RPC response times.
- **Mitigation:** Scale `api` horizontally, tune slow queries, or enable/verify caching.

### IndexerFreshnessSLOBreach

- **Owning Service:** `indexer`
- **Severity:** `critical`
- **Trigger:** `sorobanpay:indexer_freshness:lag_seconds > 60` for `3m`
- **Triage Steps:**
  1. Check `indexer` logs for Soroban RPC rate-limiting, network errors, or cursor stalls.
  2. Verify Stellar/Soroban RPC endpoint health.
  3. Confirm PostgreSQL write throughput is not blocking ledger commits.
- **Mitigation:** Switch to a healthy RPC endpoint or restart the stalled `indexer` worker.

### WebhookDeliveryLagSLOBreach

- **Owning Service:** `webhook-worker`
- **Severity:** `warning`
- **Trigger:** `sorobanpay:webhook_delivery:p95_lag_seconds5m > 30` for `5m`
- **Triage Steps:**
  1. Check `webhook-worker` queue depth and retry backlog.
  2. Identify failing or slow merchant webhook endpoints causing retry amplification.
- **Mitigation:** Scale `webhook-worker` replicas or circuit-break/rate-limit persistently failing merchant endpoints.

### IngressCertificateExpiringSoon

- **Owning Service:** `ingress` (Owner routing: `platform-infra`)
- **Severity:** `warning` (`< 14d`) / `critical` (`< 3d` via `IngressCertificateExpiryCritical`)
- **Trigger:** `(certmanager_certificate_expiration_timestamp_seconds - time()) < (14 * 86400)` for `10m`
- **Triage Steps:**
  1. Identify affected hostnames and namespace from the alert's `hostnames` and `namespace` annotations.
  2. Inspect certificate and order status: `kubectl describe certificate <name> -n <namespace>`.
- **Recovery Action:** Trigger manual renewal with `cmctl renew <name> -n <namespace>` and confirm `kubectl get certificate <name> -n <namespace>` reports `READY=True`.

### IngressCertificateRenewalFailed

- **Owning Service:** `ingress` (Owner routing: `platform-infra`)
- **Severity:** `critical`
- **Trigger:** `certmanager_certificate_ready_status{condition="False"} == 1` for `15m`
- **Triage Steps:**
  1. Check `cert-manager` controller logs and ACME challenge/order events for the affected hostnames.
  2. Verify DNS-01/HTTP-01 solver reachability and ClusterIssuer credentials without logging secrets.
- **Recovery Action:** Fix the solver/issuer issue, delete the failed `CertificateRequest` (`kubectl delete certificaterequest <req> -n <namespace>`), and run `cmctl renew <name> -n <namespace>` until `READY=True`.
