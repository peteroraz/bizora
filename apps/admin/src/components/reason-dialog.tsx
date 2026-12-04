"use client";

import { Button, Dialog, FormField, Textarea, useToast } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { AdminApiError } from "@/lib/admin-api";

/** An error whose message is written for staff (e.g. "Type the amount"), shown as is in the dialog. */
export class ShownError extends Error {}

/**
 * Every support action asks why. The reason goes into the staff log and the business's own log (ADR-037).
 */
export function ReasonDialog({
  title,
  description,
  done,
  trigger,
  onConfirm,
  danger = false,
  children,
  textLabel,
  textHint,
  textOptional = false,
}: {
  title: string;
  description: string;
  done: string;
  trigger: ReactNode;
  onConfirm: (reason: string) => Promise<void>;
  danger?: boolean;
  children?: ReactNode;
  /** For a text that is not a reason (a message to the owner), and that may be left empty. */
  textLabel?: string;
  textHint?: string;
  textOptional?: boolean;
}) {
  const t = useTranslations("reason");
  const errors = useTranslations("errors");
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  async function confirm() {
    setWorking(true);
    setProblem(null);
    try {
      await onConfirm(reason.trim());
      toast.push(done, "success");
      setOpen(false);
      setReason("");
    } catch (error) {
      if (error instanceof AdminApiError) {
        // A fresh sign-in or a second person (ADR-071) is something the staff member can act on, so say it plainly.
        const actionable = error.code === "SIGN_IN_AGAIN" || error.code === "SECOND_PERSON_NEEDED";
        setProblem(error.fields.find((field) => field.field === "reason")?.message ?? (error.status === 403 && !actionable ? errors("notAllowed") : error.message || errors("generic")));
      } else {
        setProblem(error instanceof ShownError ? error.message : errors("generic"));
      }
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
      title={title}
      description={description}
      trigger={trigger}
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void confirm();
        }}
      >
        {children}
        <FormField id="admin-reason" label={textLabel ?? t("label")} hint={textHint ?? t("hint")} {...(problem ? { error: problem } : {})}>
          <Textarea
            id="admin-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={textOptional ? undefined : t("placeholder")}
            maxLength={500}
            aria-invalid={problem ? true : undefined}
            required={!textOptional}
            minLength={textOptional ? undefined : 5}
          />
        </FormField>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} disabled={working || (!textOptional && reason.trim().length < 5)}>
            {working ? t("working") : t("confirm")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
