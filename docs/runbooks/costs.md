# Costs: connecting Google's bill and keeping prices right

What Bukzora costs is shown to Bukzora staff in the admin portal under **Costs** (ADR-093). Bukzora measures what each business uses as it happens. Google's own daily bill is read from BigQuery once billing export is turned on. Until then, Google's part is an estimate, shown as one.

## 1. Turn on billing export (once, in the console)

Terraform cannot turn this on; only the console can.

1. Apply Terraform first. It creates the dataset and lets the API read it:
   ```sh
   cd ~/bizora/infra/terraform/envs/staging
   terraform apply
   terraform output billing_export_dataset   # e.g. bizora-staging.bizora_billing
   ```
2. In the Google Cloud console open **Billing**, then choose the billing account that pays for this project.
3. Open **Billing export**, then **BigQuery export**.
4. Under **Standard usage cost**, choose **Edit settings**:
   - **Project**: the project from step 1 (`bizora-staging`).
   - **Dataset**: `bizora_billing`.
   - Save.
5. Google starts writing within a few hours. Earlier days are not filled in, except the current month in some cases.

## 2. Tell Bukzora where the bill is

1. After a few hours, find the table Google made. Its name is `gcp_billing_export_v1_` followed by the billing account ID with `_` for `-`:
   ```sh
   bq ls bizora-staging:bizora_billing
   ```
2. Put the full name in `terraform.tfvars` and apply:
   ```hcl
   billing_export_table = "bizora-staging.bizora_billing.gcp_billing_export_v1_0123AB_45CD67_89EF01"
   ```
   ```sh
   terraform apply
   ```
3. In the admin portal open **Costs**, then **Prices and fixed costs**:
   - The bill now shows as **Connected**.
   - Press **Read Google's bill and storage now** to read it without waiting for 06:30.

The `bizora-costs` scheduler job runs this every morning at 06:30 Lagos time. It reads the last five days again each time, because Google keeps adding late usage.

### One billing account, two projects

Billing export is set once for the whole billing account. Every project on that account lands in the same table, and Bukzora only reads rows for its own project. When production gets its own project:

- Set its `billing_export_table` to the same table.
- Give production's API service account read access to that dataset:
  ```sh
  bq add-iam-policy-binding --member="serviceAccount:<prod api SA>" --role=roles/bigquery.dataViewer bizora-staging:bizora_billing
  ```
- Its project also needs BigQuery Job User. Terraform already grants this.

## 3. Add the fixed monthly costs

Enter anything paid by the month that the meter cannot see, under **Prices and fixed costs**, then **Add a fixed cost**. For example: GitHub, the email service, domains, NDPC registration spread over 12 months, and the Google Workspace seats used for Bukzora.

- Choose **Google Cloud** as the payee only for Google costs that billing export does not include.
  - On days that Google's bill covers, Google fixed costs are left out, so nothing is counted twice.
- To stop a cost from a given day, set **Until**. Removing it takes it out of past periods too.

## 4. Keep the prices current

The measured activity is priced from **Prices** (USD per unit). Check them against Google's price pages when Google changes prices, or when a new AI model is used:

| Price | Per |
|---|---|
| AI: tokens sent / back | 1 million tokens |
| Server CPU time | vCPU-second |
| Server memory | GiB-second |
| Requests | 1 million |
| Traffic to phones | GB |
| Emails | email |
| Data stored | GB a month |

A new price applies from the day chosen, and every day since then is priced again. The change and its reason go in the staff audit log.

## When something looks wrong

- **"Google's bill could not be read"**:
  - Check that the table name in Terraform is right (`bq ls`).
  - Check that the API service account has Data Viewer on the dataset and Job User on the project.
  - Check that `billing_export_location` matches the dataset's location.
- **Google's figure is much higher than measured activity**: this is expected.
  - Cloud SQL, the always-on server, and the load balancer are paid whether anyone uses Bukzora or not.
  - That difference is the "share of the rest", split between businesses by how much each used.
- **A business shows no AI reads but owners used AI**: only reads made after this was deployed are counted.
