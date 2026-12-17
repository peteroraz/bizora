"use client";

import {
  Badge,
  Button,
  Card,
  EmptyState,
  FormField,
  Input,
  PageHeader,
  SafeForm,
  Select,
  Skeleton,
  SubmitButton,
  Textarea,
} from "@bizora/ui";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../../lib/api";

type Category = {
  id: string;
  name: string;
  direction: "in" | "out" | "both";
  archived: boolean;
};
type Person = {
  id: string;
  name: string;
  phone: string | null;
  note: string | null;
};
type Book = {
  id: string;
  name: string;
  status: "active" | "archived";
  currency: string;
  type: string;
  totalMeaning: string;
  description: string | null;
  role: string;
  permissions: string[];
};
type Loaded = { book: Book; categories: Category[]; people: Person[] };

/** Sends a change and says what went wrong in the person's words, or null when it worked. */
async function send(
  path: string,
  method: string,
  body?: object,
): Promise<{ error: string | null; data: Record<string, unknown> | null }> {
  const response = await api(path, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  }).catch(() => null);
  const payload = await response?.json().catch(() => null);
  if (!response?.ok)
    return { error: payload?.error?.message ?? "", data: null };
  return { error: null, data: payload?.data ?? null };
}

/** One book (ADR-113): its details, categories and people. Writing money into it comes with MB2. */
export default function BookPage() {
  const t = useTranslations("me");
  const { id } = useParams<{ id: string }>();
  const [loaded, setLoaded] = useState<Loaded | null | "missing">(null);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/books/${id}`).catch(() => null);
    if (!response?.ok) {
      setLoaded("missing");
      return;
    }
    setLoaded((await response.json()).data);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loaded === null) return <Skeleton className="h-40 w-full" />;
  if (loaded === "missing") {
    return (
      <EmptyState
        title={t("book.notFoundTitle")}
        description={t("book.notFoundBody")}
        action={
          <Link href="/me" className="font-medium text-primary">
            {t("book.back")}
          </Link>
        }
      />
    );
  }

  const { book } = loaded;
  const can = (permission: string) => book.permissions.includes(permission);
  return (
    <>
      <Link
        href="/me"
        className="inline-flex items-center gap-1 text-sm font-medium text-primary"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("book.back")}
      </Link>
      <PageHeader
        title={book.name}
        description={`${t(`types.${book.type}`)} · ${book.currency} · ${t("book.you", { role: t(`roles.${book.role}`) })}`}
      />
      {book.status === "archived" ? (
        <p
          className="rounded-card border border-warning bg-warning-bg px-4 py-3 text-sm text-warning"
          role="status"
        >
          {t("book.archivedNote")}
        </p>
      ) : null}
      {book.description ? <p className="text-sm">{book.description}</p> : null}
      <Card className="space-y-1">
        <p className="text-sm font-medium">
          {t(`totals.${book.totalMeaning}`)}
        </p>
        <p className="text-sm text-muted">{t("book.recordsSoon")}</p>
      </Card>
      <Categories
        book={book}
        categories={loaded.categories}
        canAdd={can("book.record") && book.status === "active"}
        canManage={can("book.manage")}
        reload={load}
      />
      <People
        book={book}
        people={loaded.people}
        canEdit={can("book.record") && book.status === "active"}
        reload={load}
      />
      {can("book.manage") ? <BookSettings book={book} reload={load} /> : null}
    </>
  );
}

function Categories({
  book,
  categories,
  canAdd,
  canManage,
  reload,
}: {
  book: Book;
  categories: Category[];
  canAdd: boolean;
  canManage: boolean;
  reload: () => Promise<void>;
}) {
  const t = useTranslations("me");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  async function add(event: React.FormEvent<HTMLFormElement>) {
    const target = event.currentTarget;
    const form = new FormData(target);
    setPending(true);
    const result = await send(`/api/v1/books/${book.id}/categories`, "POST", {
      name: form.get("name"),
      direction: form.get("direction"),
    });
    setPending(false);
    setError(result.error === null ? null : result.error || t("book.failed"));
    if (result.error === null) {
      target.reset();
      await reload();
    }
  }

  async function change(
    category: Category,
    body: { name?: string; archived?: boolean },
  ) {
    const result = await send(
      `/api/v1/books/${book.id}/categories/${category.id}`,
      "PATCH",
      body,
    );
    setError(result.error === null ? null : result.error || t("book.failed"));
    if (result.error === null) {
      setRenaming(null);
      await reload();
    }
  }

  return (
    <section className="space-y-3" aria-labelledby="book-categories">
      <div>
        <h2 id="book-categories" className="text-lg font-semibold">
          {t("categories.title")}
        </h2>
        <p className="text-sm text-muted">{t("categories.lead")}</p>
      </div>
      <Card className="p-0">
        <ul className="divide-y divide-border" data-testid="book-categories">
          {categories.map((category) => (
            <li
              key={category.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
            >
              {renaming === category.id ? (
                <SafeForm
                  className="flex flex-1 flex-wrap items-center gap-2"
                  onSubmit={(event) =>
                    change(category, {
                      name: String(
                        new FormData(event.currentTarget).get("name") ?? "",
                      ),
                    })
                  }
                >
                  <Input
                    name="name"
                    defaultValue={category.name}
                    aria-label={t("categories.name")}
                    maxLength={60}
                    required
                    className="max-w-xs"
                  />
                  <SubmitButton size="sm" pendingLabel={t("book.saving")}>
                    {t("categories.save")}
                  </SubmitButton>
                  <Button
                    size="sm"
                    variant="ghost"
                    type="button"
                    onClick={() => setRenaming(null)}
                  >
                    {t("categories.cancel")}
                  </Button>
                </SafeForm>
              ) : (
                <>
                  <span
                    className={
                      category.archived
                        ? "text-sm text-muted line-through"
                        : "text-sm"
                    }
                  >
                    {category.name}{" "}
                    <span className="text-xs text-muted">
                      · {t(`categories.${category.direction}`)}
                    </span>
                  </span>
                  <span className="flex items-center gap-1">
                    {category.archived ? (
                      <Badge>{t("categories.hidden")}</Badge>
                    ) : null}
                    {canManage ? (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setRenaming(category.id)}
                          aria-label={`${t("categories.rename")}: ${category.name}`}
                        >
                          {t("categories.rename")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void change(category, {
                              archived: !category.archived,
                            })
                          }
                          aria-label={`${category.archived ? t("categories.show") : t("categories.hide")}: ${category.name}`}
                        >
                          {category.archived
                            ? t("categories.show")
                            : t("categories.hide")}
                        </Button>
                      </>
                    ) : null}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      </Card>
      {canAdd ? (
        <SafeForm
          className="flex flex-wrap items-end gap-2"
          pending={pending}
          onSubmit={add}
        >
          <div className="min-w-40 flex-1">
            <FormField id="category-name" label={t("categories.name")}>
              <Input
                id="category-name"
                name="name"
                maxLength={60}
                required
                autoComplete="off"
              />
            </FormField>
          </div>
          <FormField id="category-direction" label={t("categories.direction")}>
            <Select id="category-direction" name="direction" defaultValue="out">
              <option value="out">{t("categories.out")}</option>
              <option value="in">{t("categories.in")}</option>
              <option value="both">{t("categories.both")}</option>
            </Select>
          </FormField>
          <SubmitButton pending={pending} pendingLabel={t("book.saving")}>
            {t("categories.add")}
          </SubmitButton>
        </SafeForm>
      ) : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function People({
  book,
  people,
  canEdit,
  reload,
}: {
  book: Book;
  people: Person[];
  canEdit: boolean;
  reload: () => Promise<void>;
}) {
  const t = useTranslations("me");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const fields = (form: FormData) => {
    const value = (key: string) => String(form.get(key) ?? "").trim();
    return {
      name: value("name"),
      phone: value("phone") || undefined,
      note: value("note") || undefined,
    };
  };

  async function add(event: React.FormEvent<HTMLFormElement>) {
    const target = event.currentTarget;
    const body = fields(new FormData(target));
    setPending(true);
    const result = await send(`/api/v1/books/${book.id}/people`, "POST", body);
    setPending(false);
    setError(result.error === null ? null : result.error || t("book.failed"));
    setNotice(
      result.data?.sameName ? t("people.sameName", { name: body.name }) : null,
    );
    if (result.error === null) {
      target.reset();
      await reload();
    }
  }

  async function save(person: Person, form: FormData) {
    const body = fields(form);
    const result = await send(
      `/api/v1/books/${book.id}/people/${person.id}`,
      "PATCH",
      { name: body.name, phone: body.phone ?? "", note: body.note ?? "" },
    );
    setError(result.error === null ? null : result.error || t("book.failed"));
    if (result.error === null) {
      setEditing(null);
      await reload();
    }
  }

  return (
    <section className="space-y-3" aria-labelledby="book-people">
      <div>
        <h2 id="book-people" className="text-lg font-semibold">
          {t("people.title")}
        </h2>
        <p className="text-sm text-muted">{t("people.lead")}</p>
      </div>
      {people.length === 0 ? (
        <p className="text-sm text-muted">{t("people.empty")}</p>
      ) : null}
      {people.length > 0 ? (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="book-people">
            {people.map((person) => (
              <li key={person.id} className="px-4 py-2">
                {editing === person.id ? (
                  <SafeForm
                    className="grid gap-2 sm:grid-cols-3"
                    onSubmit={(event) =>
                      save(person, new FormData(event.currentTarget))
                    }
                  >
                    <Input
                      name="name"
                      defaultValue={person.name}
                      aria-label={t("people.name")}
                      maxLength={120}
                      required
                    />
                    <Input
                      name="phone"
                      defaultValue={person.phone ?? ""}
                      aria-label={t("people.phone")}
                      inputMode="tel"
                      maxLength={32}
                    />
                    <Input
                      name="note"
                      defaultValue={person.note ?? ""}
                      aria-label={t("people.note")}
                      maxLength={200}
                    />
                    <div className="flex gap-2 sm:col-span-3">
                      <SubmitButton size="sm" pendingLabel={t("book.saving")}>
                        {t("people.save")}
                      </SubmitButton>
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        onClick={() => setEditing(null)}
                      >
                        {t("people.cancel")}
                      </Button>
                    </div>
                  </SafeForm>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">
                        {person.name}
                      </span>
                      {person.phone || person.note ? (
                        <span className="block truncate text-xs text-muted">
                          {[person.phone, person.note]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      ) : null}
                    </span>
                    {canEdit ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing(person.id)}
                        aria-label={`${t("people.edit")}: ${person.name}`}
                      >
                        {t("people.edit")}
                      </Button>
                    ) : null}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {canEdit ? (
        <SafeForm
          className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          pending={pending}
          onSubmit={add}
        >
          <FormField id="person-name" label={t("people.name")}>
            <Input
              id="person-name"
              name="name"
              maxLength={120}
              required
              autoComplete="off"
            />
          </FormField>
          <FormField id="person-phone" label={t("people.phone")}>
            <Input
              id="person-phone"
              name="phone"
              inputMode="tel"
              maxLength={32}
              autoComplete="off"
            />
          </FormField>
          <SubmitButton pending={pending} pendingLabel={t("book.saving")}>
            {t("people.add")}
          </SubmitButton>
        </SafeForm>
      ) : null}
      {notice ? (
        <p className="text-sm text-muted" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function BookSettings({
  book,
  reload,
}: {
  book: Book;
  reload: () => Promise<void>;
}) {
  const t = useTranslations("me");
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    setPending(true);
    const description = String(form.get("description") ?? "").trim();
    const result = await send(`/api/v1/books/${book.id}`, "PATCH", {
      name: form.get("name"),
      description: description || null,
    });
    setPending(false);
    setMessage(
      result.error === null
        ? { tone: "ok", text: t("book.saved") }
        : { tone: "error", text: result.error || t("book.failed") },
    );
    if (result.error === null) await reload();
  }

  async function act(path: "archive" | "restore" | "delete") {
    const result = await send(`/api/v1/books/${book.id}/${path}`, "POST");
    setConfirming(false);
    if (result.error !== null) {
      setMessage({ tone: "error", text: result.error || t("book.failed") });
      return;
    }
    if (path === "restore") await reload();
    else router.push("/me");
  }

  return (
    <section className="space-y-3" aria-labelledby="book-settings">
      <h2 id="book-settings" className="text-lg font-semibold">
        {t("book.details")}
      </h2>
      <Card className="space-y-4">
        <SafeForm className="space-y-3" pending={pending} onSubmit={save}>
          <FormField id="book-rename" label={t("book.name")}>
            <Input
              id="book-rename"
              name="name"
              defaultValue={book.name}
              maxLength={120}
              required
            />
          </FormField>
          <FormField id="book-note" label={t("book.description")}>
            <Textarea
              id="book-note"
              name="description"
              defaultValue={book.description ?? ""}
              maxLength={300}
              rows={2}
            />
          </FormField>
          <SubmitButton pending={pending} pendingLabel={t("book.saving")}>
            {t("book.save")}
          </SubmitButton>
        </SafeForm>
        {message ? (
          <p
            className={
              message.tone === "ok"
                ? "text-sm text-success"
                : "text-sm text-danger"
            }
            role={message.tone === "ok" ? "status" : "alert"}
          >
            {message.text}
          </p>
        ) : null}
        <div className="space-y-2 border-t border-border pt-4">
          {book.status === "archived" ? (
            <Button variant="secondary" onClick={() => void act("restore")}>
              {t("book.restore")}
            </Button>
          ) : (
            <>
              <p className="text-sm text-muted">{t("book.archiveBody")}</p>
              <Button variant="secondary" onClick={() => void act("archive")}>
                {t("book.archive")}
              </Button>
            </>
          )}
        </div>
        <div className="space-y-2 border-t border-border pt-4">
          <p className="text-sm text-muted">{t("book.deleteBody")}</p>
          {confirming ? (
            <div
              className="space-y-2"
              role="group"
              aria-label={t("book.delete")}
            >
              <p className="text-sm font-medium">
                {t("book.deleteConfirm", { name: book.name })}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" onClick={() => void act("delete")}>
                  {t("book.deleteYes")}
                </Button>
                <Button variant="ghost" onClick={() => setConfirming(false)}>
                  {t("book.deleteNo")}
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="outline" onClick={() => setConfirming(true)}>
              {t("book.delete")}
            </Button>
          )}
        </div>
      </Card>
    </section>
  );
}
