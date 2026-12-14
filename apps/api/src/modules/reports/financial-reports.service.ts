import { Inject, Injectable } from "@nestjs/common";
import { Permission } from "@bizora/contracts";
import { and, asc, eq, gt, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { TenantContext } from "../../common/tenant-context.js";
import { localDate } from "../../common/zoned-day.js";
import type { AppDatabase } from "../../db/database.js";
import { branches, customers, journalEntries, journalLines, ledgerAccounts, moneyMovements, products, sales, stockBalances, supplierEntries, suppliers } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { findBranch, requireBusiness } from "../inventory/inventory-scope.js";
import { MONEY_ROLES, MoneyService, MOVEMENT_FLOW, SALES_ROLES, SOURCE_FLOW } from "../money/money.service.js";
import { periodRange, REPORT_PERIODS, type ReportPeriod } from "../sales/sales-report.service.js";
import { ageBucket, ageOf, daysLate, type SupplierLine } from "../suppliers/supplier-ledger.js";

const isDay = (value: string | undefined): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)));
const minDay = (a: string, b: string) => (a < b ? a : b);
const str = (value: bigint) => value.toString();
/** Sales still open for money: finished, or paid and waiting for the goods (as Debtors). */
const OPEN_SALES = ["awaiting_release", "completed"];

type Buckets = { notDue: bigint; days1to30: bigint; days31to60: bigint; days61to90: bigint; daysOver90: bigint; noDate: bigint };
const noBuckets = (): Buckets => ({ notDue: 0n, days1to30: 0n, days31to60: 0n, days61to90: 0n, daysOver90: 0n, noDate: 0n });
const bucketView = (buckets: Buckets) => {
  const total = buckets.notDue + buckets.days1to30 + buckets.days31to60 + buckets.days61to90 + buckets.daysOver90 + buckets.noDate;
  return {
    notDueMinor: str(buckets.notDue),
    days1to30Minor: str(buckets.days1to30),
    days31to60Minor: str(buckets.days31to60),
    days61to90Minor: str(buckets.days61to90),
    daysOver90Minor: str(buckets.daysOver90),
    noDateMinor: str(buckets.noDate),
    totalMinor: str(total),
    lateMinor: str(buckets.days1to30 + buckets.days31to60 + buckets.days61to90 + buckets.daysOver90),
  };
};
const addBuckets = (into: Buckets, from: Buckets) => {
  for (const key of Object.keys(into) as (keyof Buckets)[]) into[key] += from[key];
};

/**
 * Financial reports from the books (ADR-100): profit and loss, what the business owns and owes, money in and out, how
 * long people have owed, and stock value. Every figure comes from the same double-entry books and stock balances as
 * the rest of Bukzora, so the reports agree with Money › Profit, Debtors, Suppliers and Stock.
 *
 * Profit and loss is on every plan. The others need a plan with advanced reports. What the business owns and owes,
 * money in and out, and what is owed to suppliers cover the whole business, so someone tied to one shop sees only
 * profit and loss, stock value and customers' debts for their shop.
 */
