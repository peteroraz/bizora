output "wif_provider" {
  description = "GitHub variable GCP_WIF_PROVIDER."
  value       = module.bizora.wif_provider
}

output "deployer_service_account" {
  description = "GitHub variable GCP_DEPLOYER_SA."
  value       = module.bizora.deployer_service_account
}

output "artifact_registry_url" {
  description = "Artifact Registry Docker host and repository."
  value       = module.bizora.artifact_registry_url
}

output "api_url" {
  description = "bizora-api Cloud Run URL."
  value       = module.bizora.api_url
}

output "web_url" {
  description = "bizora-web Cloud Run URL."
  value       = module.bizora.web_url
}

output "api_origin" {
  description = "API origin configured on bizora-web."
  value       = module.bizora.api_origin
}

output "web_origin" {
  description = "Web origin configured on bizora-api."
  value       = module.bizora.web_origin
}

output "web_run_origin" {
  description = "run.app origin that keeps serving during the custom-domain cutover."
  value       = module.bizora.web_run_origin
}

output "custom_domain_dns_records" {
  description = "Cloudflare DNS records for the production web hostname. Set each to DNS only."
  value       = module.bizora.custom_domain_dns_records
}

output "cloud_sql_connection_name" {
  description = "Cloud SQL connection name."
  value       = module.bizora.cloud_sql_connection_name
}

output "admin_origin" {
  description = "Admin portal origin; its Google return address is <origin>/api/admin/v1/auth/google/callback."
  value       = module.bizora.admin_origin
}

output "admin_custom_domain_dns_records" {
  description = "DNS records for the Admin portal's hostname."
  value       = module.bizora.admin_custom_domain_dns_records
}

output "billing_export_dataset" {
  description = "Choose this project and dataset when turning on billing export to BigQuery (ADR-093, docs/runbooks/costs.md)."
  value       = module.bizora.billing_export_dataset
}

output "evidence_bucket" {
  description = "Private bucket for original receipts and other evidence (ADR-109)."
  value       = module.bizora.evidence_bucket
}
