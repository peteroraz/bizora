import { describe, expect, it } from "vitest";
import { isShopChat, withPayLine } from "./pay-gate";

// ADR-142: the gate catches chats with the shop, and adds the payment page's link to the customer's first message.
describe("the storefront's WhatsApp gate", () => {
  it("catches chats with a shop's number, not share links or other sites", () => {
    expect(isShopChat("https://wa.me/2348012345678")).toBe(true);
    expect(isShopChat("https://wa.me/2348012345678?text=Hello")).toBe(true);
    expect(isShopChat("https://wa.me/?text=Look%20at%20this%20shop")).toBe(false);
    expect(isShopChat("https://example.com/wa.me/2348012345678")).toBe(false);
    expect(isShopChat("tel:+2348012345678")).toBe(false);
  });

  it("adds the payment line once, after the customer's own words or a greeting", () => {
    const line = "Payment details: https://bukzora.baseportals.app/vigotech/pay";
    const order = withPayLine("https://wa.me/2348012345678?text=I%20want%202%20bags%20of%20rice", line, "Hello VIGOTECH");
    expect(new URL(order).searchParams.get("text")).toBe(`I want 2 bags of rice\n\n${line}`);
    expect(withPayLine(order, line, "Hello VIGOTECH")).toBe(order);
    const plain = withPayLine("https://wa.me/2348012345678", line, "Hello VIGOTECH");
    expect(new URL(plain).searchParams.get("text")).toBe(`Hello VIGOTECH\n\n${line}`);
  });
});
