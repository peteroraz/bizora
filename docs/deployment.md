# Deployment

Bukzora runs on Cloud Run and Cloud SQL in `europe-west1`. Production is at **https://bukzora.baseportals.app** (Admin: **https://admin-bukzora.baseportals.app**); the launch, with staging's data copied in, is in [runbooks/production-launch.md](runbooks/production-launch.md) (ADR-138).

| | Staging | Production |
| --- | --- | --- |
| GCP project | `bizora-staging` | `bizora-productions` |
| Terraform state bucket | `bizora-staging-tfstate` | `bizora-productions-tfstate` |
| State prefix | `terraform/state` | `terraform/state` |
| Deploy trigger | push to `main` | GitHub release published |
| GitHub environment | `staging` | `production` |
| Cloud SQL tier | `db-f1-micro` | `db-g1-small` |
| Point-in-time recovery | off | on |
| API min instances | 1 | 1 |
| Web min instances | 0 | 1 |
| `INVITE_TOKEN_EXPOSE` | `false` (from #44; was `true`) | `false` |

Terraform lives in `infra/terraform/modules/bizora`. Each environment is a root module under `infra/terraform/envs`. GitHub Actions is `.github/workflows/deploy.yml`. Images are tagged with the full git SHA. Nothing is tagged `latest`.

The network choice for Cloud SQL is recorded in [ADR-005](adr/ADR-005-cloud-sql-connector.md).

## Terraform state is sensitive

Terraform generates the `bizora_app` database password and writes this URL into Secret Manager secret `bizora-database-url`:

```text
postgres://bizora_app:PASS@localhost/bizora
```

`PASS` is URL-encoded. The password character set is letters, digits, `-`, and `_`.

`bizora-api` and the `bizora-migrate` job also get a plain environment variable:

```text
DATABASE_SOCKET_DIR=/cloudsql/PROJECT:REGION:INSTANCE
```

The app passes that directory to postgres.js as the connection host. postgres.js then opens `/cloudsql/PROJECT:REGION:INSTANCE/.s.PGSQL.5432`. The socket directory is not part of `DATABASE_URL`. An empty host is an invalid URL, and postgres.js does not treat a query parameter as the socket path.

That URL, and the password itself, are stored in the Terraform state object in the environment's state bucket. Treat the bucket like a production secret:

- Uniform bucket-level access and public access prevention.
- Object versioning, so a bad state write can be recovered.
- Access limited to the people who apply Terraform. The GitHub deployer service account does not need access to the bucket.
- Do not commit state, plan files, or `*.auto.tfvars`.

`bizora-jwt-secret` is created as an empty secret. Terraform does not write a version. You add the value yourself.

## Prerequisites

Do this once per project, before `terraform init`. Use an identity that can administer the project. Do not use the deployer service account for the first apply; Terraform creates that account.

1. The GCP project exists and billing is enabled.
2. `gcloud` is authenticated and Terraform 1.17.2 or newer is installed.
3. Create the state bucket. This is not created by Terraform.

Staging:

```bash
gcloud storage buckets create gs://bizora-staging-tfstate \
  --project=bizora-staging \
  --location=europe-west1 \
  --uniform-bucket-level-access \
  --public-access-prevention

gcloud storage buckets update gs://bizora-staging-tfstate --versioning
```

Production:

```bash
gcloud storage buckets create gs://bizora-productions-tfstate \
  --project=bizora-productions \
  --location=europe-west1 \
  --uniform-bucket-level-access \
  --public-access-prevention

gcloud storage buckets update gs://bizora-productions-tfstate --versioning
```

If the organization policy blocks `allUsers`, allow `allUsers` to hold `roles/run.invoker` on these two projects before the Cloud Run IAM bindings will apply. Both services are public for now.

## AI capture (Vertex AI)

Photo, scan and voice capture (ADR-018) uses Gemini on Vertex AI in the same Google Cloud project. Terraform turns it on when `ai_provider = "vertex"` (staging's and production's `terraform.tfvars` have this).

Applying does three things:

1. Enables the Vertex AI API (`aiplatform.googleapis.com`).
2. Gives the API's service account (`bizora-api-run`) the **Vertex AI User** role.
3. Sets `AI_PROVIDER`, `VERTEX_PROJECT`, `VERTEX_LOCATION` (`global`), `VERTEX_MODEL` (`gemini-3.1-flash-lite`, ADR-094) and `AI_DAILY_CAPTURE_LIMIT` (50) on the API.

```bash
cd infra/terraform/envs/staging
terraform init
terraform plan   # expect: 1 API enabled, 1 IAM binding, bizora-api updated with 5 env vars
terraform apply
```

There is no key or secret to add; the API signs in as its service account. Check:

- Signed in as an owner, Stock → Record a delivery shows **Snap the invoice or say what arrived**. If it does not, `AI_PROVIDER` is still `off`.
- A blurry or empty photo should give "No rows could be read". A clear one fills the table.

Costs: each photo or voice note is one Gemini request, billed to the project by Vertex AI. The daily limit per organization caps them. Change `ai_daily_capture_limit` or `vertex_model` in Terraform when needed, and check the model's retirement date on the Vertex AI model lifecycle page before it arrives.

## Offline voice models (ADR-040, ADR-041)

- **Build.** The web image fetches two Whisper English models from Hugging Face during `docker build`: Standard (base.en, about 77 MB) and Best accuracy (small.en, about 249 MB). It serves them from `/voice/` with the speech runtime. No speech service, key or recurring cost is involved.
- **Network.** The build needs outbound access to `huggingface.co`. If the fetch fails, the image still builds; offline voice then says it is not available yet.
- **Integrity.** Files are checked against `apps/web/src/lib/voice/models.lock.json`. A changed file fails the build. The lock is pinned to one model commit.
- **Image size.** Expect the web image to be about 370 MB larger (both models and the runtimes).

## First apply

Run the same sequence in `infra/terraform/envs/staging`, then in `infra/terraform/envs/prod`. Read the plan before you apply. Do not apply production until staging is healthy.

```bash
cd infra/terraform/envs/staging
terraform init
terraform plan
terraform apply
```

The first apply creates the JWT secret with no versions, then Cloud Run tries to mount `JWT_SECRET`. That step fails until a version exists. Everything created before that failure stays in state. Add the secret, then apply again.

Generate 48 random bytes (64 characters of base64, more than the 32-character minimum). Do not commit the value, do not print it, and do not pass it as a shell argument that lands in a repo file.

Staging with OpenSSL:

```bash
openssl rand -base64 48 | gcloud secrets versions add bizora-jwt-secret \
  --project=bizora-staging \
  --data-file=-
```

Production with OpenSSL:

```bash
openssl rand -base64 48 | gcloud secrets versions add bizora-jwt-secret \
  --project=bizora-productions \
  --data-file=-
```

Windows PowerShell, without OpenSSL and without a pipe. This writes base64 to a temp file as UTF-8 with no BOM and no trailing newline, adds that file as the secret version, then deletes the file even if `gcloud` fails.

Staging:

```powershell
$bytes = New-Object byte[] 48
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$secret = [Convert]::ToBase64String($bytes)
$path = Join-Path $env:TEMP ("bizora-jwt-" + [guid]::NewGuid().ToString("n") + ".txt")
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($path, $secret, $utf8)
try {
  gcloud secrets versions add bizora-jwt-secret --project=bizora-staging --data-file=$path
} finally {
  Remove-Item -LiteralPath $path -Force
}
```

Production:

```powershell
$bytes = New-Object byte[] 48
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$secret = [Convert]::ToBase64String($bytes)
$path = Join-Path $env:TEMP ("bizora-jwt-" + [guid]::NewGuid().ToString("n") + ".txt")
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($path, $secret, $utf8)
try {
  gcloud secrets versions add bizora-jwt-secret --project=bizora-productions --data-file=$path
} finally {
  Remove-Item -LiteralPath $path -Force
}
```

Then:

```bash
terraform apply
```

The second apply creates `bizora-api`, `bizora-web`, and the `bizora-migrate` job on the public placeholder image `us-docker.pkg.dev/cloudrun/container/hello`. That image answers `/health`, so the API startup probe can go ready before CI ships the real image. Do not execute `bizora-migrate` until CI has replaced the image. The job command is `node dist/db/migrate.js`. Never point it at `dist/db/seed.js`.

Cloud Run, Cloud SQL, and the migrate job have deletion protection. Turning that off is a deliberate edit, not part of a normal deploy.

Record the outputs:

```bash
terraform output
```

You need `wif_provider`, `deployer_service_account`, `api_url`, `web_url`, `web_origin`, `web_run_origin`, and `cloud_sql_connection_name`. Staging also prints `custom_domain_dns_records`. `api_origin` stays the deterministic API run.app URL. `web_origin` is the public browser origin: `https://bizora-staging.baseportals.app` on staging, and the run.app host when `custom_domain` is empty. `web_run_origin` is always the run.app host and keeps serving during the cutover. Cloud Run `status.url` is a different hash host. Deploy checks the run.app origins before it ships an image and builds the web image with the API origin.

## GitHub

Repository: `peteroraz/bizora`.

Create two GitHub environments. Variables belong on the environment, under **Variables**, not **Secrets**. There are no JSON keys.

### `staging`

Open **Settings → Environments → staging** (create the environment if it is missing).

- **Deployment branches and tags:** Selected branches and tags. Add a branch rule for `main` only. Do not add tag rules. A pull request or any other branch must not be able to deploy staging.
- No required reviewers.

Variables:

| Name | Value |
| --- | --- |
| `GCP_PROJECT_ID` | `bizora-staging` |
| `GCP_REGION` | `europe-west1` |
| `GCP_WIF_PROVIDER` | staging output `wif_provider` |
| `GCP_DEPLOYER_SA` | staging output `deployer_service_account` |
| `WEB_CUSTOM_DOMAIN` | `bizora-staging.baseportals.app`, added only after the name resolves and the managed certificate is active. Until then the smoke test uses the run.app origin. |

### `production`

Open **Settings → Environments → production** and configure it **before** you publish the first release. GitHub will otherwise create the environment on the first workflow run without protection, and a workflow that selects `environment: production` would satisfy the production Workload Identity condition.

- **Required reviewers:** add them. A release must wait for approval.
- **Deployment branches and tags:** Selected branches and tags. Add a tag rule `v*` (for example `v0.1.0`). Do not leave this on "all branches". The production job runs when a GitHub release is published, and the environment rule is what limits that job to version tags.

Variables are the production outputs, with `GCP_PROJECT_ID=bizora-productions`.

Workload Identity:

- Staging accepts only `peteroraz/bizora` on `refs/heads/main`.
- Production accepts only `peteroraz/bizora` when the GitHub environment claim is `production`.

The production environment's required reviewers are what stop an ordinary pull request workflow from minting a production token. Keep them on.

## First deploy

Merge to `main`. `.github/workflows/deploy.yml` deploys staging:

1. Authenticate with Workload Identity Federation. No JSON key.
2. Build `apps/api/Dockerfile` and `apps/web/Dockerfile` for `linux/amd64`.
3. Tag both images with the git SHA and push them to Artifact Registry repository `bizora`.
4. Point `bizora-migrate` at the new API image and execute it with `--wait`. The deploy stops here if migrations fail. The previous API revision keeps serving.
5. Update `bizora-api`, then `bizora-web`.
6. `GET` the web service URL `/health`. The web app rewrites that path to the API. The job fails unless the status is 200.

The web image bakes `API_ORIGIN` at build time because Next.js rewrites are compiled into the standalone server. CI passes the same origin Terraform sets on the service. A local Docker build without the build arg still targets `http://localhost:3001`.

Production runs when a GitHub release is published. Approve the `production` environment when GitHub asks. The production job uses the production variables.

Artifact Registry keeps the 15 most recent versions of each image and deletes the rest.

## Rollback

List revisions:

```bash
gcloud run revisions list \
  --service=bizora-api \
  --project=bizora-staging \
  --region=europe-west1
```

Send all traffic to a previous revision:

```bash
gcloud run services update-traffic bizora-api \
  --project=bizora-staging \
  --region=europe-west1 \
  --to-revisions=REVISION_NAME=100
```

Repeat for `bizora-web` if the web image is the problem.

A later `terraform apply` does not change the container image. Terraform ignores the image, `client`, and `client_version` so CI remains the owner of what is running. To make a rollback durable, deploy the known-good SHA again:

```bash
gcloud run services update bizora-api \
  --project=bizora-staging \
  --region=europe-west1 \
  --image=europe-west1-docker.pkg.dev/bizora-staging/bizora/api:GIT_SHA
```

Do the same for `bizora-web`. Do not roll the database backward. Migrations are forward-only; write them so the previous revision still runs.

## Logs

API and web:

```bash
gcloud run services logs read bizora-api \
  --project=bizora-staging \
  --region=europe-west1

gcloud run services logs read bizora-web \
  --project=bizora-staging \
  --region=europe-west1
```

Migration executions:

```bash
gcloud run jobs executions list \
  --job=bizora-migrate \
  --project=bizora-staging \
  --region=europe-west1
```

Cloud Logging:

```bash
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.service_name="bizora-api"' \
  --project=bizora-staging \
  --limit=50
```

Swap the project id for production.

## TRUST_PROXY / X-Forwarded-For

`TRUST_PROXY` is set to `true` on `bizora-api`. The NestJS adapter calls `trust proxy` with **1 hop**, which is correct for a service reached directly by Cloud Run's front end.

Calls passed on by the web and admin apps carry `WEB_PROXY_SECRET` (Secret Manager `bizora-web-proxy-secret`, made by Terraform). For those, the API reads one entry further back, which is the visitor's own address (ADR-082). `GET /api/v1/meta/address` shows what the API sees.

If you add a Google external Application Load Balancer in front of Cloud Run, there are two forwarding hops. Raise `trust proxy` to **2** (or the hop count of your path) so rate limits and audit `ip` use the real client address instead of the load balancer.

## Rate limiting

Auth and invitation-accept routes use `@nestjs/throttler` with its counts kept in Postgres (`throttle_hits`, ADR-036). Every API instance sees the same counts, so `bizora-api` can scale; Terraform sets `max_instance_count` from `api_max_instances` (4 by default).

## Monitoring, alerts and restores

- **Errors.** The API and web server log errors in Error Reporting's format, with the business affected. People's browsers report script errors to `/api/v1/telemetry/client-errors`.
- **Content security policy.** Every page sends a nonce-based policy. Blocked content is reported to `/api/v1/telemetry/csp` and logged as a warning.
- **Alerts.** `monitoring.tf` creates an uptime check on `/health`, plus alerts for downtime, server errors, logged errors and database disk. Set `alert_emails` in the environment's `private.auto.tfvars` (see "Private settings") and apply, so someone is told. What to do for each alert: `docs/runbooks/incidents.md`.
- **Restores.** `docs/runbooks/restore.md` covers backups, a real restore, and the drill script `docs/runbooks/restore-drill.sh`.

## Custom domain

Staging serves the web app at `https://bizora-staging.baseportals.app` and production at `https://bukzora.baseportals.app` (ADR-138), each through a Cloud Run domain mapping. No load balancer is used.

`.app` is on the HSTS preload list, so browsers will only use HTTPS. Google's managed certificate can take from 15 minutes to 24 hours after the DNS record exists. The run.app URL keeps answering during that wait. Set the GitHub variable `WEB_CUSTOM_DOMAIN` only after `https://bizora-staging.baseportals.app/health` returns 200. The deploy smoke test uses that hostname when the variable is set, and the run.app origin otherwise.

Staging tfvars set `custom_domain = "bizora-staging.baseportals.app"`. Terraform creates `google_cloud_run_domain_mapping` for `bizora-web` and prints `custom_domain_dns_records`. An empty `custom_domain` creates no mapping.

DNS is on Cloudflare:

1. Apply Terraform after the Cloud Run service exists. Domain mapping also requires the domain to be verified for the Google Cloud project.
2. Read `terraform output custom_domain_dns_records`.
3. Create each record in Cloudflare. The web name is a CNAME. Set the proxy status to **DNS only** (grey cloud). A proxied (orange cloud) record hides the Google target and the managed certificate will not issue.
4. Wait until the certificate is active, then set `WEB_CUSTOM_DOMAIN=bizora-staging.baseportals.app` on the staging GitHub environment.

`WEB_ORIGIN` and `PUBLIC_WEB_ORIGIN` are `https://bizora-staging.baseportals.app` when the custom domain is set. Cookies, CORS, OAuth redirect URIs, and email links use that origin. The API stays on its run.app URL.

## Email and Google sign-in

An empty Google client id does not mount the client secret. `email_provider = "console"` does not mount the email key. Staging tfvars turn Resend on and set the Google client id:

```hcl
email_provider = "resend"
email_from     = "Bukzora <no-reply@mail.baseportals.app>"
```

`google_oauth_client_id` is set in `infra/terraform/envs/staging/terraform.tfvars`. Add a version of `bizora-email-api-key` before the apply that sets `email_provider = "resend"`. Add a version of `bizora-google-oauth-client-secret` before applying that client id. Cloud Run mounts `latest` and a missing version stops the new revision. Production uses Resend with the same from-address and staging's key, and staging's Google client with production's addresses added (ADR-138).

Do not put client secrets in tfvars or git.

### Google OAuth client

1. Open [Google Cloud Console → APIs & Services → OAuth consent screen](https://console.cloud.google.com/apis/credentials/consent). Create an external app. Add the scopes `openid`, `email`, and `profile` (`.../auth/userinfo.email` and `.../auth/userinfo.profile`).
2. Create an OAuth client ID of type Web application.
3. Authorized redirect URIs:
   - `http://localhost:3000/api/v1/auth/oauth/google/callback`
   - `https://bizora-staging.baseportals.app/api/v1/auth/oauth/google/callback`
4. Staging already sets `google_oauth_client_id` in `infra/terraform/envs/staging/terraform.tfvars`. Store the client secret as a secret version (PowerShell below) before applying that id. Production leaves the variable empty until its own OAuth client exists.

### Resend

The web hostname is a CNAME, so it cannot also carry the mail records. Sending uses the separate subdomain `mail.baseportals.app`.

1. In Resend, add the domain `mail.baseportals.app`.
2. In Cloudflare, create the records Resend shows. They are typically:
   - SPF: a TXT record on `mail.baseportals.app`
   - DKIM: one or more CNAME records under `mail.baseportals.app`
   - DMARC: a TXT record on `_dmarc.mail.baseportals.app`
3. Set every one of those records to **DNS only** (grey cloud). Do not proxy them.
4. Wait until Resend marks the domain verified.
5. Create an API key restricted to sending, and add it as a version of `bizora-email-api-key` before applying the Resend env values.
6. `EMAIL_FROM` is `Bukzora <no-reply@mail.baseportals.app>`.

### Secret versions on Windows PowerShell

Run these after Terraform has created the secret containers. Replace the project id for production. The values are read from prompts so they are not stored in shell history as command arguments.

```powershell
$project = "bizora-staging"
$google = Read-Host "Google client secret" -AsSecureString
$email = Read-Host "Resend API key" -AsSecureString

function Add-SecretVersion($name, $secure) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  $file = New-TemporaryFile
  try {
    [IO.File]::WriteAllText($file, $plain)
    gcloud secrets versions add $name --project=$project --data-file=$file
  } finally {
    Remove-Item $file -Force
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

Add-SecretVersion "bizora-google-oauth-client-secret" $google
Add-SecretVersion "bizora-email-api-key" $email
```

Apply after the Resend key version and the Google client-secret version exist. Cloud Run then mounts `latest`. Setting `google_oauth_client_id` mounts that secret.

## Known limitations

- Staging's public web origin is `https://bizora-staging.baseportals.app`; production's is `https://bukzora.baseportals.app` (ADR-138). Both use Cloud Run domain mappings; the run.app hosts keep serving. After the move, staging sends shared links to production and shows that it is the test copy (`moved_to`).
- Staging sends mail with Resend from `no-reply@mail.baseportals.app`. From #44 (ADR-042):
  - production refuses the console provider, so production needs the Resend key before it starts;
  - invitation links are no longer returned by the API on staging (`INVITE_TOKEN_EXPOSE=false`, set by the deploy and in `terraform.tfvars`).
- PostgreSQL row-level security is not enabled. ADR-043 gates it before general availability, with a blocking isolation matrix instead (issue #43).
- Built:
  - sales (ADR-015, ADR-016);
  - debtor payments (ADR-019);
  - money in and out, cash and expenses (ADR-028 onwards);
  - AI capture from photos and voice (ADR-018, switched on per environment and per business, ADR-045);
  - offline voice (ADR-040, ADR-041, ADR-044).

  - Bukzora Online: storefront, enquiries and QR poster (ADR-078 to ADR-081);
  - phone alerts (ADR-083);
  - Help, the support inbox and support tools (ADR-085, ADR-086);
  - plans and payments recorded by hand (ADR-084, ADR-087).

  Not built: "Ask Zora" (an AI assistant), and payment gateways.
- Pilot operations (ADR-045):
  - switches per business, records export and pilot measures, all in the Admin portal and Settings;
  - a sample business script (`pnpm --filter @bizora/api sample`);
  - the pilot runbook is `docs/PILOT_DEPLOYMENT_RUNBOOK.md`.
- Plans (ADR-084, ADR-087):
  - Every new business starts on `free`: 2 shops, 1 staff, 1 shop phone and 5 photo reads a day. `DEFAULT_PLAN_CODE` changes the plan given to new businesses only.
  - Support raises numbers for one business in the Admin portal (Limits).
  - Paid plans are switched on in the Admin portal (business page, Plan and payments) after a payment is recorded. There is no payment gateway.
  - A plan ends on its date with no job running: the plan in force is worked out from dates on each request.
  - Reminders before a plan ends (ADR-089): Cloud Scheduler job `bizora-plan-reminders` calls the API at 08:00 Africa/Lagos every day with the `bizora-cron-secret`. To run it now: Cloud Scheduler › bizora-plan-reminders › Force run. Running it twice is safe.
- Plan limits are checked before the insert. Two requests at the same moment could both pass the last free place.
- Shop staff auto-lock after 5 minutes without input in the browser, with a warning 30 seconds before. It cannot be changed per business yet. The server limit is the 12-hour staff refresh lifetime (`STAFF_SESSION_TTL`), counted from the last use.
- Sign-in passes are renewed automatically (ADR-026). `POST /auth/refresh` has no address rate limit, because renewals made by the web server share one address. A refresh token swapped less than 30 seconds earlier is accepted once more from the same live sign-in. Old session rows are not cleaned up yet.
- Customer CSV import takes at most 2,000 rows and 1.5 MB per file.
- A cashier's customer search (counter lookup) needs at least 3 letters or 7 digits and returns at most 10 results, but it has no rate limit of its own yet.
- Roles are fixed (see `docs/security/roles.md`). There are no per-person permission toggles or custom roles yet.
- Offline: sales, adding a customer, stock in and stock counts work offline, and products and stock can be looked up from the copy on the phone (ADR-012, ADR-014, ADR-015). Home, the sale screen, Stock, new customer and the shop PIN screen open with no network once they have been opened online on that phone. Other screens show a "no network" page.
- Desk flow (ADR-016): taking payment and giving out goods need the network; only recording the sale works offline. Notifications are in the app (checked every minute) and, for people who turn them on, sent to their phones as alerts (ADR-083, VAPID key in Secret Manager `bizora-vapid-private-key`, made by Terraform). WhatsApp alerts are not built. What a customer owes counts credit sales only, until debtor payments arrive in Sprint 6.
- AI capture (ADR-018) reads photos, PDFs and voice notes into rows a person checks. It can misread handwriting, so the review table and the import checks stay in charge. It needs the network. Photos and recordings are not stored, so they cannot be looked at again later. The daily limit is per organization, not per plan yet.
- Debtors (ADR-019): what a customer owes is the balance of their credit sales; a payment cannot exceed it (no customer credit or advance payments yet). Payments older than 7 days are refused. Reminders are WhatsApp links a person taps, not automatic messages. Money a customer sends above what they owe is kept as their advance only through bank statement matching (ADR-020).
- Business links (ADR-024): links use Bukzora's own domain with the business's name in the path; sub-addresses or custom domains are not set up. Link names are unique worldwide and some are reserved for Bukzora. WhatsApp keeps its own copy of a link preview, so a new logo can take time to show on links already shared.
- Screens (ADR-022): sign-up still needs an email (phone-number sign-up is not built). The homepage "Chat with us on WhatsApp" button shows only when `NEXT_PUBLIC_SUPPORT_WHATSAPP` (international digits) is set at build time; the homepage shows the Free plan's numbers (from `public.plans.free` in `apps/web/messages/en.json`, not from the database) and no prices. Quick-sale tiles come from what this phone sold recently, then the product list; they are not shop-wide best sellers. Removed customers who have sales are archived (hidden from lists, kept on old sales); customers who owe cannot be removed. Photo and voice reads a day come from the plan (`ai_daily_reads`; 5 on Free), never more than `AI_DAILY_CAPTURE_LIMIT`.
- Branding (ADR-021): one logo, colour and set of messages per company, used by all its shops. Logos are PNG or JPG, at most 512 KB, kept in the database; the app shrinks them to 600 pixels before upload. The customer's receipt and statement web pages do not show the logo or messages yet, only the PDFs do. Letters outside the DejaVu Sans font (such as emoji) print as empty boxes.
- Bank statements (ADR-020): only money in is matched; money out lines are skipped until Sprint 7. All bank accounts post to one Bank ledger account (1100); the account name typed on upload is a label only. Cash paid into the bank is taken from the main branch's drawer. Suggestions look for transfers recorded within 3 days of the bank date and the same amount. At most 5,000 lines per upload.
- Invoices and receipts (ADR-017) are PDFs that staff send through the phone's share menu (WhatsApp); they are not sent automatically yet. That needs the WhatsApp Business Platform: a verified Meta business account, a dedicated number, an approved message template, and a charge per message. Documents show the shop name, address and phone, and the company logo, colour and messages (ADR-021).
- Product and sales CSV imports take at most 2,000 rows and 1.5 MB per file, and need the network. Discounts have no amount limits yet: only managers and owners (`sales.discount`) can give them.
- Idempotency keys are kept until pruned (`IdempotencyService.prune`, 30 days). No scheduled job runs it yet.
- The ledger (ADR-013) has no screens yet. Its only endpoints are the read-only chart of accounts and trial balance.

## What CI checks

`.github/workflows/ci.yml` runs `terraform fmt -check` and `terraform validate` for staging and production with `terraform init -backend=false`. It does not plan or apply. Pull requests also run `docker build` for the API and web Dockerfiles and do not push those images.


## Private settings (email addresses)

This repository is public, so people's email addresses never go in `terraform.tfvars`. Each environment folder can have a `private.auto.tfvars` file in Cloud Shell:
- `.gitignore` already leaves out every `*.auto.tfvars` file, so it is never committed.
- Terraform reads it after `terraform.tfvars`, so its values win.
- `git pull` never touches it.

```hcl
# infra/terraform/envs/staging/private.auto.tfvars (not in git)
alert_emails           = ["owner@example.com"]
admin_bootstrap_emails = ["owner@example.com"]
```

Keep a copy somewhere safe. If Cloud Shell is reset or the repository is cloned again, put the file back before the next `terraform apply`. Otherwise that apply removes the alert emails and the Admin portal's first super admins. `terraform plan` shows this: check it before applying.

## Admin portal (ADR-037)

`bizora-admin` is Bukzora's back office for its own staff. Terraform creates the service; the deploy skips it until it exists.

1. Put your Google account in `admin_bootstrap_emails` in `envs/staging/private.auto.tfvars` (see "Private settings" below), not in `terraform.tfvars`. Keep `admin_custom_domain = "admin-staging.baseportals.app"` in `terraform.tfvars`.
2. Run `terraform apply` for staging.
3. Run `terraform output admin_custom_domain_dns_records`. Create each record in Cloudflare as DNS only (grey cloud). The certificate follows within about 15 minutes to an hour.
4. In Google Cloud Console, under APIs & Services, then Credentials, open the OAuth client that Bukzora already uses. Add this authorised redirect URI: `https://admin-staging.baseportals.app/api/admin/v1/auth/google/callback`.
5. Merge or re-run the deploy, then open `https://admin-staging.baseportals.app` and sign in with Google. Your account becomes the first super admin. Add the rest of the team under Staff.

## Evidence bucket (ADR-109, December 2026)

A private bucket for original receipts and other evidence in My Books and Cooperatives. Apply it once per environment, from Cloud Shell:

```bash
cd ~/bizora && git pull
cd infra/terraform/envs/staging
terraform init
terraform plan
```

**Check the plan before applying:**
- It should say **3 to add, 1 to change, 0 to destroy**, plus a new output.
- The additions are the Cloud Storage API, `bizora-staging-evidence`, and the bucket permission for `bizora-api-run`. The new output is `evidence_bucket`.
- The change is `bizora-api`, gaining the `EVIDENCE_BUCKET` setting.

If the plan shows anything to destroy, stop and ask.

Then apply, and check the bucket:

```bash
terraform apply
terraform output evidence_bucket
```

The output should be `bizora-staging-evidence`.
