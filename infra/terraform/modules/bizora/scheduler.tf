# ADR-089: the daily plan reminders. Cloud Run gives the API no CPU between requests, so Cloud Scheduler calls it
# once a day. The call carries a shared secret in x-bizora-cron; the API answers "not found" without it. The secret
# is in Secret Manager for the API, and in this job's settings (visible to people who can read Cloud Scheduler in
# this project) and in Terraform state, like the other generated secrets.

resource "random_password" "cron" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret" "cron" {
  project             = var.project_id
  secret_id           = "bizora-cron-secret"
  deletion_protection = true

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.required]
}

resource "google_secret_manager_secret_version" "cron" {
  secret      = google_secret_manager_secret.cron.id
  secret_data = random_password.cron.result
}

resource "google_secret_manager_secret_iam_member" "api_cron" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.cron.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.api.email}"
}

resource "google_cloud_scheduler_job" "plan_reminders" {
  project     = var.project_id
  region      = var.region
  name        = "bizora-plan-reminders"
  description = "Daily reminders to owners before their Bizora plan ends, and the day after (ADR-089)."
  schedule    = "0 8 * * *"
  time_zone   = "Africa/Lagos"

  # ADR-138: once Bukzora has moved, the old copy no longer reminds real owners about their plans.
  paused = var.moved_to != ""

  attempt_deadline = "180s"

  retry_config {
    retry_count          = 3
    min_backoff_duration = "60s"
    max_backoff_duration = "600s"
  }

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.api.uri}/api/internal/v1/plan-reminders/run"
    body        = base64encode("{}")

    headers = {
      "x-bizora-cron" = random_password.cron.result
      "Content-Type"  = "application/json"
    }
  }

  depends_on = [google_project_service.required]
}

# ADR-134: groups' rounds, made just after midnight each day, so a round exists on its due date even when nobody opens
# the group. Opening a group also makes any that are missing, so a late or missed run changes nothing.
resource "google_cloud_scheduler_job" "group_rounds" {
  project     = var.project_id
  region      = var.region
  name        = "bizora-group-rounds"
  description = "Daily: makes each group's rounds that fell due, with what members owe (ADR-134)."
  schedule    = "15 0 * * *"
  time_zone   = "Africa/Lagos"

  attempt_deadline = "300s"

  retry_config {
    retry_count          = 3
    min_backoff_duration = "60s"
    max_backoff_duration = "600s"
  }

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.api.uri}/api/internal/v1/group-rounds/run"
    body        = base64encode("{}")

    headers = {
      "x-bizora-cron" = random_password.cron.result
      "Content-Type"  = "application/json"
    }
  }

  depends_on = [google_project_service.required]
}
