variable "project_id" {
  type        = string
  description = "GCP project id."
}

variable "region" {
  type        = string
  description = "Region for every regional resource."
}

variable "db_tier" {
  type        = string
  description = "Cloud SQL machine tier."
}

variable "db_point_in_time_recovery" {
  type        = bool
  description = "Enable Cloud SQL point-in-time recovery."
}

variable "api_min_instances" {
  type        = number
  description = "Minimum bizora-api instances."
}

variable "web_min_instances" {
  type        = number
  description = "Minimum bizora-web instances."
}

variable "invite_token_expose" {
  type        = bool
  description = "Expose invite tokens in API responses."
}

variable "wif_mode" {
  type        = string
  description = "GitHub identity allowed to deploy. main_branch or production_environment."
}

variable "custom_domain" {
  type        = string
  description = "Public web hostname without a scheme. bizora-staging.baseportals.app for staging."
}

variable "email_provider" {
  type        = string
  description = "Email adapter. Staging uses resend."
}

variable "email_from" {
  type        = string
  description = "From address for outbound email."
}

variable "google_oauth_client_id" {
  type        = string
  description = "Google OAuth client id. Empty leaves Google sign-in off."
}

variable "ai_provider" {
  type        = string
  description = "AI capture of photos and voice notes: off or vertex (ADR-018)."
}

variable "vertex_thinking" {
  type        = string
  description = "How much the model thinks before answering (ADR-094, ADR-119): minimal, low, medium or high. Empty leaves the model's default."
  default     = ""
}

variable "api_max_instances" {
  type        = number
  description = "Maximum bizora-api instances (ADR-036)."
  default     = 4
}

variable "alert_emails" {
  type        = list(string)
  description = "Who is emailed when Bizora is down or failing (ADR-036)."
  default     = []
}

variable "admin_custom_domain" {
  type        = string
  description = "Admin portal hostname without a scheme (ADR-037). Empty keeps the run.app origin."
  default     = ""
}

variable "admin_bootstrap_emails" {
  type        = list(string)
  description = "Google accounts that become super admins the first time they sign in to the Admin portal (ADR-037)."
  default     = []
}

variable "billing_export_table" {
  type        = string
  description = "Google's billing export table (ADR-093), once billing export is turned on: see docs/runbooks/costs.md."
  default     = ""
}

variable "moved_to" {
  type        = string
  description = "ADR-138: the production address, once Bukzora has moved there. Empty until the move."
  default     = ""
}
