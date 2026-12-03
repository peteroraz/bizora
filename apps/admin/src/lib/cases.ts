export type CaseStatus = "open" | "waiting" | "solved";
export const CASE_STATUS_LIST: CaseStatus[] = ["open", "waiting", "solved"];
export const caseTone = { open: "warning", waiting: "info", solved: "success" } as const;
