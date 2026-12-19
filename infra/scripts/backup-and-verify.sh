#!/usr/bin/env bash
# Automated PostgreSQL Backup & Restore Verification Script (Assessment 14)
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="${BACKUP_DIR}/worksphere_${TIMESTAMP}.sql.gz"
VERIFY_DB="worksphere_restore_verify"

mkdir -p "${BACKUP_DIR}"
echo "[backup] Dumping PostgreSQL database to ${BACKUP_FILE}..."
pg_dump "${DATABASE_URL}" | gzip > "${BACKUP_FILE}"
sha256sum "${BACKUP_FILE}" > "${BACKUP_FILE}.sha256"

echo "[verify] Checking archive integrity..."
sha256sum -c "${BACKUP_FILE}.sha256"

if [[ "${RUN_RESTORE_TEST:-false}" == "true" ]]; then
  echo "[restore-verify] Restoring into ephemeral DB ${VERIFY_DB}..."
  dropdb --if-exists "${VERIFY_DB}"
  createdb "${VERIFY_DB}"
  gunzip -c "${BACKUP_FILE}" | psql "${VERIFY_DB}" > /dev/null
  ROW_COUNT="$(psql -tAc "SELECT COUNT(*) FROM organizations;" "${VERIFY_DB}")"
  echo "[restore-verify] Verified organizations table count = ${ROW_COUNT}"
  dropdb "${VERIFY_DB}"
fi
echo "[done] Backup & checksum verification complete."