@Injectable()
export class FinancialReportsService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(MoneyService) private readonly money: MoneyService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
  ) {}

  /** What this person may open, so the screen can show the rest as part of paid plans. */
  async access(tenant: TenantContext) {
    return {
      advanced: await this.entitlements.hasFeature(tenant.tenantId, "advanced_reports"),
      wholeBusiness: !tenant.membershipBranchId,
      seeCost: tenant.permissions.includes(Permission.PRICES_COST_READ),
      seeSuppliers: !tenant.membershipBranchId && (tenant.permissions.includes(Permission.PURCHASES_MANAGE) || tenant.permissions.includes(Permission.MONEY_READ)),
    };
  }

  /* ----------------------------------------------------------------------------------------- profit and loss */

  /**
   * Profit and loss for a week, month or year, beside the period before. Built from Money › Profit itself, so the
   * two can never disagree: revenue, what the goods cost, made on goods sold, POS cash-out fees, each running cost,
   * and profit. Money in that is not from sales is shown apart and is not profit (ADR-038).
   */
  async profitAndLoss(tenant: TenantContext, query: { period?: string; date?: string; branchId?: string }) {
    const business = await requireBusiness(this.db, tenant);
    const today = localDate(new Date(), business.timezone);
    const period = (query.period ?? "month") as ReportPeriod;
    const range = periodRange(period, isDay(query.date) && query.date <= today ? query.date : today);
    if (range.from > today) throw new ApiError("VALIDATION_ERROR", "That period has not started yet.", 400);
    const to = minDay(range.to, today);
    // A shop of this business only; someone tied to one shop always sees theirs (Money › Profit does the same).
    if (query.branchId && !tenant.membershipBranchId) await findBranch(this.db, tenant, business.id, query.branchId);
    const shop = query.branchId ? { branchId: query.branchId } : {};
    const [now, before] = await Promise.all([
      this.money.profit(tenant, { from: range.from, to, ...shop }),
      this.money.profit(tenant, { from: range.previous.from, to: range.previous.to, ...shop }),
    ]);
    const names = [...new Set([...now.expenses.map((entry) => entry.name), ...before.expenses.map((entry) => entry.name)])];
    const amount = (list: { name: string; amountMinor: string }[], name: string) => list.find((entry) => entry.name === name)?.amountMinor ?? "0";
    const pick = (figures: typeof now) => ({
      salesMinor: figures.salesMinor,
      discountsMinor: figures.discountsMinor,
      returnsMinor: figures.returnsMinor,
      revenueMinor: figures.netSalesMinor,
      costOfSalesMinor: figures.costOfSalesMinor,
      grossProfitMinor: figures.grossProfitMinor,
      posCashoutFeesMinor: figures.posCashoutFeesMinor,
      expensesMinor: figures.expensesMinor,
      profitMinor: figures.profitMinor,
      notFromSalesMinor: figures.notFromSalesMinor,
      collectedMinor: figures.collectedMinor,
    });
    return {
      period,
      from: range.from,
      to,
      periodTo: range.to,
      today,
      currency: now.currency,
      branchId: now.branchId,
      previous: { from: range.previous.from, to: range.previous.to },
      current: pick(now),
      before: pick(before),
      expenses: names
        .map((name) => ({ name, amountMinor: amount(now.expenses, name), previousMinor: amount(before.expenses, name) }))
        .sort((a, b) => {
          const difference = BigInt(b.amountMinor) - BigInt(a.amountMinor);
          return difference > 0n ? 1 : difference < 0n ? -1 : a.name.localeCompare(b.name);
        }),
      /** ADR-051, ADR-076: whether every goods sale had a cost, and what is still missing before profit can be trusted. */
      profitStatus: now.profitStatus,
      costCoverageBps: now.costCoverageBps,
      uncostedSalesMinor: now.uncostedSalesMinor,
      readiness: now.readiness,
      expensesAwaitingApproval: now.expensesAwaitingApproval,
    };
  }

  /* --------------------------------------------------------------------------- what the business owns and owes */

  /**
   * The balance sheet on a day, in plain words: what the business has (cash in each shop, bank, POS and transfers on
   * the way, customers who owe, stock, jobs in progress), what it owes (suppliers, customer advances, money held that
   * is not from sales), and what is the owner's (money put in, taken out, profit kept). Every account in the books is
   * in one place, so the two sides match whenever the books balance.
   */
  async balanceSheet(tenant: TenantContext, query: { date?: string }) {
    await this.assertAdvanced(tenant);
    this.assertWholeBusiness(tenant);
    const business = await requireBusiness(this.db, tenant);
    const today = localDate(new Date(), business.timezone);
    const asOf = isDay(query.date) && query.date <= today ? query.date : today;
    const rows = await this.db
      .select({
        code: ledgerAccounts.code,
        name: ledgerAccounts.name,
        type: ledgerAccounts.accountType,
        role: ledgerAccounts.role,
        shop: branches.name,
        debit: sql<string>`coalesce(sum(${journalLines.debitMinor}), 0)::text`,
        credit: sql<string>`coalesce(sum(case when ${journalEntries.sourceType} = 'cash_count' and ${ledgerAccounts.role} = 'cash_over_short' then 0 else ${journalLines.creditMinor} end), 0)::text`,
        countedOver: sql<string>`coalesce(sum(case when ${journalEntries.sourceType} = 'cash_count' and ${ledgerAccounts.role} = 'cash_over_short' then ${journalLines.creditMinor} else 0 end), 0)::text`,
      })
      .from(journalLines)
      .innerJoin(journalEntries, and(eq(journalEntries.tenantId, journalLines.tenantId), eq(journalEntries.id, journalLines.entryId)))
      .innerJoin(ledgerAccounts, and(eq(ledgerAccounts.tenantId, journalLines.tenantId), eq(ledgerAccounts.id, journalLines.accountId)))
      .leftJoin(branches, and(eq(branches.tenantId, ledgerAccounts.tenantId), eq(branches.id, ledgerAccounts.branchId)))
      .where(and(eq(journalLines.tenantId, tenant.tenantId), eq(journalEntries.businessId, business.id), lte(journalEntries.entryDate, asOf)))
      .groupBy(ledgerAccounts.code, ledgerAccounts.name, ledgerAccounts.accountType, ledgerAccounts.role, branches.name)
      .orderBy(asc(ledgerAccounts.code));

    const has: { key: string; amount: bigint }[] = [];
    const owes: { key: string; amount: bigint }[] = [];
    const owners: { key: string; amount: bigint }[] = [];
    const add = (list: { key: string; amount: bigint }[], key: string, amount: bigint) => {
      const found = list.find((line) => line.key === key);
      if (found) found.amount += amount;
      else list.push({ key, amount });
    };
    const shopsCash: { name: string; amountMinor: string }[] = [];
    let profitToDate = 0n;
    let notFromSales = 0n;
    for (const row of rows) {
      const debit = BigInt(row.debit);
      const credit = BigInt(row.credit);
      const countedOver = BigInt(row.countedOver);
      notFromSales += countedOver;
      if (row.type === "asset") {
        const balance = debit - credit;
        if (row.role === "cash") {
          add(has, "cash", balance);
          if (balance !== 0n) shopsCash.push({ name: row.shop ?? row.name, amountMinor: str(balance) });
        } else if (row.role === "bank") add(has, "bank", balance);
        else if (["pos_clearing", "transfers_waiting", "transfer_clearing"].includes(row.role)) add(has, "onTheWay", balance);
        else if (row.role === "debtors") add(has, "debtors", balance);
        else if (row.role === "stock") add(has, "stock", balance);
        else if (row.role === "jobs_in_progress") add(has, "jobs", balance);
        else add(has, "otherAssets", balance);
      } else if (row.type === "liability") {
        const balance = credit - debit;
        if (row.role === "payable") add(owes, "suppliers", balance);
        else if (row.role === "customer_deposits") add(owes, "customerAdvances", balance);
        else if (row.role === "not_sales_money") add(owes, "notFromSalesHeld", balance);
        else add(owes, "otherLiabilities", balance);
      } else if (row.type === "equity") {
        const balance = credit - debit;
        if (row.role === "capital") add(owners, "ownerPutIn", balance);
        else if (row.role === "drawings") add(owners, "ownerTookOut", balance);
        else add(owners, "profitKept", balance);
      } else if (row.role === "other_income" || (row.type === "income" && !SALES_ROLES.has(row.role) && !["discounts", "sales_returns", "pos_cashout_fees"].includes(row.role))) {
        // Money in that is not a sale (ADR-038): the owner's, but not profit.
        notFromSales += credit - debit;
      } else if (row.type === "income") {
        profitToDate += credit - debit;
      } else {
        // Expenses, including what the goods cost. Counted-over cash posted here before ADR-038 is not profit.
        profitToDate -= debit - credit;
      }
    }
    add(owners, "profitToDate", profitToDate);
    if (notFromSales !== 0n) add(owners, "notFromSales", notFromSales);
    const total = (list: { amount: bigint }[]) => list.reduce((sum, line) => sum + line.amount, 0n);
    const totalHas = total(has);
    const totalOwes = total(owes);
    const totalOwners = total(owners);
    const view = (list: { key: string; amount: bigint }[]) => list.filter((line) => line.amount !== 0n || ["cash", "profitToDate"].includes(line.key)).map((line) => ({ key: line.key, amountMinor: str(line.amount) }));
    return {
      asOf,
      today,
      currency: business.baseCurrencyCode.trim(),
      has: view(has),
      cashByShop: shopsCash,
      owes: view(owes),
      owners: view(owners),
      totalHasMinor: str(totalHas),
      totalOwesMinor: str(totalOwes),
      totalOwnersMinor: str(totalOwners),
      /** What the business has, less what it owes: the owner's share. */
      worthMinor: str(totalHas - totalOwes),
      balanced: totalHas === totalOwes + totalOwners,
    };
  }

  /* ----------------------------------------------------------------------------------------- money in and out */

  /**
   * Money in and out of the drawers, the bank and POS for a week, month or year (ADR-100): what was there at the
   * start, what came in and went out by cause, and what is there at the end. Money moved between the business's own
   * drawers, bank and POS is shown apart, as it neither comes in nor goes out.
   */
  async cashFlow(tenant: TenantContext, query: { period?: string; date?: string }) {
    await this.assertAdvanced(tenant);
    this.assertWholeBusiness(tenant);
    const business = await requireBusiness(this.db, tenant);
    const today = localDate(new Date(), business.timezone);
    const period = (query.period ?? "month") as ReportPeriod;
    const range = periodRange(period, isDay(query.date) && query.date <= today ? query.date : today);
    if (range.from > today) throw new ApiError("VALIDATION_ERROR", "That period has not started yet.", 400);
    const to = minDay(range.to, today);
    const accounts = await this.db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.tenantId, tenant.tenantId), eq(ledgerAccounts.businessId, business.id), inArray(ledgerAccounts.role, [...MONEY_ROLES])));
    const ids = accounts.map((account) => account.id);
    const balanceTo = async (comparison: "before" | "through", day: string) => {
      if (ids.length === 0) return 0n;
      const [row] = await this.db
        .select({ balance: sql<string>`coalesce(sum(${journalLines.debitMinor} - ${journalLines.creditMinor}), 0)::text` })
        .from(journalLines)
        .innerJoin(journalEntries, and(eq(journalEntries.tenantId, journalLines.tenantId), eq(journalEntries.id, journalLines.entryId)))
        .where(and(eq(journalLines.tenantId, tenant.tenantId), inArray(journalLines.accountId, ids), comparison === "before" ? lt(journalEntries.entryDate, day) : lte(journalEntries.entryDate, day)));
      return BigInt(row?.balance ?? "0");
    };
    const [opening, closing] = await Promise.all([balanceTo("before", range.from), balanceTo("through", to)]);
    const entries =
      ids.length === 0
        ? []
        : await this.db
            .select({
              month: sql<string>`to_char(${journalEntries.entryDate}, 'YYYY-MM')`,
              sourceType: journalEntries.sourceType,
              kind: moneyMovements.kind,
              debit: sql<string>`coalesce(sum(${journalLines.debitMinor}), 0)::text`,
              credit: sql<string>`coalesce(sum(${journalLines.creditMinor}), 0)::text`,
            })
            .from(journalLines)
            .innerJoin(journalEntries, and(eq(journalEntries.tenantId, journalLines.tenantId), eq(journalEntries.id, journalLines.entryId)))
            .leftJoin(moneyMovements, and(eq(moneyMovements.tenantId, journalEntries.tenantId), eq(moneyMovements.id, journalEntries.sourceId)))
            .where(and(eq(journalLines.tenantId, tenant.tenantId), inArray(journalLines.accountId, ids), sql`${journalEntries.entryDate} between ${range.from}::date and ${to}::date`))
            .groupBy(journalEntries.id, journalEntries.entryDate, journalEntries.sourceType, moneyMovements.kind);
    type Flow = { inMinor: bigint; outMinor: bigint };
    const byKind = new Map<string, Flow>();
    const byMonth = new Map<string, Flow>();
    let moved = 0n;
    for (const row of entries) {
      const debit = BigInt(row.debit);
      const credit = BigInt(row.credit);
      const net = debit - credit;
      if (net === 0n) {
        // Between the business's own drawers, bank and POS: nothing came in or went out.
        moved += debit;
        continue;
      }
      const kind = row.sourceType === "money_movement" && row.kind ? MOVEMENT_FLOW[row.kind as keyof typeof MOVEMENT_FLOW] : (SOURCE_FLOW[row.sourceType] ?? "other");
      const flow = byKind.get(kind) ?? { inMinor: 0n, outMinor: 0n };
      const month = byMonth.get(row.month) ?? { inMinor: 0n, outMinor: 0n };
      if (net > 0n) {
        flow.inMinor += net;
        month.inMinor += net;
      } else {
        flow.outMinor -= net;
        month.outMinor -= net;
      }
      byKind.set(kind, flow);
      byMonth.set(row.month, month);
    }
    const lines = [...byKind.entries()].map(([kind, flow]) => ({ kind, inMinor: str(flow.inMinor), outMinor: str(flow.outMinor), netMinor: str(flow.inMinor - flow.outMinor) }));
    const totalIn = [...byKind.values()].reduce((sum, flow) => sum + flow.inMinor, 0n);
    const totalOut = [...byKind.values()].reduce((sum, flow) => sum + flow.outMinor, 0n);
    return {
      period,
      from: range.from,
      to,
      periodTo: range.to,
      today,
      currency: business.baseCurrencyCode.trim(),
      openingMinor: str(opening),
      inMinor: str(totalIn),
      outMinor: str(totalOut),
      closingMinor: str(closing),
      movedBetweenOwnMinor: str(moved),
      moneyIn: lines.filter((line) => line.inMinor !== "0").sort((a, b) => (BigInt(b.inMinor) > BigInt(a.inMinor) ? 1 : -1)).map(({ kind, inMinor }) => ({ kind, amountMinor: inMinor })),
      moneyOut: lines.filter((line) => line.outMinor !== "0").sort((a, b) => (BigInt(b.outMinor) > BigInt(a.outMinor) ? 1 : -1)).map(({ kind, outMinor }) => ({ kind, amountMinor: outMinor })),
      months:
        period === "year"
          ? [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, flow]) => ({ month, inMinor: str(flow.inMinor), outMinor: str(flow.outMinor), netMinor: str(flow.inMinor - flow.outMinor) }))
          : null,
    };
  }

  /* ------------------------------------------------------------------------------------- how long people owe */

  /**
   * What customers owe and what the business owes suppliers, today, by how late it is: not due yet, 1–30, 31–60,
   * 61–90 and over 90 days late, or no due day given. Customers come from the same open sales as Debtors; suppliers
   * from the same entries as Suppliers, payments settling the oldest debt first.
   */
  async ageing(tenant: TenantContext) {
    await this.assertAdvanced(tenant);
    const business = await requireBusiness(this.db, tenant);
    const today = localDate(new Date(), business.timezone);
    const open = await this.db
      .select({ customerId: customers.id, name: customers.name, balance: sales.balanceMinor, dueDate: sales.dueDate })
      .from(sales)
      .innerJoin(customers, and(eq(customers.tenantId, sales.tenantId), eq(customers.id, sales.customerId)))
      .where(
        and(
          eq(sales.tenantId, tenant.tenantId),
          eq(sales.businessId, business.id),
          gt(sales.balanceMinor, 0n),
          eq(sales.historyOnly, false),
          inArray(sales.status, OPEN_SALES),
          ...(tenant.membershipBranchId ? [eq(sales.branchId, tenant.membershipBranchId)] : []),
        ),
      );
    const byCustomer = new Map<string, { name: string; buckets: Buckets; oldestDue: string | null }>();
    const customerTotals = noBuckets();
    for (const row of open) {
      const entry = byCustomer.get(row.customerId) ?? { name: row.name, buckets: noBuckets(), oldestDue: null };
      const bucket = row.dueDate ? ageBucket(daysLate(row.dueDate, today)) : "noDate";
      entry.buckets[bucket] += row.balance;
      customerTotals[bucket] += row.balance;
      if (row.dueDate && (!entry.oldestDue || row.dueDate < entry.oldestDue)) entry.oldestDue = row.dueDate;
      byCustomer.set(row.customerId, entry);
    }
    const lateFirst = <T extends { buckets: Buckets; name: string }>(a: T, b: T) => {
      const weight = (buckets: Buckets) => [buckets.daysOver90, buckets.days61to90, buckets.days31to60, buckets.days1to30, buckets.notDue + buckets.noDate];
      const left = weight(a.buckets);
      const right = weight(b.buckets);
      for (let index = 0; index < left.length; index += 1) {
        if ((left[index] ?? 0n) !== (right[index] ?? 0n)) return (right[index] ?? 0n) > (left[index] ?? 0n) ? 1 : -1;
      }
      return a.name.localeCompare(b.name);
    };
    const customerRows = [...byCustomer.entries()]
      .map(([id, entry]) => ({ id, ...entry }))
      .sort(lateFirst)
      .map((entry) => ({ id: entry.id, name: entry.name, oldestDue: entry.oldestDue, ...bucketView(entry.buckets) }));

    const access = await this.access(tenant);
    let supplierRows: ({ id: string; name: string; oldestPayBy: string | null } & ReturnType<typeof bucketView>)[] | null = null;
    let supplierTotalsView: ReturnType<typeof bucketView> | null = null;
    if (access.seeSuppliers) {
      const list = await this.db
        .select({ id: suppliers.id, name: suppliers.name })
        .from(suppliers)
        .where(and(eq(suppliers.tenantId, tenant.tenantId), eq(suppliers.businessId, business.id)));
      const lines = list.length
        ? await this.db
            .select({ supplierId: supplierEntries.supplierId, kind: supplierEntries.kind, amountMinor: supplierEntries.amountMinor, entryDate: supplierEntries.entryDate, payBy: supplierEntries.payBy })
            .from(supplierEntries)
            .where(and(eq(supplierEntries.tenantId, tenant.tenantId), inArray(supplierEntries.supplierId, list.map((item) => item.id)), eq(supplierEntries.status, "recorded")))
        : [];
      const grouped = new Map<string, SupplierLine[]>();
      for (const line of lines) grouped.set(line.supplierId, [...(grouped.get(line.supplierId) ?? []), line]);
      const totals = noBuckets();
      const rows: { id: string; name: string; buckets: Buckets; oldestPayBy: string | null }[] = [];
      for (const item of list) {
        const { oldestPayBy, ...buckets } = ageOf(grouped.get(item.id) ?? [], today);
        if (Object.values(buckets).every((value) => value === 0n)) continue;
        addBuckets(totals, buckets);
        rows.push({ id: item.id, name: item.name, buckets, oldestPayBy });
      }
      supplierRows = rows.sort(lateFirst).map((row) => ({ id: row.id, name: row.name, oldestPayBy: row.oldestPayBy, ...bucketView(row.buckets) }));
      supplierTotalsView = bucketView(totals);
    }
    return {
      today,
      currency: business.baseCurrencyCode.trim(),
      customers: { rows: customerRows, totals: bucketView(customerTotals) },
      suppliers: supplierRows && supplierTotalsView ? { rows: supplierRows, totals: supplierTotalsView } : null,
    };
  }

  /* ------------------------------------------------------------------------------------------------ stock value */

  /**
   * What the stock on the shelves is worth today, product by product: at what it cost, and at the selling price. For
   * one shop, or all shops together. Stock below zero counts as none. Products held with no cost are listed, as
   * they make the value look too low.
   */
  async stockValue(tenant: TenantContext, query: { branchId?: string }) {
    await this.assertAdvanced(tenant);
    if (!tenant.permissions.includes(Permission.PRICES_COST_READ)) throw new ApiError("FORBIDDEN", "Only people who may see cost prices can see what the stock cost.", 403);
    const business = await requireBusiness(this.db, tenant);
    const shopId = tenant.membershipBranchId ?? query.branchId ?? null;
    const shop = shopId ? await findBranch(this.db, tenant, business.id, shopId) : null;
    const held = sql`greatest(${stockBalances.quantity}, 0)`;
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        unit: products.baseUnit,
        priceMinor: products.priceMinor,
        quantity: sql<string>`coalesce(sum(${held}), 0)::text`,
        costMinor: sql<string>`coalesce(sum(case when ${stockBalances.quantity} > 0 then ${stockBalances.valueMinor} else 0 end), 0)::text`,
        sellingMinor: sql<string>`coalesce(round(sum(${held})::numeric * coalesce(${products.priceMinor}, 0) / 1000), 0)::bigint::text`,
      })
      .from(products)
      .innerJoin(stockBalances, and(eq(stockBalances.tenantId, products.tenantId), eq(stockBalances.productId, products.id)))
      .where(
        and(
          eq(products.tenantId, tenant.tenantId),
          eq(products.businessId, business.id),
          eq(products.trackStock, true),
          isNull(products.archivedAt),
          ...(shop ? [eq(stockBalances.branchId, shop.id)] : []),
        ),
      )
      .groupBy(products.id, products.name, products.baseUnit, products.priceMinor)
      .having(sql`sum(${held}) > 0`)
      .orderBy(sql`coalesce(sum(case when ${stockBalances.quantity} > 0 then ${stockBalances.valueMinor} else 0 end), 0) desc`, asc(products.name));
    let cost = 0n;
    let selling = 0n;
    let withoutCost = 0;
    let withoutPrice = 0;
    const items = rows.map((row) => {
      cost += BigInt(row.costMinor);
      selling += BigInt(row.sellingMinor);
      if (row.costMinor === "0") withoutCost += 1;
      if (row.priceMinor === null) withoutPrice += 1;
      return { id: row.id, name: row.name, unit: row.unit, quantity: row.quantity, costMinor: row.costMinor, sellingMinor: row.sellingMinor, hasPrice: row.priceMinor !== null };
    });
    return {
      today: localDate(new Date(), business.timezone),
      currency: business.baseCurrencyCode.trim(),
      branchId: shop?.id ?? null,
      branchName: shop?.name ?? null,
      costMinor: str(cost),
      sellingMinor: str(selling),
      /** What the stock would make if all of it sold at today's prices, before running costs. */
      marginMinor: str(selling - cost),
      products: items.length,
      withoutCost,
      withoutPrice,
      items,
    };
  }

  /* ---------------------------------------------------------------------------------------------- spreadsheets */

  /** Any report as a spreadsheet (CSV), formula-safe, with money in the business's currency. */
  async csv(tenant: TenantContext, report: string, query: { period?: string; date?: string; branchId?: string }) {
    const money = (minor: string) => {
      const value = BigInt(minor);
      const sign = value < 0n ? "-" : "";
      const abs = value < 0n ? -value : value;
      return `${sign}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
    };
    let rows: string[][];
    let name: string;
    if (report === "profit-and-loss") {
      const pl = await this.profitAndLoss(tenant, query);
      const line = (label: string, key: keyof typeof pl.current) => [label, money(pl.current[key]), money(pl.before[key])];
      rows = [
        ["Profit and loss", `${pl.from} to ${pl.to}`, `${pl.previous.from} to ${pl.previous.to}`],
        [`Currency: ${pl.currency}`, "This period", "Period before"],
        line("Sold, before discounts and returns", "salesMinor"),
        line("Discounts", "discountsMinor"),
        line("Returns", "returnsMinor"),
        line("Revenue", "revenueMinor"),
        line("What the goods sold cost", "costOfSalesMinor"),
        line("Made on goods sold", "grossProfitMinor"),
        line("POS cash-out fees", "posCashoutFeesMinor"),
        ...pl.expenses.map((entry) => [`Running cost: ${entry.name}`, money(entry.amountMinor), money(entry.previousMinor)]),
        line("Running costs", "expensesMinor"),
        line("Profit (loss if below zero)", "profitMinor"),
        [],
        line("Money in not from sales (not profit)", "notFromSalesMinor"),
        line("Money collected", "collectedMinor"),
      ];
      name = `bizora-profit-and-loss-${pl.from}.csv`;
    } else if (report === "balance-sheet") {
      const sheet = await this.balanceSheet(tenant, query);
      rows = [
        ["What the business owns and owes", `on ${sheet.asOf}`, sheet.currency],
        ["What the business has"],
        ...sheet.has.map((line) => [line.key, money(line.amountMinor)]),
        ...sheet.cashByShop.map((shop) => [`  cash in ${shop.name}`, money(shop.amountMinor)]),
        ["Total the business has", money(sheet.totalHasMinor)],
        ["What the business owes"],
        ...sheet.owes.map((line) => [line.key, money(line.amountMinor)]),
        ["Total the business owes", money(sheet.totalOwesMinor)],
        ["The owner's share"],
        ...sheet.owners.map((line) => [line.key, money(line.amountMinor)]),
        ["Total the owner's share", money(sheet.totalOwnersMinor)],
      ];
      name = `bizora-owns-and-owes-${sheet.asOf}.csv`;
    } else if (report === "cash-flow") {
      const flow = await this.cashFlow(tenant, query);
      rows = [
        ["Money in and out", `${flow.from} to ${flow.to}`, flow.currency],
        ["At the start", money(flow.openingMinor)],
        ...flow.moneyIn.map((line) => [`In: ${line.kind}`, money(line.amountMinor)]),
        ["Total in", money(flow.inMinor)],
        ...flow.moneyOut.map((line) => [`Out: ${line.kind}`, money(line.amountMinor)]),
        ["Total out", money(flow.outMinor)],
        ["At the end", money(flow.closingMinor)],
        ["Moved between your own cash, bank and POS", money(flow.movedBetweenOwnMinor)],
        ...(flow.months ? [[], ["Month", "In", "Out", "Net"], ...flow.months.map((month) => [month.month, money(month.inMinor), money(month.outMinor), money(month.netMinor)])] : []),
      ];
      name = `bizora-money-in-and-out-${flow.from}.csv`;
    } else if (report === "ageing") {
      const ageing = await this.ageing(tenant);
      const header = ["Name", "Not due yet", "1-30 days late", "31-60 days late", "61-90 days late", "Over 90 days late", "No due day", "Total"];
      const cells = (view: ReturnType<typeof bucketView>) => [view.notDueMinor, view.days1to30Minor, view.days31to60Minor, view.days61to90Minor, view.daysOver90Minor, view.noDateMinor, view.totalMinor].map(money);
      rows = [
        ["How long people have owed", `on ${ageing.today}`, ageing.currency],
        ["Customers who owe you"],
        header,
        ...ageing.customers.rows.map((row) => [row.name, ...cells(row)]),
        ["Total", ...cells(ageing.customers.totals)],
        ...(ageing.suppliers ? [[], ["What you owe suppliers"], header, ...ageing.suppliers.rows.map((row) => [row.name, ...cells(row)]), ["Total", ...cells(ageing.suppliers.totals)]] : []),
      ];
      name = `bizora-who-owes-${ageing.today}.csv`;
    } else if (report === "stock-value") {
      const value = await this.stockValue(tenant, query);
      rows = [
        ["Stock value", value.branchName ?? "All shops", `on ${value.today}`, value.currency],
        ["Product", "Unit", "Quantity", "At cost", "At selling price"],
        ...value.items.map((item) => [item.name, item.unit, quantityText(item.quantity), money(item.costMinor), money(item.sellingMinor)]),
        ["Total", "", "", money(value.costMinor), money(value.sellingMinor)],
      ];
      name = `bizora-stock-value-${value.today}.csv`;
    } else {
      throw new ApiError("NOT_FOUND", "That report does not exist.", 404);
    }
    const cell = (value: string) => {
      const safe = /^[=+\-@]/.test(value) && !/^-\d/.test(value) ? `'${value}` : value;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    return { fileName: name, text: `\uFEFF${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n` };
  }

  /* --------------------------------------------------------------------------------------------------- helpers */

  private async assertAdvanced(tenant: TenantContext) {
    await this.entitlements.assertFeature(tenant.tenantId, "advanced_reports", "This report is part of paid plans. See Settings › Plan to upgrade.");
  }

  private assertWholeBusiness(tenant: TenantContext) {
    if (tenant.membershipBranchId) throw new ApiError("FORBIDDEN", "This report covers the whole business. Only people who work in all shops can open it.", 403);
  }
}

/** Quantities are kept in thousandths: 12500 is 12.5. */
function quantityText(thousandths: string) {
  const value = BigInt(thousandths);
  const whole = value / 1000n;
  const part = value % 1000n;
  return part === 0n ? whole.toString() : `${whole}.${part.toString().padStart(3, "0").replace(/0+$/, "")}`;
}

/** Throws unless the period is one the reports know. */
export function assertReportPeriod(period: string | undefined) {
  if (period !== undefined && !(REPORT_PERIODS as readonly string[]).includes(period)) {
    throw new ApiError("VALIDATION_ERROR", "Choose week, month or year.", 400, [{ field: "period", message: "Choose week, month or year." }]);
  }
}

