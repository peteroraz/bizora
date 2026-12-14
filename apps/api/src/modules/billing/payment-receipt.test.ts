import { describe, expect, it } from "vitest";
import { dayText, receiptModel } from "./payment-receipt.js";

const base = {
  company: { name: "Bukzora Technologies Ltd", address: "12 Allen Avenue, Ikeja", contact: null },
  business: { name: "Chika Phones" },
  payment: { number: 42, amountMinor: 4_000_000n, currency: "NGN", method: "transfer", reference: "GTB 1042", paidOn: "2026-12-04", voidedAt: null, voidReason: null },
  period: { planName: "Growth", months: 3, startsOn: "2026-12-04", endsOn: "2027-03-03" },
};

describe("Bukzora payment receipt (ADR-088)", () => {
  it("says who paid, how, for which plan and dates, and the amount in naira", () => {
    const model = receiptModel(base);
    expect(model.number).toBe("P-42");
    expect(model.fileName).toBe("bizora-receipt-P-42.pdf");
    expect(model.company).toEqual(["Bukzora Technologies Ltd", "12 Allen Avenue, Ikeja"]);
    expect(model.details).toEqual([
      ["Receipt", "P-42"],
      ["Date paid", "4 Dec 2026"],
      ["Received from", "Chika Phones"],
      ["Paid by", "Bank transfer"],
      ["Reference", "GTB 1042"],
      ["For", "Growth plan, 3 months"],
      ["Plan dates", "4 Dec 2026 to 3 Mar 2027"],
    ]);
    expect(model.amount).toBe("₦40,000.00");
    expect(model.notices).toEqual([]);
  });

  it("marks a void payment, and a payment not yet used for a plan", () => {
    const model = receiptModel({ ...base, period: null, payment: { ...base.payment, voidedAt: new Date(), voidReason: "Typed by mistake" } });
    expect(model.details).toContainEqual(["For", "Bukzora plan"]);
    expect(model.notices).toEqual(["VOID. This payment was cancelled: Typed by mistake"]);
    expect(dayText("2027-01-31")).toBe("31 Jan 2027");
  });
});
