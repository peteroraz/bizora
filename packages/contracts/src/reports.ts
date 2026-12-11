/**
 * Financial reports from the books (ADR-100). Profit and loss is on every plan; the others need a plan with
 * "advanced reports". Money is always whole minor units, as strings.
 */
export const FINANCIAL_REPORTS = ["profit-and-loss", "balance-sheet", "cash-flow", "ageing", "stock-value"] as const;
export type FinancialReport = (typeof FINANCIAL_REPORTS)[number];

/** Reports that need a plan with advanced reports. */
export const ADVANCED_FINANCIAL_REPORTS: readonly FinancialReport[] = ["balance-sheet", "cash-flow", "ageing", "stock-value"];

/** How late money owed is: not due yet, by 30-day steps, or no due day given. */
export const AGEING_BUCKETS = ["notDue", "days1to30", "days31to60", "days61to90", "daysOver90", "noDate"] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];
