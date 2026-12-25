#!/usr/bin/env bash
# Non-mutating Stellar RPC endpoint reachability and latency probe.
# Intended for running from the deployment/service network without exposing
# credentials or raw RPC payloads in logs or alerts.
set -euo pipefail

TIMEOUT_SECONDS="${PROBE_TIMEOUT_SECONDS:-5}"
RAW_URLS="${STELLAR_RPC_URLS:-${STELLAR_RPC_URL:-${SOROBAN_RPC_URL:-}}}"

if [[ -z "${RAW_URLS// }" ]]; then
  echo "ALERT: no Stellar RPC endpoints configured (set STELLAR_RPC_URLS, STELLAR_RPC_URL, or SOROBAN_RPC_URL)" >&2
  exit 1
fi

sanitize_url() {
  local url="$1"
  # Strip userinfo (user:pass@) and query/fragment (?token=...)
  url="$(printf '%s' "$url" | sed -E 's#(https?://)[^/@]+@#\1#; s/[?#].*$//')"
  printf '%s' "$url"
}

PROBE_PAYLOAD='{"jsonrpc":"2.0","id":1,"method":"getHealth"}'
FAILED=0

IFS=',' read -ra ENDPOINTS <<< "$RAW_URLS"
for raw_url in "${ENDPOINTS[@]}"; do
  url="$(printf '%s' "$raw_url" | xargs)"
  [[ -z "$url" ]] && continue

  safe_url="$(sanitize_url "$url")"
  body_file="$(mktemp)"

  set +e
  curl_out="$(curl -sS --max-time "$TIMEOUT_SECONDS" \
    -o "$body_file" \
    -w '%{http_code} %{time_total}' \
    -H 'Content-Type: application/json' \
    -d "$PROBE_PAYLOAD" \
    "$url" 2>/dev/null)"
  curl_rc=$?
  set -e

  if [[ $curl_rc -ne 0 ]]; then
    rm -f "$body_file"
    echo "ALERT endpoint=${safe_url} status=unreachable reason=curl_exit_${curl_rc}" >&2
    FAILED=1
    continue
  fi

  http_code="${curl_out%% *}"
  time_total="${curl_out##* }"
  latency_ms="$(awk -v t="$time_total" 'BEGIN { printf "%.0f", t * 1000 }')"

  if [[ ! "$http_code" =~ ^2[0-9]{2}$ ]]; then
    rm -f "$body_file"
    echo "ALERT endpoint=${safe_url} status=unhealthy reason=http_${http_code} latency=${latency_ms}ms" >&2
    FAILED=1
    continue
  fi

  if grep -q '"error"' "$body_file" 2>/dev/null; then
    rm -f "$body_file"
    echo "ALERT endpoint=${safe_url} status=unhealthy reason=rpc_error latency=${latency_ms}ms" >&2
    FAILED=1
    continue
  fi

  rm -f "$body_file"
  echo "OK endpoint=${safe_url} status=healthy latency=${latency_ms}ms"
done

exit "$FAILED"
