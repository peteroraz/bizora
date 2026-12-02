# The database password and DATABASE_URL (localhost form, URL-encoded password)
# are in this secret version and in Terraform state. The socket directory is a
# plain Cloud Run env var, not part of the URL. The state bucket is sensitive.
# See docs/deployment.md.

resource "google_secret_manager_secret" "database_url" {
  project             = var.project_id
  secret_id           = "bizora-database-url"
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

resource "google_secret_manager_secret_version" "database_url" {
  secret      = google_secret_manager_secret.database_url.id
  secret_data = local.database_url
}

# Container only. Do not add a version here. The operator adds the value with
# gcloud after the secret exists and before Cloud Run can start. See the runbook.
resource "google_secret_manager_secret" "jwt" {
  project             = var.project_id
  secret_id           = "bizora-jwt-secret"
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

# Container only. Add a version with gcloud before setting google_oauth_client_id.
# An empty client id leaves Google unwired, so Cloud Run does not require a
# secret version until sign-in is turned on.
resource "google_secret_manager_secret" "google_oauth_client_secret" {
  project             = var.project_id
  secret_id           = "bizora-google-oauth-client-secret"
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

resource "google_secret_manager_secret" "email_api_key" {
  project             = var.project_id
  secret_id           = "bizora-email-api-key"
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

# Shared by the web, admin and API services (ADR-082). The web and admin apps send it with every call they pass on
# to the API, so the API knows to read the visitor's address one step further back. Generated here, so the value is
# in this secret version and in Terraform state, like the database password. Nothing else needs it.
resource "random_password" "web_proxy" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret" "web_proxy" {
  project             = var.project_id
  secret_id           = "bizora-web-proxy-secret"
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

resource "google_secret_manager_secret_version" "web_proxy" {
  secret      = google_secret_manager_secret.web_proxy.id
  secret_data = random_password.web_proxy.result
}

# Phone alerts (ADR-083): the VAPID private key. Any 32 random bytes are a P-256 private key (the API works out the
# public key and turns alerts off in the 1-in-4-billion case that they are not). In this secret version and in
# Terraform state, like the database password. Replacing it stops alerts to every phone until each person opens
# the app again, which turns them back on.
resource "random_bytes" "vapid" {
  length = 32
}

resource "google_secret_manager_secret" "vapid" {
  project             = var.project_id
  secret_id           = "bizora-vapid-private-key"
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

resource "google_secret_manager_secret_version" "vapid" {
  secret      = google_secret_manager_secret.vapid.id
  secret_data = random_bytes.vapid.base64
}
