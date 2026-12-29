#!/usr/bin/env bash
# ADR-138: copies everything on staging into production, once, before production's first release.
#
# Run in Cloud Shell from the repository's root, signed in as the projects' owner:
#   bash infra/production-copy/copy-staging-to-production.sh
#
# What it does, in order (each step says what it is doing; it stops at the first error):
#   1. Checks both projects and that production's database is empty.
#   2. Pauses staging: its API stops taking requests, so nothing new is recorded during the copy.
#   3. Exports staging's database to a private bucket in production, readable only by the two databases.
#   4. Imports it into production as bizora_app, between before.sql and after.sql (the grants from every
#      migration, everyone signed out, fingerprints and phone alerts cleared, groups off).
#   5. Copies the receipt and proof files to production's private bucket.
#   6. Deletes the export and the bucket it was in.
# Staging stays paused. Applying staging's Terraform afterwards (with moved_to set) opens it again as the test copy.
set -euo pipefail

STAGING=bizora-staging
PRODUCTION=bizora-productions
REGION=europe-west1
INSTANCE=bizora-pg
DATABASE=bizora
APP_USER=bizora_app
TRANSFER="gs://${PRODUCTION}-transfer"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
DUMP="${TRANSFER}/staging-${STAMP}.sql.gz"
HERE="$(cd "$(dirname "$0")" && pwd)"
MIGRATIONS="${HERE}/../../apps/api/drizzle"

step() { printf '\n== %s\n' "$*"; }

step "1. Checking the projects"
[[ -d "$MIGRATIONS" ]] || { echo "Run this from the repository (apps/api/drizzle was not found)."; exit 1; }
gcloud sql instances describe "$INSTANCE" --project="$STAGING" --format="value(name)" >/dev/null
gcloud sql instances describe "$INSTANCE" --project="$PRODUCTION" --format="value(name)" >/dev/null
gcloud sql databases describe "$DATABASE" --instance="$INSTANCE" --project="$PRODUCTION" --format="value(name)" >/dev/null
staging_sa="$(gcloud sql instances describe "$INSTANCE" --project="$STAGING" --format='value(serviceAccountEmailAddress)')"
production_sa="$(gcloud sql instances describe "$INSTANCE" --project="$PRODUCTION" --format='value(serviceAccountEmailAddress)')"
echo "Staging database:    ${STAGING}:${REGION}:${INSTANCE}"
echo "Production database: ${PRODUCTION}:${REGION}:${INSTANCE} (must be empty: the copy stops if it is not)"
echo
echo "Staging will be paused until you apply staging's Terraform afterwards. Tell your shops first, and make sure"
echo "phones with waiting sales or records have sent them."
read -r -p "Type COPY to go on: " answer
[[ "$answer" == "COPY" ]] || { echo "Stopped. Nothing was changed."; exit 1; }

step "2. Making the private transfer bucket"
if ! gcloud storage buckets describe "$TRANSFER" --project="$PRODUCTION" >/dev/null 2>&1; then
  gcloud storage buckets create "$TRANSFER" --project="$PRODUCTION" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
fi
gcloud storage buckets add-iam-policy-binding "$TRANSFER" --member="serviceAccount:${staging_sa}" --role=roles/storage.objectAdmin >/dev/null
gcloud storage buckets add-iam-policy-binding "$TRANSFER" --member="serviceAccount:${production_sa}" --role=roles/storage.objectViewer >/dev/null

step "3. Checking production's database is empty, and giving it the role book and group data needs"
gcloud storage cp "${HERE}/before.sql" "${TRANSFER}/before-${STAMP}.sql"
gcloud sql import sql "$INSTANCE" "${TRANSFER}/before-${STAMP}.sql" --database="$DATABASE" --user="$APP_USER" --project="$PRODUCTION" --quiet

step "4. Pausing staging (its API stops taking requests)"
gcloud run services update bizora-api --project="$STAGING" --region="$REGION" --ingress=internal --quiet

step "5. Exporting staging's database"
gcloud sql export sql "$INSTANCE" "$DUMP" --database="$DATABASE" --project="$STAGING" --quiet

step "6. Importing it into production"
gcloud sql import sql "$INSTANCE" "$DUMP" --database="$DATABASE" --user="$APP_USER" --project="$PRODUCTION" --quiet

step "7. Grants, signing everyone out, clearing fingerprints and phone alerts, groups off"
after="$(mktemp)"
{
  echo "-- The grants to bukzora_spaces from every migration (they may not be in the export)."
  grep -h '^GRANT .* TO bukzora_spaces;$' "$MIGRATIONS"/*.sql
  cat "${HERE}/after.sql"
} >"$after"
gcloud storage cp "$after" "${TRANSFER}/after-${STAMP}.sql"
rm -f "$after"
gcloud sql import sql "$INSTANCE" "${TRANSFER}/after-${STAMP}.sql" --database="$DATABASE" --user="$APP_USER" --project="$PRODUCTION" --quiet

step "8. Copying receipts and proof files"
gcloud storage rsync --recursive "gs://${STAGING}-evidence" "gs://${PRODUCTION}-evidence"

step "9. Deleting the export and the transfer bucket"
gcloud storage rm --recursive "$TRANSFER"

cat <<'DONE'

== Done. Staging's data is in production, and staging is paused.

Next (docs/runbooks/production-launch.md):
  - publish the release, so production starts with this data;
  - then apply staging's Terraform: it opens staging again as the test copy, with the "moved" notice.
DONE
