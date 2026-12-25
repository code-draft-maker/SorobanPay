# Kubernetes Connectivity Verification Runbook

Manifest application alone (`kubectl apply -k deploy/k8s/`) does not prove that intended traffic is allowed or that `default-deny-all` policies are enforced by the cluster CNI. Use this runbook in **non-production** or staging clusters to verify least-privilege `NetworkPolicy` enforcement.

> [!CAUTION]
> Never run ad-hoc probe pods or dump environment variables/secrets in production namespaces. Avoid logging credentials, tokens, or personally identifying data (PII) in probe output.

## Least-Privilege Connectivity Matrix

All pods in the `sorobanpay` namespace are subject to [`default-deny-all`](../../deploy/k8s/network-policy-default-deny.yaml) (`Ingress` and `Egress`). Only the flows below are explicitly permitted:

| Source (`app` / Namespace) | Destination (`app` / Namespace) | Port(s) | Protocol | Policy |
| --- | --- | --- | --- | --- |
| `ingress-nginx` namespace | `api` | `3001` | TCP | `api-network-policy` |
| `api`, `indexer`, `webhook-worker` | `postgresql` | `5432` | TCP | `*-network-policy` & `postgresql-network-policy` |
| `api`, `indexer`, `webhook-worker`, `postgresql` | `kube-system` (CoreDNS) | `53` | UDP / TCP | `*-network-policy` |
| `api`, `indexer`, `webhook-worker` | External (Soroban RPC / Webhooks) | `443` | TCP | `*-network-policy` |

## 1. Verify CNI Enforcement

Before testing application flows, confirm the cluster CNI supports and enforces `NetworkPolicy` (e.g., Calico, Cilium, or WeaveNet).

1. **Check CNI pods in `kube-system`:**
   ```bash
   kubectl get pods -n kube-system | grep -E "calico|cilium|weave"
   ```
2. **Test `default-deny-all` with an unlabelled probe pod:**
   Launch a temporary pod with no `app` label in `sorobanpay` and attempt to reach `postgresql:5432` and `api:3001`.
   ```bash
   kubectl run net-probe-deny --rm -i --tty --restart=Never -n sorobanpay \
     --image=busybox:1.36 -- sh -c '
       nc -zv -w 3 postgresql 5432 || echo "BLOCKED_PG"
       nc -zv -w 3 api 3001 || echo "BLOCKED_API"
     '
   ```
   - **Expected result:** Both connections time out (`BLOCKED_PG` and `BLOCKED_API`). If either succeeds, the cluster CNI is **not** enforcing `NetworkPolicy`.

## 2. Safe Non-Production Probes (Allowed Paths)

Run labelled probe pods in `sorobanpay` to verify that each workload's allowed egress/ingress paths work:

- **API / Indexer / Webhook-Worker → PostgreSQL (`5432`) & DNS (`53`):**
  ```bash
  for app in api indexer webhook-worker; do
    kubectl run "probe-${app}" --rm -i --restart=Never -n sorobanpay \
      --labels="app=${app}" --image=busybox:1.36 -- sh -c '
        nslookup postgresql.sorobanpay.svc.cluster.local >/dev/null && echo "DNS_OK"
        nc -zv -w 3 postgresql 5432 && echo "PG_OK"
      '
  done
  ```
  - **Expected result:** `DNS_OK` and `PG_OK` for each of `api`, `indexer`, and `webhook-worker`.

## 3. Expected Failures (Boundary Cases)

Verify that disallowed lateral and egress paths remain blocked:

- **`postgresql` → External HTTPS (`443`):**
  ```bash
  kubectl run probe-pg-egress --rm -i --restart=Never -n sorobanpay \
    --labels="app=postgresql" --image=busybox:1.36 -- sh -c '
      nc -zv -w 3 1.1.1.1 443 || echo "EGRESS_BLOCKED"
    '
  ```
  - **Expected result:** `EGRESS_BLOCKED` (`postgresql-network-policy` only permits DNS egress to `kube-system:53`).

- **Unlisted pod → `api:3001`:**
  - **Expected result:** Blocked by `api-network-policy` (only `ingress-nginx` namespace is permitted).

## Automated Verification

Run the focused static policy verification script to validate that all `NetworkPolicy` manifests in `deploy/k8s/` define `default-deny-all` and the expected least-privilege rules:

```bash
bash deploy/k8s/test_network_policies.sh
```
