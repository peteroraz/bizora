# Production launch: bukzora.baseportals.app (ADR-138)

Production runs shops and My Books at **https://bukzora.baseportals.app**, and the Admin portal at **https://admin-bukzora.baseportals.app**. Groups (Cooperatives) stay off. Everything on staging is copied in once, before production's first release. Afterwards, staging is the test copy: shared links go to production and its screens show a notice.

Do the steps in order. Commands run in Cloud Shell. Each step says what you should see.

## Before you start (can be done any time)

1. **The state bucket:**

   ```bash
   gcloud storage buckets create gs://bizora-productions-tfstate --project=bizora-productions --location=europe-west1 --uniform-bucket-level-access --public-access-prevention && gcloud storage buckets update gs://bizora-productions-tfstate --versioning
   ```

2. **Google sign-in.** In project **bizora-staging**, go to APIs & Services › Credentials and open the Bukzora OAuth client.
   - Under Authorized JavaScript origins, add `https://bukzora.baseportals.app` and `https://admin-bukzora.baseportals.app`.
   - Under Authorized redirect URIs, add `https://bukzora.baseportals.app/api/v1/auth/oauth/google/callback` and `https://admin-bukzora.baseportals.app/api/admin/v1/auth/google/callback`.
   - Keep the staging ones.

3. **GitHub.** Go to Settings › Environments › New environment and name it `production`.
   - Add yourself under Required reviewers.
   - Under Deployment branches and tags, choose Selected branches and tags, then add a **tag** rule `v*`.

## 1. Production's infrastructure

```bash
cd ~/bizora && git checkout main && git pull
cp infra/terraform/envs/staging/private.auto.tfvars infra/terraform/envs/prod/private.auto.tfvars
cd infra/terraform/envs/prod
terraform init
terraform apply
```

The copied `private.auto.tfvars` holds the alert and Admin emails. Git never sees it.

The first apply creates the secrets with nothing in them. It is expected to fail where Cloud Run needs them. Add them:

```bash
openssl rand -base64 48 | gcloud secrets versions add bizora-jwt-secret --project=bizora-productions --data-file=-
gcloud secrets versions access latest --secret=bizora-email-api-key --project=bizora-staging | gcloud secrets versions add bizora-email-api-key --project=bizora-productions --data-file=-
gcloud secrets versions access latest --secret=bizora-google-oauth-client-secret --project=bizora-staging | gcloud secrets versions add bizora-google-oauth-client-secret --project=bizora-productions --data-file=-
terraform apply
```

The sign-in key is new, so a staging sign-in never works on production. The email key and the Google client secret are staging's own. Nothing is printed.

The second apply should finish. If it stops on `allUsers` and `roles/run.invoker`, the organization policy blocks public services: allow it for **bizora-productions** as for staging (docs/deployment.md), then apply again.

Then:

```bash
terraform output
```

Keep `wif_provider`, `deployer_service_account`, `custom_domain_dns_records` and `admin_custom_domain_dns_records`.

## 2. DNS and GitHub variables

- **Cloudflare:** add every record from `custom_domain_dns_records` and `admin_custom_domain_dns_records`, as **DNS only** (grey cloud). Google then makes the certificates, which takes 15 to 60 minutes. The next steps don't wait for that.
- **GitHub › Environments › production › Variables:**

  | Name | Value |
  | --- | --- |
  | `GCP_PROJECT_ID` | `bizora-productions` |
  | `GCP_REGION` | `europe-west1` |
  | `GCP_WIF_PROVIDER` | `wif_provider` from the output |
  | `GCP_DEPLOYER_SA` | `deployer_service_account` from the output |

  Leave `WEB_CUSTOM_DOMAIN` out until the address opens (step 6).

## 3. Copy staging into production

This must happen **before the first release**: the copy only goes into an empty database.

1. Tell your shops and My Books people that Bukzora pauses for about 30 minutes. Phones with waiting sales or records should send them first: open the app online and wait until nothing is waiting.
2. Run:

   ```bash
   cd ~/bizora && bash infra/production-copy/copy-staging-to-production.sh
   ```

   Type `COPY` when asked. The script:
   - pauses staging;
   - copies the database and the receipt files;
   - signs everyone out, clears fingerprints and phone alerts, and turns groups off;
   - deletes the export.

   It ends with "Done". If it stops with "Production already has tables", the release ran first. Don't go on; ask for help.

## 4. The first release

On GitHub:
1. Go to Releases › Draft a new release.
2. Tag `v1.0.0` on `main`, title "Bukzora 1.0.0", then **Publish**.
3. In Actions, open the Deploy run and **approve** `production`.

The run:
- builds the images;
- runs the database migrations (none are new: the copy already has them);
- starts the API, web and Admin;
- checks `/health`.

## 5. Staging becomes the test copy

```bash
cd ~/bizora/infra/terraform/envs/staging && terraform apply
```

Expect `bizora-web` to get `BUKZORA_MOVED_TO`, `bizora-api` to open again, and the plan-reminder job to pause. From then on:
- staging's home page, online shops, receipts, statements, confirmation and invite links, and guides go to production;
- its sign-in and app screens stay, with the notice "Bukzora has moved to bukzora.baseportals.app";
- to test on staging, open `https://bizora-staging.baseportals.app/login`.

## 6. Check, then tell people

When **https://bukzora.baseportals.app** opens with a padlock:

- Sign in with your password and with Google. Your businesses, sales and books are there.
- Open **https://admin-bukzora.baseportals.app** and sign in. The businesses and payments are there.
- Record one test sale and delete it, or use a test business.
- Add `WEB_CUSTOM_DOMAIN` = `bukzora.baseportals.app` to the production variables, for the next releases' checks.

Tell shops and My Books people:

- the new address is **bukzora.baseportals.app**; sign in once;
- set up shop phones again: Staff › Shop phones;
- turn fingerprint or face unlock and phone alerts on again, and add Bukzora to the home screen from the new address;
- printed QR posters keep working: they go through staging to the new address.

## Later releases

Merges to `main` deploy staging as before. To update production, publish a new release (`v1.0.1`, `v1.1.0`…) and approve it.

## If something goes wrong

- **Before the release:** production has no visitors, so nothing is lost. Staging is only paused: apply staging's Terraform (step 5) and it opens again. If the copy stopped partway, ask before running it again: it refuses a database that has tables.
- **After the release:** roll back the way staging does (docs/deployment.md, "Rollback").
