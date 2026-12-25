#!/usr/bin/env bash
# Automated PostgreSQL minor-version upgrade validation against an isolated
# representative snapshot. Never applies changes to production data.
# Usage: ./scripts/db-upgrade-validation.sh

set -euo pipefail

SOURCE_PG_VERSION="${SOURCE_PG_VERSION:-15.8}"
TARGET_PG_VERSION="${TARGET_PG_VERSION:-15.10}"
SOURCE_DATABASE_URL="${SOURCE_DATABASE_URL:-}"
TARGET_DATABASE_URL="${TARGET_DATABASE_URL:-}"
REQUIRED_TABLES="${REQUIRED_TABLES:-Subscription,Payment,AuditLog,_prisma_migrations}"
REPORT_FILE="${REPORT_FILE:-/tmp/pg-upgrade-validation-report.json}"
LOG_FILE="${LOG_FILE:-/tmp/pg-upgrade-validation.log}"
DRY_RUN="${DRY_RUN:-false}"

START_EPOCH="$(date +%s)"
TEMP_DUMP=""

log_msg() {
  local level="$1"
  local msg="$2"
  local line
  line="$(printf '[%s][%s] %s' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$level" "$msg")"
  echo "$line"
  echo "$line" >> "$LOG_FILE"
}

cleanup() {
  if [[ -n "$TEMP_DUMP" && -f "$TEMP_DUMP" ]]; then
    rm -f "$TEMP_DUMP"
  fi
}

trap cleanup EXIT

validate_version_format() {
  local ver="$1"
  if [[ ! "$ver" =~ ^[0-9]+\.[0-9]+$ ]]; then
    log_msg "ERROR" "Invalid PostgreSQL version format: '$ver' (expected major.minor, e.g. 15.8)"
    return 1
  fi
}

validate_upgrade_path() {
  local src="$1"
  local tgt="$2"

  validate_version_format "$src"
  validate_version_format "$tgt"

  local src_major="${src%%.*}"
  local src_minor="${src#*.}"
  local tgt_major="${tgt%%.*}"
  local tgt_minor="${tgt#*.}"

  if [[ "$src_major" -ne "$tgt_major" ]]; then
    log_msg "ERROR" "Unsupported major-version upgrade path: ${src} -> ${tgt} (minor-version upgrades only)"
    return 1
  fi

  if [[ "$tgt_minor" -lt "$src_minor" ]]; then
    log_msg "ERROR" "Unsupported downgrade path: ${src} -> ${tgt}"
    return 1
  fi

  log_msg "INFO" "Validated supported minor-version upgrade path: ${src} -> ${tgt}"
}

guard_against_production() {
  local url="$1"
  local label="$2"
  if [[ -z "$url" ]]; then
    return 0
  fi
  if [[ "${url,,}" =~ (prod|production) ]]; then
    log_msg "ERROR" "Refusing to run: ${label} appears to reference a production database"
    return 1
  fi
}

write_report() {
  local status="$1"
  local end_epoch
  local duration
  end_epoch="$(date +%s)"
  duration=$((end_epoch - START_EPOCH))

  mkdir -p "$(dirname "$REPORT_FILE")"
  cat > "$REPORT_FILE" <<EOF
{
  "status": "${status}",
  "source_version": "${SOURCE_PG_VERSION}",
  "target_version": "${TARGET_PG_VERSION}",
  "duration_seconds": ${duration},
  "dry_run": ${DRY_RUN},
  "timestamp": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
  log_msg "INFO" "Wrote validation report to ${REPORT_FILE} (status=${status}, duration=${duration}s)"
}

main() {
  mkdir -p "$(dirname "$LOG_FILE")"
  : > "$LOG_FILE"

  log_msg "INFO" "Starting PostgreSQL minor-version upgrade validation (${SOURCE_PG_VERSION} -> ${TARGET_PG_VERSION})"

  if ! validate_upgrade_path "$SOURCE_PG_VERSION" "$TARGET_PG_VERSION"; then
    write_report "failed"
    exit 1
  fi

  if ! guard_against_production "$SOURCE_DATABASE_URL" "SOURCE_DATABASE_URL" || \
     ! guard_against_production "$TARGET_DATABASE_URL" "TARGET_DATABASE_URL"; then
    write_report "failed"
    exit 1
  fi

  if [[ "$DRY_RUN" == "true" ]]; then
    log_msg "INFO" "DRY_RUN=true: skipping live database dump/restore checks"
    write_report "passed"
    exit 0
  fi

  if [[ -z "$SOURCE_DATABASE_URL" || -z "$TARGET_DATABASE_URL" ]]; then
    log_msg "ERROR" "SOURCE_DATABASE_URL and TARGET_DATABASE_URL must be set when DRY_RUN=false"
    write_report "failed"
    exit 1
  fi

  TEMP_DUMP="$(mktemp /tmp/pg-upgrade-snapshot-XXXXXX.sql)"

  log_msg "INFO" "Dumping representative snapshot from isolated source database"
  pg_dump --no-owner --no-privileges --clean --if-exists "$SOURCE_DATABASE_URL" > "$TEMP_DUMP"

  log_msg "INFO" "Restoring snapshot into isolated target PostgreSQL ${TARGET_PG_VERSION} instance"
  psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$TEMP_DUMP" >> "$LOG_FILE" 2>&1

  log_msg "INFO" "Verifying target server startup health, extensions, and required tables"
  psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "SELECT version();" >> "$LOG_FILE" 2>&1
  psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "SELECT extname, extversion FROM pg_extension ORDER BY extname;" >> "$LOG_FILE" 2>&1

  IFS=',' read -ra tables <<< "$REQUIRED_TABLES"
  for tbl in "${tables[@]}"; do
    tbl_trimmed="$(echo "$tbl" | xargs)"
    if ! psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "SELECT to_regclass('public.\"${tbl_trimmed}\"') IS NOT NULL;" | grep -q "t"; then
      log_msg "ERROR" "Missing required table after upgrade: ${tbl_trimmed}"
      write_report "failed"
      exit 1
    fi
  done

  write_report "passed"
}

main "$@"
