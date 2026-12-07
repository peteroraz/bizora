import { GoogleAuth } from "google-auth-library";

/** One day's cost of one Google Cloud service, as Google's billing export has it. Amounts are decimal strings. */
export type GoogleBillLine = { day: string; service: string; currency: string; cost: string; credits: string };

/** Where Google's bill comes from (ADR-093): BigQuery in production, a fixed list in tests. */
export type GoogleBillSource = {
  /** The days from `fromDay` (YYYY-MM-DD, Lagos) to today, for one project. */
  daysFrom(fromDay: string): Promise<GoogleBillLine[]>;
};
export const GOOGLE_BILL_SOURCE = Symbol("GOOGLE_BILL_SOURCE");

/**
 * Reads Google's standard billing export in BigQuery with the API's own service account (BigQuery Job User on the
 * project, Data Viewer on the dataset; no keys). Only this project's rows, by Lagos day and service, net of credits.
 * The table name is checked when the settings load, and the project goes in as a query parameter.
 */
export class BigQueryBillSource implements GoogleBillSource {
  private readonly auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });

  constructor(private readonly options: { table: string; location: string; project: string }) {}

  async daysFrom(fromDay: string): Promise<GoogleBillLine[]> {
    const jobProject = this.options.table.split(".")[0] as string;
    const query = `
      SELECT FORMAT_DATE('%F', DATE(usage_start_time, 'Africa/Lagos')) AS day,
        service.description AS service,
        currency,
        CAST(CAST(ROUND(SUM(cost), 6) AS NUMERIC) AS STRING) AS cost,
        CAST(CAST(ROUND(SUM(IFNULL((SELECT SUM(credit.amount) FROM UNNEST(credits) AS credit), 0)), 6) AS NUMERIC) AS STRING) AS credits
      FROM \`${this.options.table}\`
      WHERE project.id = @project
        AND DATE(_PARTITIONTIME) >= DATE_SUB(@fromDay, INTERVAL 3 DAY)
        AND DATE(usage_start_time, 'Africa/Lagos') >= @fromDay
      GROUP BY day, service, currency
      ORDER BY day, service`;
    const client = await this.auth.getClient();
    const response = await client.request<{ jobComplete?: boolean; rows?: { f: { v: string | null }[] }[]; pageToken?: string }>({
      url: `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(jobProject)}/queries`,
      method: "POST",
      data: {
        query,
        useLegacySql: false,
        location: this.options.location,
        timeoutMs: 60_000,
        maxResults: 20_000,
        parameterMode: "NAMED",
        queryParameters: [
          { name: "project", parameterType: { type: "STRING" }, parameterValue: { value: this.options.project } },
          { name: "fromDay", parameterType: { type: "DATE" }, parameterValue: { value: fromDay } },
        ],
      },
    });
    if (!response.data.jobComplete) throw new Error("Google's bill took too long to read. The next run tries again.");
    return (response.data.rows ?? []).map((row) => {
      const [day, service, currency, cost, credits] = row.f.map((cell) => cell.v ?? "");
      return { day: day as string, service: (service as string) || "Other", currency: (currency as string) || "USD", cost: (cost as string) || "0", credits: (credits as string) || "0" };
    });
  }
}

/** No billing export set up: an empty list, which tests fill in. */
export class FixedGoogleBill implements GoogleBillSource {
  lines: GoogleBillLine[] = [];
  async daysFrom(fromDay: string) {
    return this.lines.filter((line) => line.day >= fromDay);
  }
}
