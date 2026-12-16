"use client";

import { IDEMPOTENCY_HEADER, amountText, parseAmount, uuidv7 } from "@bizora/contracts";
import { Button, Card, FormField, SafeForm, Select, SubmitButton } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useFormatLocale } from "../i18n/format-locale";
import { formatCurrency } from "../i18n/format";
import { api } from "../lib/api";
import { useStockText, useUnitName } from "./stock-quantity";
import { AmountInput, SentenceInput } from "./typing";

type Pack = { unitCode: string; baseQuantity: string };
type Props = {
  product: { id: string; name: string; baseUnit: string; packs: Pack[]; currency: string; defaultCostMinor?: string | null };
  /** This shop's stock of the product, as the product page has it. */
  shop: { quantity: string; valueMinor?: string; uncosted?: string } | null;
  seeCost: boolean;
  onDone: (message: { tone: "success" | "danger"; text: string }) => void | Promise<void>;
};

/**
 * Owners and managers fix stock that was set up wrong (ADR-110): correct what the stock on hand cost, or reset the
 * item in this shop to start afresh. Both show in the history; neither changes past sales.
 */
export function StockCorrections({ product, shop, seeCost, onDone }: Props) {
  const t = useTranslations("stockCorrections");
  const locale = useFormatLocale();
  const stockText = useStockText();
  const unitName = useUnitName();
  const [busy, setBusy] = useState<"revalue" | "reset" | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetReason, setResetReason] = useState("");
  const quantity = BigInt(shop?.quantity ?? "0");
  const value = BigInt(shop?.valueMinor ?? "0");
  const uncosted = BigInt(shop?.uncosted ?? "0");
  const money = (minor: bigint) => formatCurrency(minor, product.currency, locale);
  // Value of one base unit now: quantities are in thousandths.
  const each = quantity > 0n ? (value * 1000n + quantity / 2n) / quantity : 0n;
  const costPrice = product.defaultCostMinor ? BigInt(product.defaultCostMinor) : null;
  const units = [product.baseUnit, ...product.packs.map((pack) => pack.unitCode)];

  async function send(path: string, body: Record<string, unknown>) {
    const response = await api(path, { method: "POST", headers: { [IDEMPOTENCY_HEADER]: uuidv7() }, body: JSON.stringify(body) }).catch(() => null);
    const payload = response ? await response.json().catch(() => null) : null;
    return { ok: Boolean(response?.ok), payload };
  }

  return (
    <>
      {seeCost && quantity > 0n ? (
        <Card data-testid="correct-value">
          <p className="text-sm font-medium">{t("value.title")}</p>
          <p className="mt-1 text-sm text-muted">
            {t("value.now", { quantity: stockText(shop?.quantity ?? "0", product.baseUnit, product.packs), value: money(value), each: money(each), unit: unitName(product.baseUnit, 1) })}
          </p>
          {uncosted > 0n ? <p className="mt-1 text-sm text-warning">{t("value.uncosted", { quantity: stockText(uncosted.toString(), product.baseUnit, product.packs) })}</p> : null}
          {costPrice !== null && costPrice !== each ? (
            <p className="mt-1 text-sm text-warning">{t("value.differs", { cost: money(costPrice), each: money(each), unit: unitName(product.baseUnit, 1) })}</p>
          ) : null}
          <SafeForm
            className="mt-3 grid gap-3 sm:grid-cols-2"
            pending={busy === "revalue"}
            onSubmit={async (event) => {
              const form = new FormData(event.currentTarget);
              const unitCost = String(form.get("unitCost") ?? "").trim();
              const amount = parseAmount(unitCost, product.currency);
              if (amount === null || amount <= 0n) return onDone({ tone: "danger", text: t("value.invalid") });
              setBusy("revalue");
              const { ok, payload } = await send("/api/v1/stock/revalue", { productId: product.id, unitCost, unit: String(form.get("unit")), reason: String(form.get("reason") ?? "").trim() });
              setBusy(null);
              await onDone(
                ok
                  ? { tone: "success", text: t("value.done", { from: money(BigInt(payload.data.fromMinor)), to: money(BigInt(payload.data.toMinor)) }) }
                  : { tone: "danger", text: payload?.error?.message ?? t("failed") },
              );
            }}
          >
            <FormField id="revalue-cost" label={t("value.costOfOne")} hint={t("value.costHint")}>
              <AmountInput id="revalue-cost" name="unitCost" currency={product.currency} defaultValue={costPrice ? amountText(costPrice, product.currency) : ""} required />
            </FormField>
            <FormField id="revalue-unit" label={t("unit")}>
              <Select id="revalue-unit" name="unit" defaultValue={product.baseUnit}>
                {units.map((unit) => (
                  <option key={unit} value={unit}>
                    {unitName(unit, 1)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="revalue-reason" label={t("reason")} hint={t("value.reasonHint")}>
              <SentenceInput id="revalue-reason" name="reason" required minLength={3} maxLength={240} />
            </FormField>
            <div className="self-end">
              <SubmitButton pending={busy === "revalue"} pendingLabel={t("saving")}>
                {t("value.save")}
              </SubmitButton>
            </div>
          </SafeForm>
        </Card>
      ) : null}

      <Card data-testid="reset-item">
        <p className="text-sm font-medium">{t("reset.title")}</p>
        <p className="mt-1 text-sm text-muted">{t("reset.what")}</p>
        <p className="mt-1 text-sm text-muted">{t("reset.kept")}</p>
        {confirmReset ? (
          <div className="mt-3 space-y-3">
            <FormField id="reset-reason" label={t("reason")} hint={t("reset.reasonHint")}>
              <SentenceInput id="reset-reason" value={resetReason} minLength={3} maxLength={240} onChange={(event) => setResetReason(event.target.value)} />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="danger"
                disabled={busy === "reset" || resetReason.trim().length < 3}
                data-testid="reset-item-confirm"
                onClick={async () => {
                  setBusy("reset");
                  const { ok, payload } = await send("/api/v1/stock/reset", { productId: product.id, reason: resetReason.trim() });
                  setBusy(null);
                  if (ok) {
                    setConfirmReset(false);
                    setResetReason("");
                  }
                  await onDone(ok ? { tone: "success", text: t("reset.done", { name: product.name }) } : { tone: "danger", text: payload?.error?.message ?? t("failed") });
                }}
              >
                {busy === "reset" ? t("saving") : t("reset.confirm", { name: product.name })}
              </Button>
              <Button variant="secondary" onClick={() => setConfirmReset(false)}>
                {t("cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <Button className="mt-3" variant="secondary" data-testid="reset-item-open" onClick={() => setConfirmReset(true)}>
            {t("reset.open")}
          </Button>
        )}
      </Card>
    </>
  );
}

/** Starting all stock in this shop afresh (ADR-110): the word RESET must be typed first. */
export function ResetShopStock({ onDone }: { onDone: () => void | Promise<void> }) {
  const t = useTranslations("stockCorrections");
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  return (
    <Card data-testid="reset-shop">
      <p className="text-sm font-medium">{t("shop.title")}</p>
      <p className="mt-1 text-sm text-muted">{t("shop.what")}</p>
      {message ? <p className={`mt-2 text-sm ${message.tone === "success" ? "text-success" : "text-danger"}`}>{message.text}</p> : null}
      {open ? (
        <div className="mt-3 space-y-3">
          <FormField id="reset-shop-reason" label={t("reason")} hint={t("reset.reasonHint")}>
            <SentenceInput id="reset-shop-reason" value={reason} minLength={3} maxLength={240} onChange={(event) => setReason(event.target.value)} />
          </FormField>
          <FormField id="reset-shop-typed" label={t("shop.type")}>
            <SentenceInput id="reset-shop-typed" value={typed} autoCapitalize="characters" onChange={(event) => setTyped(event.target.value.toUpperCase())} />
          </FormField>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              disabled={busy || typed.trim() !== "RESET" || reason.trim().length < 3}
              data-testid="reset-shop-confirm"
              onClick={async () => {
                setBusy(true);
                const response = await api("/api/v1/stock/reset-shop", {
                  method: "POST",
                  headers: { [IDEMPOTENCY_HEADER]: uuidv7() },
                  body: JSON.stringify({ reason: reason.trim(), confirm: "RESET" }),
                }).catch(() => null);
                const payload = response ? await response.json().catch(() => null) : null;
                setBusy(false);
                if (response?.ok) {
                  setOpen(false);
                  setReason("");
                  setTyped("");
                  setMessage({ tone: "success", text: t("shop.done", { count: payload.data.reset }) });
                  await onDone();
                } else {
                  setMessage({ tone: "danger", text: payload?.error?.message ?? t("failed") });
                }
              }}
            >
              {busy ? t("saving") : t("shop.confirm")}
            </Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <Button className="mt-3" variant="secondary" data-testid="reset-shop-open" onClick={() => setOpen(true)}>
          {t("shop.open")}
        </Button>
      )}
    </Card>
  );
}
