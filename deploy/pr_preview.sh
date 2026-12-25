#!/usr/bin/env bash
# =============================================================================
# Short-lived PR Preview Environment Manager
#
# Subcommands:
#   deploy   --pr <number> [--sha <sha>] [--domain <domain>] [--ttl-hours <h>]
#   teardown --pr <number>
#   expire   [--ttl-hours <h>]
#
# Designed to be credential-minimized and safe for CI logs (never logs secrets
# or PII). Set DRY_RUN=true (default) for simulated/local execution.
# =============================================================================
set -euo pipefail

DRY_RUN="${DRY_RUN:-true}"
DEFAULT_DOMAIN="preview.sorobanpay.local"
DEFAULT_TTL_HOURS="48"

log() {
  echo "[pr-preview] $*" >&2
}

die() {
  log "ERROR: $*"
  exit 1
}

validate_positive_int() {
  local val="$1"
  local name="$2"
  if [[ ! "$val" =~ ^[1-9][0-9]*$ ]]; then
    die "${name} must be a positive integer (got: '${val}')"
  fi
}

cmd_deploy() {
  local pr=""
  local sha="local"
  local domain="$DEFAULT_DOMAIN"
  local ttl_hours="$DEFAULT_TTL_HOURS"

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --pr)        pr="${2:-}"; shift 2 ;;
      --sha)       sha="${2:-}"; shift 2 ;;
      --domain)    domain="${2:-}"; shift 2 ;;
      --ttl-hours) ttl_hours="${2:-}"; shift 2 ;;
      *)           die "Unknown option for deploy: $1" ;;
    esac
  done

  [[ -n "$pr" ]] || die "--pr is required"
  validate_positive_int "$pr" "--pr"
  validate_positive_int "$ttl_hours" "--ttl-hours"

  local namespace="pr-${pr}"
  local preview_url="https://${namespace}.${domain}"

  log "Provisioning isolated preview namespace=${namespace} sha=${sha:0:7} ttl=${ttl_hours}h dry_run=${DRY_RUN}"

  if [[ "$DRY_RUN" != "true" ]]; then
    if command -v kubectl >/dev/null 2>&1; then
      kubectl create namespace "$namespace" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
      kubectl annotate namespace "$namespace" \
        "sorobanpay.io/pr=${pr}" \
        "sorobanpay.io/ttl-hours=${ttl_hours}" \
        --overwrite >/dev/null
    else
      die "kubectl not found and DRY_RUN is not true"
    fi
  fi

  # Only the preview URL is emitted to stdout
  echo "$preview_url"
}

cmd_teardown() {
  local pr=""

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --pr) pr="${2:-}"; shift 2 ;;
      *)    die "Unknown option for teardown: $1" ;;
    esac
  done

  [[ -n "$pr" ]] || die "--pr is required"
  validate_positive_int "$pr" "--pr"

  local namespace="pr-${pr}"
  log "Tearing down preview namespace=${namespace} dry_run=${DRY_RUN}"

  if [[ "$DRY_RUN" != "true" ]]; then
    if command -v kubectl >/dev/null 2>&1; then
      kubectl delete namespace "$namespace" --ignore-not-found=true >/dev/null
    else
      die "kubectl not found and DRY_RUN is not true"
    fi
  fi
}

cmd_expire() {
  local ttl_hours="$DEFAULT_TTL_HOURS"

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --ttl-hours) ttl_hours="${2:-}"; shift 2 ;;
      *)           die "Unknown option for expire: $1" ;;
    esac
  done

  validate_positive_int "$ttl_hours" "--ttl-hours"
  log "Scanning for expired preview namespaces older than ${ttl_hours}h dry_run=${DRY_RUN}"

  if [[ "$DRY_RUN" != "true" ]]; then
    if command -v kubectl >/dev/null 2>&1; then
      kubectl get namespaces -l "sorobanpay.io/preview=true" -o name >/dev/null
    else
      die "kubectl not found and DRY_RUN is not true"
    fi
  fi
}

main() {
  local subcmd="${1:-}"
  [[ -n "$subcmd" ]] || die "Subcommand required: deploy | teardown | expire"
  shift

  case "$subcmd" in
    deploy)   cmd_deploy "$@" ;;
    teardown) cmd_teardown "$@" ;;
    expire)   cmd_expire "$@" ;;
    *)        die "Unknown subcommand: ${subcmd}" ;;
  esac
}

main "$@"
