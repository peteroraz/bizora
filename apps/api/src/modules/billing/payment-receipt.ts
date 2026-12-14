import { createRequire } from "node:module";
import { meter } from "../../common/meter.js";
import { formatMoney } from "@bizora/money/format";
import PDFDocument from "pdfkit";

/**
 * Bukzora's receipt for a plan payment (ADR-088): what a business paid Bukzora, not a sale. `receiptModel` decides the
 * wording with no I/O, so it is tested directly; `renderReceipt` lays it out on an A5 page.
 */
export type ReceiptInput = {
  company: { name: string; address: string | null; contact: string | null };
  business: { name: string };
  payment: { number: number; amountMinor: bigint; currency: string; method: string; reference: string | null; paidOn: string; voidedAt: Date | null; voidReason: string | null };
  /** The plan period this payment paid for, once a plan was switched on with it. */
  period: { planName: string; months: number | null; startsOn: string; endsOn: string } | null;
};

export type ReceiptModel = {
  number: string;
  fileName: string;
  company: string[];
  details: [string, string][];
  amount: string;
  notices: string[];
};

const METHODS: Record<string, string> = { transfer: "Bank transfer", cash: "Cash", pos: "POS", other: "Other" };
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-04" → "4 Dec 2026", without time zones: these are whole days. */
export function dayText(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return `${day} ${MONTH_NAMES[(month ?? 1) - 1]} ${year}`;
}

export function receiptModel(input: ReceiptInput): ReceiptModel {
  const { payment, period } = input;
  const number = `P-${payment.number}`;
  const details: [string, string][] = [
    ["Receipt", number],
    ["Date paid", dayText(payment.paidOn)],
    ["Received from", input.business.name],
    ["Paid by", METHODS[payment.method] ?? payment.method],
  ];
  if (payment.reference) details.push(["Reference", payment.reference]);
  if (period) {
    const length = period.months ? `${period.months} ${period.months === 1 ? "month" : "months"}` : "free time";
    details.push(["For", `${period.planName} plan, ${length}`]);
    details.push(["Plan dates", `${dayText(period.startsOn)} to ${dayText(period.endsOn)}`]);
  } else {
    details.push(["For", "Bukzora plan"]);
  }
  const notices: string[] = [];
  if (payment.voidedAt) notices.push(`VOID. This payment was cancelled${payment.voidReason ? `: ${payment.voidReason}` : "."}`);
  return {
    number,
    fileName: `bizora-receipt-${number}.pdf`,
    company: [input.company.name, ...(input.company.address ? [input.company.address] : []), ...(input.company.contact ? [input.company.contact] : [])],
    details,
    amount: formatMoney(payment.amountMinor, payment.currency, "en-NG"),
    notices,
  };
}

const require = createRequire(import.meta.url);
const FONT = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf");
const BOLD = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf");

export function renderReceipt(model: ReceiptModel): Promise<Buffer> {
  meter({ activity: "pdf", detail: "plan_receipt" });
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A5", margins: { top: 36, left: 36, right: 36, bottom: 56 }, info: { Title: `Receipt ${model.number}`, Creator: "Bukzora" } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.registerFont("body", FONT);
    doc.registerFont("bold", BOLD);
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;

    doc.rect(0, 0, doc.page.width, 5).fill("#115e59");
    doc.font("bold").fontSize(14).fillColor("#111111").text(model.company[0] ?? "Bukzora", left, 36, { width: width * 0.6 });
    doc.font("body").fontSize(8).fillColor("#555555");
    for (const line of model.company.slice(1)) doc.text(line, { width: width * 0.6 });
    const below = doc.y;
    doc.font("bold").fontSize(16).fillColor("#111111").text("RECEIPT", left + width * 0.6, 36, { width: width * 0.4, align: "right" });
    doc.y = Math.max(below + 18, 90);

    doc.fontSize(9);
    for (const [label, value] of model.details) {
      const y = doc.y;
      doc.font("body").fillColor("#555555").text(label, left, y, { width: 90 });
      doc.font("bold").fillColor("#111111").text(value, left + 96, y, { width: width - 96 });
      doc.moveDown(0.3);
    }
    doc.moveDown(0.5);
    doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor("#cccccc").stroke();
    doc.moveDown(0.6);
    const y = doc.y;
    doc.font("bold").fontSize(12).fillColor("#111111").text("Amount received", left, y, { width: width * 0.5 });
    doc.text(model.amount, left + width * 0.5, y, { width: width * 0.5, align: "right" });
    doc.moveDown(1.2);
    for (const notice of model.notices) {
      doc.font("bold").fontSize(10).fillColor("#111111").text(notice, left, doc.y, { width });
      doc.moveDown(0.5);
    }
    doc.font("body").fontSize(8).fillColor("#555555").text("Thank you for using Bukzora. Keep this receipt for your records.", left, doc.y, { width });
    doc.font("body").fontSize(7).fillColor("#888888").text("Generated by Bukzora", left, doc.page.height - 40, { width, align: "center", lineBreak: false });
    doc.end();
  });
}
