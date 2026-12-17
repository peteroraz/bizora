"use client";

import { BOOK_CURRENCIES, BOOK_TYPES } from "@bizora/contracts";
import {
  buttonVariants,
  Card,
  FormField,
  Input,
  PageHeader,
  SafeForm,
  Select,
  SubmitButton,
  Textarea,
} from "@bizora/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "../../../../lib/api";
import { useMe } from "../../me-context";

/** Start a book (ADR-113). The usual categories for its kind are added by the API. */
export default function NewBookPage() {
  const t = useTranslations("me");
  const me = useMe();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const on = me.features.my_books;
  useEffect(() => {
    if (!on) router.replace("/me");
  }, [on, router]);
  if (!on) return null;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const description = String(form.get("description") ?? "").trim();
    const response = await api("/api/v1/books", {
      method: "POST",
      body: JSON.stringify({
        name: form.get("name"),
        type: form.get("type"),
        currency: form.get("currency"),
        timeZone:
          Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos",
        ...(description ? { description } : {}),
      }),
    }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) {
      setPending(false);
      setError(payload?.error?.message ?? t("new.failed"));
      return;
    }
    router.push(`/me/spaces/${payload.data.book.id}`);
  }

  return (
    <>
      <PageHeader title={t("new.title")} />
      <Card>
        <SafeForm className="space-y-4" pending={pending} onSubmit={onSubmit}>
          <FormField id="book-name" label={t("new.name")}>
            <Input
              id="book-name"
              name="name"
              maxLength={120}
              required
              autoComplete="off"
            />
          </FormField>
          <FormField
            id="book-type"
            label={t("new.type")}
            hint={t("new.categoriesNote")}
          >
            <Select id="book-type" name="type" defaultValue="household_budget">
              {BOOK_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`types.${type}`)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="book-currency" label={t("new.currency")}>
            <Select id="book-currency" name="currency" defaultValue="NGN">
              {BOOK_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="book-description" label={t("new.description")}>
            <Textarea
              id="book-description"
              name="description"
              maxLength={300}
              rows={2}
            />
          </FormField>
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={pending} pendingLabel={t("new.pending")}>
              {t("new.submit")}
            </SubmitButton>
            <Link href="/me" className={buttonVariants({ variant: "ghost" })}>
              {t("new.cancel")}
            </Link>
          </div>
        </SafeForm>
      </Card>
    </>
  );
}
