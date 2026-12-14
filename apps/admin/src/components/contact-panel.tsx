"use client";

import { BUSINESS_MESSAGE_AUDIENCES, type BusinessMessageAudience, whatsAppHref } from "@bizora/contracts";
import { Button, buttonVariants, Dialog, FormField, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea, useToast } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { AdminApiError, adminApi } from "@/lib/admin-api";
import { useCan } from "@/lib/admin-context";
import { Section } from "./section";

export type ContactUse = { what: "business" | "company" | "shop" | "online" | "person"; name: string | null; role?: string };
export type Contact = { phoneE164: string; display: string; uses: ContactUse[] };

const MAX = 500;

/**
 * How support reaches a business (ADR-102): every phone number it gave, with WhatsApp and call links, and a message
 * that shows in the app and as a phone alert, from "Bukzora", to its owners, managers or everyone.
 */
export function ContactPanel({ tenantId, businessName, contacts, onSent }: { tenantId: string; businessName: string; contacts: Contact[]; onSent: () => void }) {
  const t = useTranslations("contact");
  const canContact = useCan("support.act");
  const canMessage = useCan("business.message");
  const greeting = t("whatsAppGreeting", { business: businessName });
  const useLine = (use: ContactUse) => {
    const name = use.name ?? "";
    if (use.what === "person") return t("uses.person", { name, role: use.role ?? "" });
    return t(`uses.${use.what}`, { name });
  };

  return (
    <Section title={t("title")} aside={canMessage ? <MessageDialog tenantId={tenantId} onSent={onSent} /> : null}>
      {contacts.length === 0 ? (
        <p className="text-sm text-muted" data-testid="no-phones">
          {t("none")}
        </p>
      ) : (
        <Table data-testid="business-phones">
          <TableHeader>
            <TableRow>
              <TableHead>{t("phone")}</TableHead>
              <TableHead>{t("whose")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {contacts.map((contact) => (
              <TableRow key={contact.phoneE164}>
                <TableCell className="whitespace-nowrap font-medium tabular-nums">{contact.display}</TableCell>
                <TableCell>{contact.uses.map(useLine).join(", ")}</TableCell>
                <TableCell className="text-right">
                  {canContact ? (
                    <div className="flex justify-end gap-2">
                      <a
                        href={whatsAppHref(contact.phoneE164, greeting)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonVariants({ size: "sm" })}
                        aria-label={t("whatsAppLabel", { phone: contact.display })}
                      >
                        {t("whatsApp")}
                      </a>
                      <a href={`tel:${contact.phoneE164}`} className={buttonVariants({ size: "sm", variant: "secondary" })} aria-label={t("callLabel", { phone: contact.display })}>
                        {t("call")}
                      </a>
                    </div>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

function MessageDialog({ tenantId, onSent }: { tenantId: string; onSent: () => void }) {
  const t = useTranslations("contact");
  const errors = useTranslations("errors");
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [audience, setAudience] = useState<BusinessMessageAudience>("owners");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const ready = text.trim().length >= 5;

  async function send() {
    setWorking(true);
    setProblem(null);
    try {
      const { message } = await adminApi<{ message: { sentTo: number } }>(`/businesses/${tenantId}/messages`, { method: "POST", body: { audience, text: text.trim() } });
      toast.push(t("sent", { count: message.sentTo }), "success");
      setOpen(false);
      setText("");
      onSent();
    } catch (error) {
      if (error instanceof AdminApiError) setProblem(error.fields[0]?.message ?? (error.status === 403 ? errors("notAllowed") : error.message || errors("generic")));
      else setProblem(errors("generic"));
    } finally {
      setWorking(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setProblem(null);
      }}
      title={t("messageTitle")}
      description={t("messageLead")}
      trigger={<Button variant="secondary">{t("sendMessage")}</Button>}
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <FormField id="message-audience" label={t("audience")}>
          <Select id="message-audience" value={audience} onChange={(event) => setAudience(event.target.value as BusinessMessageAudience)}>
            {BUSINESS_MESSAGE_AUDIENCES.map((choice) => (
              <option key={choice} value={choice}>
                {t(`audiences.${choice}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="message-text" label={t("message")} hint={t("messageHint", { left: MAX - text.length })} {...(problem ? { error: problem } : {})}>
          <Textarea id="message-text" value={text} onChange={(event) => setText(event.target.value)} maxLength={MAX} rows={5} required minLength={5} aria-invalid={problem ? true : undefined} />
        </FormField>
        {ready ? (
          <div className="rounded-card border border-border bg-sidebar px-3 py-2 text-sm" data-testid="message-preview">
            <p className="text-xs text-muted">{t("preview")}</p>
            <p className="whitespace-pre-line">{t("previewText", { text: text.trim() })}</p>
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
          <Button type="submit" disabled={working || !ready}>
            {working ? t("sending") : t("send")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
