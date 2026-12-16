# Evidence for My Books and Cooperatives (ADR-109): original receipts, screenshots and PDFs that people upload.
# Kept unchanged, private, and read only through the API after its space check. No public URLs, no signed URLs.
resource "google_storage_bucket" "evidence" {
  project  = var.project_id
  name     = "${var.project_id}-evidence"
  location = var.region

  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # A file replaced or deleted by mistake can be recovered for 30 days.
  versioning {
    enabled = true
  }

  lifecycle_rule {
    condition {
      days_since_noncurrent_time = 30
      with_state                 = "ARCHIVED"
    }
    action {
      type = "Delete"
    }
  }

  depends_on = [google_project_service.required]
}

# Only the API reads and writes evidence. Granted on this bucket alone, not the project.
resource "google_storage_bucket_iam_member" "api_evidence" {
  bucket = google_storage_bucket.evidence.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.api.email}"
}
