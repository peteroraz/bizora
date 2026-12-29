variable "project_id" {
  type        = string
  description = "GCP project id for this environment."
}

variable "region" {
  type        = string
  description = "Region for every regional resource. Bizora is pinned to europe-west1."
  default     = "europe-west1"

  validation {
    condition     = var.region == "europe-west1"
    error_message = "All Bizora resources must be created in europe-west1."
  }
}

variable "db_tier" {
  type        = string
  description = "Cloud SQL machine tier. Staging uses db-f1-micro. Production uses db-g1-small."
}

variable "db_point_in_time_recovery" {
  type        = bool
  description = "Enable Cloud SQL point-in-time recovery. Production only."
}

variable "api_min_instances" {
  type        = number
  description = "Minimum bizora-api instances. Staging is 0. Production is 1."

  validation {
    condition     = var.api_min_instances == 0 || var.api_min_instances == 1
    error_message = "api_min_instances must be 0 or 1."
  }
}

variable "api_max_instances" {
  type        = number
  description = "Maximum bizora-api instances. Sign-in limits are kept in Postgres (ADR-036), so more than one is safe."
  default     = 4

  validation {
    condition     = var.api_max_instances >= 1 && var.api_max_instances <= 10
    error_message = "api_max_instances must be between 1 and 10."
  }
}

variable "alert_emails" {
  type        = list(string)
  description = "Email addresses told when the service is down or failing (ADR-036). Empty creates the alerts without anyone to tell."
  default     = []
}

variable "web_min_instances" {
  type        = number
  description = "Minimum bizora-web instances. Staging is 0. Production is 1."

  validation {
    condition     = var.web_min_instances == 0 || var.web_min_instances == 1
    error_message = "web_min_instances must be 0 or 1."
  }
}

variable "invite_token_expose" {
  type        = bool
  description = "When true, the API includes invite tokens in responses. Staging only."
}

variable "email_provider" {
  type        = string
  description = "Email adapter. console logs messages. resend sends them and requires the email API key secret version plus email_from."
  default     = "console"

  validation {
    condition     = contains(["console", "resend"], var.email_provider)
    error_message = "email_provider must be console or resend."
  }
}

variable "email_from" {
  type        = string
  description = "From address for outbound email, for example Bizora <hello@example.com>. Required when email_provider is resend."
  default     = ""
}

variable "moved_to" {
  type        = string
  description = "ADR-138: the address Bukzora moved to, such as https://bukzora.baseportals.app. Set on the old environment only: shared links go there and the app shows that it is the test copy. Empty changes nothing."
  default     = ""

  validation {
    condition     = var.moved_to == "" || can(regex("^https://[a-z0-9][a-z0-9.-]+[a-z0-9]$", var.moved_to))
    error_message = "moved_to must be empty or https:// and a host, with nothing after it."
  }
}

variable "custom_domain" {
  type        = string
  description = "Public web hostname without a scheme. Empty keeps the run.app origin. Staging uses bizora-staging.baseportals.app. Production load balancing is not created here."
  default     = ""

  validation {
    condition     = var.custom_domain == "" || can(regex("^[a-z0-9][a-z0-9.-]+[a-z0-9]$", var.custom_domain))
    error_message = "custom_domain must be a lowercase hostname without a scheme or path."
  }
}

variable "google_oauth_client_id" {
  type        = string
  description = "Google OAuth client id. Empty disables Google sign-in and does not mount the client secret."
  default     = ""
}

variable "wif_mode" {
  type        = string
  description = "GitHub Actions identity allowed to impersonate the deployer. main_branch (staging) or production_environment (prod)."

  validation {
    condition     = contains(["main_branch", "production_environment"], var.wif_mode)
    error_message = "wif_mode must be main_branch or production_environment."
  }
}

variable "ai_provider" {
  type        = string
  description = "AI capture of photos and voice notes (ADR-018). off, or vertex for Gemini on Vertex AI in this project."
  default     = "off"

  validation {
    condition     = contains(["off", "vertex"], var.ai_provider)
    error_message = "ai_provider must be off or vertex."
  }
}

variable "vertex_location" {
  type        = string
  description = "Vertex AI location for Gemini. global has the widest model availability."
  default     = "global"
}

variable "vertex_model" {
  type        = string
  description = "Gemini model ID for every AI need (ADR-094). Check the Vertex AI model lifecycle page before its retirement date."
  default     = "gemini-3.1-flash-lite"
}

variable "vertex_thinking" {
  type        = string
  description = "How much the model thinks before answering (ADR-094): minimal, low, medium or high. Empty leaves the model's default."
  default     = ""

  validation {
    condition     = contains(["", "minimal", "low", "medium", "high"], var.vertex_thinking)
    error_message = "vertex_thinking must be empty, minimal, low, medium or high."
  }
}

variable "ai_daily_capture_limit" {
  type        = number
  description = "Photo and voice captures each shop may run per day (ADR-033)."
  default     = 100
}

variable "environment" {
  type        = string
  description = "staging or production. Shown on every Admin portal screen outside production (ADR-037)."
  default     = "staging"

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "admin_custom_domain" {
  type        = string
  description = "Admin portal hostname without a scheme (ADR-037). Empty keeps the run.app origin. Staging uses admin-staging.baseportals.app."
  default     = ""

  validation {
    condition     = var.admin_custom_domain == "" || can(regex("^[a-z0-9][a-z0-9.-]+[a-z0-9]$", var.admin_custom_domain))
    error_message = "admin_custom_domain must be a lowercase hostname without a scheme or path."
  }
}

variable "admin_bootstrap_emails" {
  type        = list(string)
  description = "Google accounts that become super admins the first time they sign in to the Admin portal (ADR-037)."
  default     = []
}

variable "billing_export_table" {
  type        = string
  description = "Google's standard billing export table, as project.dataset.gcp_billing_export_v1_XXXXXX (ADR-093). Empty until billing export is turned on in the console."
  default     = ""
}

variable "billing_export_location" {
  type        = string
  description = "Where the billing export dataset lives (ADR-093). Billing export needs a multi-region or a supported region; EU by default."
  default     = "EU"
}
