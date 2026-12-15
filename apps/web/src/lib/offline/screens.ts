import { Permission } from "@bizora/contracts";

/** The screens to keep for use with no network, for the parts of the app this person has (ADR-105). */
export function offlineScreens(modules: string[], permissions: string[]) {
  const has = (code: string) => permissions.includes(code);
  const screens = ["/app"];
  if (modules.includes("sales")) screens.push("/app/sales", "/app/sales/new");
  if (modules.includes("stock")) {
    screens.push("/app/stock");
    if (has(Permission.PRODUCTS_MANAGE)) screens.push("/app/stock/new");
    if (has(Permission.STOCK_COUNT)) screens.push("/app/stock/counts");
    if (has(Permission.STOCK_RECEIVE) && has(Permission.PURCHASES_MANAGE)) screens.push("/app/stock/delivery");
  }
  if (modules.includes("customers")) screens.push("/app/customers", "/app/customers/new");
  if (modules.includes("debtors")) screens.push("/app/debtors");
  if (modules.includes("money")) screens.push("/app/money");
  screens.push("/app/notifications");
  return screens;
}
