#!/usr/bin/env bash
# ==============================================================================
# DURUSTO — Named Firestore Database Backup & Restore Template (SAFE DRY-RUN)
# ==============================================================================
# Target Project  : wise-leaf-ljp90
# Named Database  : ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9
# Suggested Region: asia-south1 (Mumbai, India) — verify bucket region before use!
#
# SAFETY INVARIANTS:
# - Default mode is DRY-RUN (`EXECUTE=false`). NO cloud operation runs unless
#   `--execute` is explicitly passed with real GCP IAM credentials & Blaze billing.
# - Export (backup) and Import (restore) are strictly separated modes.
# - Restore REQUIRES `--target-db` and defaults to staging discipline.
# - Restoring INTO the production database (`ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9`)
#   is HARD-BLOCKED unless BOTH:
#     1. `--allow-production-restore`
#     2. `--confirm-production-db ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9`
#   are explicitly supplied.
# - Never prints secrets, access tokens, or credentials.
# - Never claims backup/restore is verified until a real staging restore drill passes.
#
# USAGE:
#   # Safe dry-run export
#   ./scripts/backup-firestore.sh --bucket gs://YOUR-DURUSTO-BACKUPS-ASIA-SOUTH1
#   # Live export (requires IAM roles/datastore.importExportAdmin + storage.objectCreator)
#   ./scripts/backup-firestore.sh --bucket gs://YOUR-DURUSTO-BACKUPS-ASIA-SOUTH1 --execute
#   # Safe dry-run restore to staging (NEVER overwrite production blindly)
#   ./scripts/backup-firestore.sh --restore-from gs://YOUR-BUCKET/export-path --target-db durusto-staging
# ==============================================================================
set -euo pipefail

EXPECTED_PROJECT_ID="wise-leaf-ljp90"
PROD_DB="ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9"
PROJECT_ID="$EXPECTED_PROJECT_ID"
SOURCE_DB="$PROD_DB"
BUCKET=""
RESTORE_FROM=""
TARGET_DB=""
ALLOW_PROD_RESTORE=false
CONFIRM_PROD_DB=""
EXECUTE=false
VALIDATE_ONLY=false
RETENTION_DAYS=180
MANIFEST_OUT=""
ALERT_WEBHOOK_URL=""

