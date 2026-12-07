# ADR-093: what running Bizora costs.
#
# Google sends its daily bill to BigQuery once billing export is turned on in the console (Billing > Billing export >
# BigQuery export > Standard usage cost), into the dataset below. The API reads this project's rows each night, with
# its own service account: BigQuery Job User on the project to run the query, Data Viewer on the dataset to read it.
# See docs/runbooks/costs.md.

resource "google_bigquery_dataset" "billing" {
  project       = var.project_id
  dataset_id    = "bizora_billing"
  friendly_name = "Google Cloud billing export"
  description   = "Google's daily billing export for this billing account (ADR-093). Filled by Google, read by the Bizora API."
  location      = var.billing_export_location

  # The export keeps everything Google has billed; deleting the dataset would lose that history.
  delete_contents_on_destroy = false

  depends_on = [google_project_service.required]
}

resource "google_bigquery_dataset_iam_member" "api_billing_reader" {
  project    = var.project_id
  dataset_id = google_bigquery_dataset.billing.dataset_id
  role       = "roles/bigquery.dataViewer"
  member     = "serviceAccount:${google_service_account.api.email}"
}

resource "google_project_iam_member" "api_bigquery_jobs" {
  project = var.project_id
  role    = "roles/bigquery.jobUser"
  member  = "serviceAccount:${google_service_account.api.email}"
}

# Each night: today's storage per business, and Google's bill for the last few days, which Google keeps adding to.
resource "google_cloud_scheduler_job" "costs" {
  project     = var.project_id
  region      = var.region
  name        = "bizora-costs"
  description = "Daily: storage per business and Google's bill from billing export (ADR-093)."
  schedule    = "30 6 * * *"
  time_zone   = "Africa/Lagos"

  attempt_deadline = "300s"

  retry_config {
    retry_count          = 3
    min_backoff_duration = "120s"
    max_backoff_duration = "900s"
  }

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.api.uri}/api/internal/v1/costs/run"
    body        = base64encode("{}")

    headers = {
      "x-bizora-cron" = random_password.cron.result
      "Content-Type"  = "application/json"
    }
  }

  depends_on = [google_project_service.required]
}
