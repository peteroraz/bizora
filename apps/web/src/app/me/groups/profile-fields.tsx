"use client";

import type { GroupLabel } from "@bizora/contracts";
import { FormField, Input, Textarea } from "@bizora/ui";
import { useTranslations } from "next-intl";
import type { Group } from "./group-data";

/** The group's profile (section 1.4), as typed: a registration number only for registered groups. */
export function ProfileFields({ label, defaults }: { label: GroupLabel; defaults?: Partial<Group> }) {
  const t = useTranslations("me.groups.form");
  return (
    <fieldset className="space-y-4">
      <legend className="text-lg font-semibold">{t("profileTitle")}</legend>
      <FormField id="group-description" label={t("description")}>
        <Textarea id="group-description" name="description" maxLength={300} rows={2} defaultValue={defaults?.description ?? ""} />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="group-state" label={t("state")}>
          <Input id="group-state" name="state" maxLength={60} autoComplete="off" defaultValue={defaults?.state ?? ""} />
        </FormField>
        <FormField id="group-area" label={t("area")} hint={t("areaHint")}>
          <Input id="group-area" name="area" maxLength={120} autoComplete="off" defaultValue={defaults?.area ?? ""} />
        </FormField>
        <FormField id="group-contact-name" label={t("contactName")}>
          <Input id="group-contact-name" name="contactName" maxLength={120} autoComplete="off" defaultValue={defaults?.contactName ?? ""} />
        </FormField>
        <FormField id="group-contact-phone" label={t("contactPhone")}>
          <Input id="group-contact-phone" name="contactPhone" type="tel" inputMode="tel" maxLength={20} autoComplete="off" defaultValue={defaults?.contactPhone ?? ""} />
        </FormField>
        {label === "cooperative" || defaults?.registrationNo ? (
          <FormField id="group-registration" label={t("registrationNo")}>
            <Input id="group-registration" name="registrationNo" maxLength={60} autoComplete="off" defaultValue={defaults?.registrationNo ?? ""} />
          </FormField>
        ) : null}
      </div>
    </fieldset>
  );
}

/** The profile as the API takes it: empty boxes clear the field. */
export function readProfile(form: FormData) {
  const value = (name: string) => {
    if (!form.has(name)) return undefined;
    const text = String(form.get(name) ?? "").trim();
    return text || null;
  };
  return Object.fromEntries(
    Object.entries({ description: value("description"), state: value("state"), area: value("area"), contactName: value("contactName"), contactPhone: value("contactPhone"), registrationNo: value("registrationNo") }).filter(([, entry]) => entry !== undefined),
  );
}