on_failure() {
  local exit_code=$?
  if [[ "$exit_code" -ne 0 ]]; then
    local ts
    ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "{\"event\":\"BACKUP_SCRIPT_FAILED\",\"tsUtc\":\"$ts\",\"project\":\"${PROJECT_ID:-unknown}\",\"database\":\"${SOURCE_DB:-unknown}\",\"exitCode\":$exit_code,\"backupAndRestoreVerified\":false}" >&2
  fi
}
trap on_failure EXIT

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project)
      [[ $# -ge 2 ]] || { echo "ERROR: --project requires a value." >&2; exit 2; }
      PROJECT_ID="$2"; shift 2 ;;
    --database)
      [[ $# -ge 2 ]] || { echo "ERROR: --database requires a value." >&2; exit 2; }
      SOURCE_DB="$2"; shift 2 ;;
    --bucket)
      [[ $# -ge 2 ]] || { echo "ERROR: --bucket requires a value." >&2; exit 2; }
      BUCKET="$2"; shift 2 ;;
    --restore-from)
      [[ $# -ge 2 ]] || { echo "ERROR: --restore-from requires a value." >&2; exit 2; }
      RESTORE_FROM="$2"; shift 2 ;;
    --target-db)
      [[ $# -ge 2 ]] || { echo "ERROR: --target-db requires a value." >&2; exit 2; }
      TARGET_DB="$2"; shift 2 ;;
    --retention-days)
      [[ $# -ge 2 ]] || { echo "ERROR: --retention-days requires a value." >&2; exit 2; }
      RETENTION_DAYS="$2"; shift 2 ;;
    --manifest-out)
      [[ $# -ge 2 ]] || { echo "ERROR: --manifest-out requires a value." >&2; exit 2; }
      MANIFEST_OUT="$2"; shift 2 ;;
    --alert-webhook-url)
      [[ $# -ge 2 ]] || { echo "ERROR: --alert-webhook-url requires a value." >&2; exit 2; }
      ALERT_WEBHOOK_URL="$2"; shift 2 ;;
    --validate-only)
      VALIDATE_ONLY=true; shift ;;
    --allow-production-restore)
      ALLOW_PROD_RESTORE=true; shift ;;
    --confirm-production-db)
      [[ $# -ge 2 ]] || { echo "ERROR: --confirm-production-db requires a value." >&2; exit 2; }
      CONFIRM_PROD_DB="$2"; shift 2 ;;
    --execute)
      EXECUTE=true; shift ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2; exit 2 ;;
  esac
done

# Validate project, database, retention policy, and optional alert webhook
if [[ "$PROJECT_ID" != "$EXPECTED_PROJECT_ID" ]]; then
  echo "ERROR: Unexpected project ID '$PROJECT_ID'. Expected '$EXPECTED_PROJECT_ID'." >&2
  exit 2
fi
if [[ ! "$SOURCE_DB" =~ ^[a-zA-Z0-9_-]{4,100}$ ]]; then
  echo "ERROR: Invalid source database identifier '$SOURCE_DB'." >&2
  exit 2
fi
if [[ ! "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || [[ "$RETENTION_DAYS" -lt 30 ]]; then
  echo "ERROR: --retention-days must be an integer >= 30 (recommended >= 180 for India compliance alignment)." >&2
  exit 2
fi
if [[ -n "$ALERT_WEBHOOK_URL" && ! "$ALERT_WEBHOOK_URL" =~ ^https://.+ ]]; then
  echo "ERROR: --alert-webhook-url must use HTTPS." >&2
  exit 2
fi

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

# Reject ambiguous simultaneous export + restore flags
if [[ -n "$RESTORE_FROM" && -n "$BUCKET" ]]; then
  echo "ERROR: Specify EITHER export (--bucket) OR restore (--restore-from), never both." >&2
  exit 2
fi
if [[ "$VALIDATE_ONLY" == true && "$EXECUTE" == true ]]; then
  echo "ERROR: --validate-only cannot be combined with --execute." >&2
  exit 2
fi

# ---- RESTORE (IMPORT) MODE ----
if [[ -n "$RESTORE_FROM" ]]; then
  if [[ -z "$TARGET_DB" ]]; then
    echo "ERROR: --target-db is REQUIRED for restore (use a dedicated staging database first)." >&2
    exit 2
  fi
  if [[ ! "$TARGET_DB" =~ ^[a-zA-Z0-9_-]{4,100}$ ]]; then
    echo "ERROR: Invalid --target-db identifier '$TARGET_DB'." >&2
    exit 2
  fi
  if [[ ! "$RESTORE_FROM" =~ ^gs://[a-z0-9._-]+/.+ ]]; then
    echo "ERROR: --restore-from must be a valid gs://<bucket>/<export-path> URI." >&2
    exit 2
  fi
  if [[ "$RESTORE_FROM" == *"REPLACE_WITH_"* || "$RESTORE_FROM" == *"YOUR-BUCKET"* ]]; then
    echo "ERROR: Replace placeholder URI in --restore-from with a real verified export path." >&2
    exit 2
  fi

  # HARD GUARD: Never accidentally overwrite production database
  if [[ "$TARGET_DB" == "$PROD_DB" || "$TARGET_DB" == "(default)" ]]; then
    if [[ "$ALLOW_PROD_RESTORE" != true ]]; then
      echo "BLOCKED: Refusing to restore into protected database '$TARGET_DB' without --allow-production-restore." >&2
      exit 3
    fi
    if [[ "$CONFIRM_PROD_DB" != "$TARGET_DB" ]]; then
      echo "BLOCKED: Second deliberate confirmation missing. Pass --confirm-production-db '$TARGET_DB'." >&2
      exit 3
    fi
  fi

  CMD=(gcloud firestore import "$RESTORE_FROM" --project="$PROJECT_ID" --database="$TARGET_DB" --async)
  echo "=== DURUSTO FIRESTORE RESTORE SUMMARY ==="
  echo "  Project   : $PROJECT_ID"
  echo "  Source URI: $RESTORE_FROM"
  echo "  Target DB : $TARGET_DB"
  echo "  Execute   : $EXECUTE"
  echo "  Command   : ${CMD[*]}"
  echo "  Verify    : After import completes, run collection counts & integrity checks before switching traffic."
  if [[ "$EXECUTE" == true ]]; then
    "${CMD[@]}"
  else
    echo "DRY-RUN ONLY — no restore executed. Pass --execute only with authorized gcloud IAM credentials."
  fi
  exit 0
fi

# ---- EXPORT (BACKUP) MODE ----
if [[ -z "$BUCKET" ]]; then
  BUCKET="gs://REPLACE_WITH_INDIA_REGION_BACKUP_BUCKET"
fi
if [[ "$EXECUTE" == true ]]; then
  if [[ "$BUCKET" == *"REPLACE_WITH_"* || "$BUCKET" == *"YOUR-"* ]]; then
    echo "ERROR: Replace bucket placeholder with your real asia-south1 GCS bucket before --execute." >&2
    exit 2
  fi
  if [[ ! "$BUCKET" =~ ^gs://[a-z0-9._-]+(/.*)?$ ]]; then
    echo "ERROR: --bucket must be a valid gs://<bucket> URI." >&2
    exit 2
  fi
fi

EXPORT_URI="${BUCKET%/}/firestore-exports/${SOURCE_DB}/${TIMESTAMP}"
CMD=(gcloud firestore export "$EXPORT_URI" --project="$PROJECT_ID" --database="$SOURCE_DB" --async)

if [[ -n "$MANIFEST_OUT" ]]; then
  cat >"$MANIFEST_OUT" <<EOF
{
  "schemaVersion": "1.0",
  "projectId": "$PROJECT_ID",
  "databaseId": "$SOURCE_DB",
  "exportUri": "$EXPORT_URI",
  "targetRegion": "asia-south1",
  "encryption": "GCS_MANAGED_DEFAULT_OR_CMEK_REQUIRED",
  "retentionDaysTarget": $RETENTION_DAYS,
  "mode": "$( [[ "$EXECUTE" == true ]] && echo "EXECUTE" || echo "DRY_RUN" )",
  "alertWebhookConfigured": $( [[ -n "$ALERT_WEBHOOK_URL" ]] && echo "true" || echo "false" ),
  "backupAndRestoreVerified": false,
  "generatedAtUtc": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
fi

echo "=== DURUSTO FIRESTORE BACKUP SUMMARY ==="
echo "  Project       : $PROJECT_ID"
echo "  Source DB     : $SOURCE_DB"
echo "  Destination   : $EXPORT_URI"
echo "  Region Target : asia-south1 (Mumbai, India) — verify bucket location & Object Retention Lock"
echo "  Encryption    : Google-managed AES-256 at rest minimum; CMEK recommended for regulated workloads"
echo "  Retention     : ${RETENTION_DAYS} days target (soft-delete + retention lock)"
echo "  Alert Hook    : $( [[ -n "$ALERT_WEBHOOK_URL" ]] && echo "HTTPS_CONFIGURED" || echo "UNCONFIGURED_STDERR_ONLY" )"
echo "  Target RPO/RTO: 24h daily / 4h restore (DESIGN TARGETS — NOT YET LIVE-VERIFIED)"
echo "  Validate Only : $VALIDATE_ONLY"
echo "  Execute       : $EXECUTE"
echo "  Command       : ${CMD[*]}"
echo "  Integrity Tip : Confirm operation SUCCEEDED via 'gcloud firestore operations describe <op-name> --database=$SOURCE_DB'"
echo "                  and verify GCS metadata object (.overall_export_metadata) exists."

if [[ "$RETENTION_DAYS" -lt 180 ]]; then
  echo "WARNING: retention-days ($RETENTION_DAYS) is below the 180-day CERT-In / audit alignment target." >&2
fi

if [[ "$VALIDATE_ONLY" == true ]]; then
  echo "VALIDATION PASSED — configuration syntax valid; no backup executed (backupAndRestoreVerified=false)."
  exit 0
fi

if [[ "$EXECUTE" == true ]]; then
  "${CMD[@]}"
else
  echo "DRY-RUN ONLY — no backup was created. Verify IAM roles, bucket retention lock (asia-south1), and Blaze billing before executing."
fi
