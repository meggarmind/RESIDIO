#!/usr/bin/env bash
# Incrementally mirror stored files into an rclone `crypt` remote on R2 (#415). The source is
# Supabase Storage (`storage`, the default) or the email import's own R2 bucket (`email`, #1502).
# Changed or deleted files are moved into a dated folder instead of being lost; folders older
# than DELETED_KEEP_DAYS (default 30) are purged after each sync (#963).
#
# Usage: files-sync.sh <prod|stage> [storage|email]
# Env:   FILES_CRYPT_PASSWORD, FILES_CRYPT_PASSWORD2, R2_*, and for the source:
#        storage: STORAGE_S3_ENDPOINT, STORAGE_S3_REGION, STORAGE_S3_ACCESS_KEY_ID,
#                 STORAGE_S3_SECRET_ACCESS_KEY.
#        email:   EMAIL_FILES_R2_ENDPOINT, EMAIL_FILES_R2_BUCKET, EMAIL_FILES_R2_ACCESS_KEY_ID,
#                 EMAIL_FILES_R2_SECRET_ACCESS_KEY (a read-only token). None set: nothing to do.
set -euo pipefail
set +x

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/backup/r2-env.sh
. "${here}/r2-env.sh"
# shellcheck source=scripts/backup/retention.sh
. "${here}/retention.sh"

env_name="${1:-}"
source_kind="${2:-storage}"
case "${env_name}:${source_kind}" in
  prod:storage | stage:storage | prod:email | stage:email) ;;
  *)
    echo "::error::usage: files-sync.sh <prod|stage> [storage|email]"
    exit 2
    ;;
esac

if [ "$source_kind" = storage ]; then
  require_env STORAGE_S3_ENDPOINT STORAGE_S3_REGION STORAGE_S3_ACCESS_KEY_ID \
    STORAGE_S3_SECRET_ACCESS_KEY

  # Source: Supabase's S3-compatible endpoint. Each bucket is a top-level directory.
  export RCLONE_CONFIG_SUPA_TYPE=s3
  export RCLONE_CONFIG_SUPA_PROVIDER=Other
  export RCLONE_CONFIG_SUPA_ENDPOINT="$STORAGE_S3_ENDPOINT"
  export RCLONE_CONFIG_SUPA_REGION="$STORAGE_S3_REGION"
  export RCLONE_CONFIG_SUPA_ACCESS_KEY_ID="$STORAGE_S3_ACCESS_KEY_ID"
  export RCLONE_CONFIG_SUPA_SECRET_ACCESS_KEY="$STORAGE_S3_SECRET_ACCESS_KEY"
  export RCLONE_CONFIG_SUPA_NO_CHECK_BUCKET=true
  source_path="SUPA:"
  mirror="files/${env_name}"
else
  if [ -z "${EMAIL_FILES_R2_ENDPOINT:-}${EMAIL_FILES_R2_BUCKET:-}${EMAIL_FILES_R2_ACCESS_KEY_ID:-}${EMAIL_FILES_R2_SECRET_ACCESS_KEY:-}" ]; then
    echo "::notice::No email files bucket is configured for ${env_name}: nothing to mirror"
    exit 0
  fi
  require_env EMAIL_FILES_R2_ENDPOINT EMAIL_FILES_R2_BUCKET EMAIL_FILES_R2_ACCESS_KEY_ID \
    EMAIL_FILES_R2_SECRET_ACCESS_KEY
  if [ "$EMAIL_FILES_R2_BUCKET" = "$R2_BUCKET" ]; then
    echo "::error::EMAIL_FILES_R2_BUCKET is the backup bucket: it would be mirrored into itself"
    exit 1
  fi

  export RCLONE_CONFIG_EMAILFILES_TYPE=s3
  export RCLONE_CONFIG_EMAILFILES_PROVIDER=Cloudflare
  export RCLONE_CONFIG_EMAILFILES_ENDPOINT="$EMAIL_FILES_R2_ENDPOINT"
  export RCLONE_CONFIG_EMAILFILES_ACCESS_KEY_ID="$EMAIL_FILES_R2_ACCESS_KEY_ID"
  export RCLONE_CONFIG_EMAILFILES_SECRET_ACCESS_KEY="$EMAIL_FILES_R2_SECRET_ACCESS_KEY"
  export RCLONE_CONFIG_EMAILFILES_NO_CHECK_BUCKET=true
  source_path="EMAILFILES:${EMAIL_FILES_R2_BUCKET}"
  mirror="files/${env_name}-email"
fi

require_env FILES_CRYPT_PASSWORD FILES_CRYPT_PASSWORD2

# Destination: crypt over R2. rclone requires crypt passwords in obscured form; mask the
# derived values so they cannot appear in the log.
pw1="$(rclone obscure "$FILES_CRYPT_PASSWORD")"
pw2="$(rclone obscure "$FILES_CRYPT_PASSWORD2")"
echo "::add-mask::${pw1}"
echo "::add-mask::${pw2}"
export RCLONE_CONFIG_FILESCRYPT_TYPE=crypt
export RCLONE_CONFIG_FILESCRYPT_REMOTE="R2:${R2_BUCKET}/${mirror}"
export RCLONE_CONFIG_FILESCRYPT_PASSWORD="$pw1"
export RCLONE_CONFIG_FILESCRYPT_PASSWORD2="$pw2"

day="$(date -u +%Y-%m-%d)"

# Fail loudly if the source cannot be listed (bad key, wrong endpoint) rather than
# discovering it from an empty mirror.
rclone lsd "$source_path" >/dev/null

echo "Syncing ${env_name} ${source_kind} files into encrypted mirror (changes kept in deleted/${day})"
rclone sync "$source_path" FILESCRYPT:current \
  --backup-dir "FILESCRYPT:deleted/${day}" \
  --transfers 4 \
  --stats-one-line --stats 30s

# Only after a successful sync: deleted/<day> folders older than DELETED_KEEP_DAYS (default 30) go.
purge_old_deleted
check_bucket_size

echo "Mirror of ${env_name} ${source_kind} files complete"
