"use client";

import { isHigherPrivilege, Permission, type Role, type StaffLoginCredentials } from "@bizora/contracts";
import { Button, Card, FormField, SafeForm, Select, SubmitButton } from "@bizora/ui";
import { fitPicture } from "@bizora/ui/picture";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { can } from "../lib/access";
import { useAccess, usePlace } from "../lib/access-context";
import { checkTypedPhone, PhoneInput } from "./phone-input";
import { PERSON_ROLES, ShopSelect, shopValue } from "./staff-people";
import { NameInput } from "./typing";

type Branch = { id: string; name: string; createdAt?: string };
type Waiting = { id: string; kind: "create" | "reset"; membershipId: string; name: string; username: string; role: string; requestedBy: string | null; createdAt: string };

/** A photo small enough to keep: 256 pixels a side, under 150 KB. */
const PHOTO_FIT = { maxSide: 256, maxBytes: 150 * 1024 };

/**
 * What to send to the new staff member, shown once: the username, the temporary password and a WhatsApp button
 * with both and the sign-in link (ADR-122). A manager's login or reset works only once approved, and says so.
 */
export function LoginCredentials({ login, name, onDone }: { login: StaffLoginCredentials; name: string; onDone: () => void }) {
  const t = useTranslations("staff.logins");
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3 rounded-control border border-success bg-success-bg p-3" data-testid="staff-login-credentials" role="status">
      <p className="font-medium">{login.waitingForApproval ? t("sentForApproval", { name }) : t("ready", { name })}</p>
      <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-muted">{t("username")}</dt>
        <dd className="min-w-0 break-all font-mono text-base" data-testid="staff-login-username">
          {login.username}
        </dd>
        <dt className="text-muted">{t("temporaryPassword")}</dt>
        <dd className="font-mono text-base" data-testid="staff-login-password">
          {login.temporaryPassword}
        </dd>
      </dl>
      <p className="text-xs text-muted">{login.waitingForApproval ? t("waitingNote") : t("onceNote")}</p>
      <div className="grid gap-2 sm:flex sm:flex-wrap">
        <a className="inline-flex min-h-11 items-center justify-center rounded-control bg-primary px-4 text-sm font-medium text-primary-foreground" href={login.whatsAppHref} target="_blank" rel="noopener noreferrer" data-testid="staff-login-whatsapp">
          {t("sendWhatsApp")}
        </a>
        <Button
          type="button"
          variant="outline"
          className="w-full justify-center sm:w-auto"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(`${t("copyText", { username: login.username, password: login.temporaryPassword })}\n${login.link}`)
              .then(() => setCopied(true))
              .catch(() => undefined);
          }}
        >
          {copied ? t("copied") : t("copy")}
        </Button>
        <Button type="button" variant="ghost" className="w-full justify-center sm:w-auto" onClick={onDone}>
          {t("done")}
        </Button>
      </div>
    </div>
  );
}

/** Add someone with no email: a short form, then the username and temporary password to send (ADR-122). */
export function AddStaffLogin({ branches, onChanged }: { branches: Branch[]; onChanged: (message: string) => Promise<void> | void }) {
  const t = useTranslations("staff.logins");
  const roles = useTranslations("roles");
  const access = useAccess();
  const place = usePlace();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ login: StaffLoginCredentials; name: string } | null>(null);
  const [photo, setPhoto] = useState<{ mimeType: "image/jpeg" | "image/png" | "image/webp"; data: string; preview: string } | null>(null);
  const approves = can(access, Permission.USERS_MANAGE);
  const jobs = PERSON_ROLES.filter((role) => !access.role || !isHigherPrivilege(role as Role, access.role as Role));

  async function choosePhoto(file: File | undefined) {
    setError(null);
    if (!file) return setPhoto(null);
    const fitted = await fitPicture(file, PHOTO_FIT);
    if ("problem" in fitted) return setError(t("photoProblem"));
    setPhoto({ mimeType: "image/jpeg", data: fitted.dataBase64, preview: `data:image/jpeg;base64,${fitted.dataBase64}` });
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const data = new FormData(form);
    setError(null);
    const checked = await checkTypedPhone(String(data.get("phone") ?? "").trim(), place.country);
    if (!checked?.ok) {
      setError(t("phoneCheck"));
      return;
    }
    setPending(true);
    const firstName = String(data.get("firstName") ?? "").trim();
    const response = await api("/api/v1/staff-logins", {
      method: "POST",
      body: JSON.stringify({
        firstName,
        surname: String(data.get("surname") ?? "").trim(),
        phoneE164: checked.e164,
        role: data.get("role"),
        branchId: shopValue(data.get("branchId")) ?? null,
        ...(photo ? { photo: { mimeType: photo.mimeType, data: photo.data } } : {}),
      }),
    }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setPending(false);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("failed"));
      return;
    }
    setMade({ login: payload.data.login as StaffLoginCredentials, name: firstName });
    form.reset();
    setPhoto(null);
    await onChanged(payload.data.login.waitingForApproval ? t("addedWaiting", { name: firstName }) : t("added", { name: firstName }));
  }

  return (
    <Card className="space-y-4" data-testid="staff-login-add">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t("addTitle")}</h2>
        <p className="text-sm text-muted">{approves ? t("addLead") : t("addLeadManager")}</p>
      </div>
      {made ? <LoginCredentials login={made.login} name={made.name} onDone={() => setMade(null)} /> : null}
      <SafeForm className="grid gap-3 sm:grid-cols-2" pending={pending} onSubmit={add}>
        <FormField id="login-first" label={t("firstName")}>
          <NameInput id="login-first" name="firstName" autoComplete="off" required maxLength={60} />
        </FormField>
        <FormField id="login-surname" label={t("surname")}>
          <NameInput id="login-surname" name="surname" autoComplete="off" required maxLength={60} />
        </FormField>
        <FormField id="login-phone" label={t("phone")} hint={t("phoneHint")}>
          <PhoneInput id="login-phone" name="phone" country={place.country} autoComplete="off" required />
        </FormField>
        <FormField id="login-role" label={t("role")}>
          <Select id="login-role" name="role" defaultValue="CASHIER">
            {jobs.map((role) => (
              <option key={role} value={role}>
                {roles(role)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="login-shop" label={t("shop")}>
          <ShopSelect id="login-shop" name="branchId" branches={branches} allowAll={!access.membershipBranchId} />
        </FormField>
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("photo")}</p>
          <div className="flex items-center gap-3">
            {photo ? <img src={photo.preview} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover" /> : null}
            <label className="relative inline-flex min-h-11 cursor-pointer items-center justify-center rounded-control border border-border px-4 text-sm font-medium">
              {photo ? t("photoChange") : t("photoChoose")}
              <input type="file" accept="image/*" className="sr-only" onChange={(event) => void choosePhoto(event.target.files?.[0])} data-testid="staff-login-photo" />
            </label>
          </div>
          <p className="text-xs text-muted">{t("photoHint")}</p>
        </div>
        {error ? (
          <p className="text-sm text-danger sm:col-span-2" role="alert">
            {error}
          </p>
        ) : null}
        <div className="sm:col-span-2">
          <SubmitButton pending={pending} pendingLabel={t("adding")} className="w-full sm:w-auto">
            {approves ? t("add") : t("askToAdd")}
          </SubmitButton>
        </div>
      </SafeForm>
    </Card>
  );
}

/** A new temporary password for someone who forgot theirs; a manager's waits for approval (ADR-122). */
export function ResetLogin({ membershipId, name, onChanged }: { membershipId: string; name: string; onChanged: (message: string) => Promise<void> | void }) {
  const t = useTranslations("staff.logins");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<StaffLoginCredentials | null>(null);
  async function reset() {
    if (!window.confirm(t("resetConfirm", { name }))) return;
    setPending(true);
    setError(null);
    const response = await api(`/api/v1/staff-logins/${membershipId}/reset`, { method: "POST" }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setPending(false);
    if (!response?.ok) return setError(payload?.error?.message ?? t("failed"));
    setMade(payload.data.login as StaffLoginCredentials);
    await onChanged(payload.data.login.waitingForApproval ? t("resetWaiting", { name }) : t("resetDone", { name }));
  }
  return (
    <div className="w-full space-y-2">
      {made ? (
        <LoginCredentials login={made} name={name} onDone={() => setMade(null)} />
      ) : (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => void reset()} data-testid="staff-login-reset">
          {t("reset")}
        </Button>
      )}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Whether this person may give `name` a new temporary password: never someone at or above a manager's own job. */
export function mayResetLogin(access: ReturnType<typeof useAccess>, role: string) {
  if (!can(access, Permission.USERS_MANAGE) && !can(access, Permission.STAFF_MANAGE)) return false;
  if (!access.role) return false;
  if (isHigherPrivilege(role as Role, access.role as Role)) return false;
  return can(access, Permission.USERS_MANAGE) || role !== access.role;
}

/** A manager's new logins and password resets, for the owner or an administrator to approve or refuse (ADR-122). */
export function WaitingLogins({ refreshKey, onChanged }: { refreshKey: number; onChanged: (message: string) => Promise<void> | void }) {
  const t = useTranslations("staff.logins");
  const roles = useTranslations("roles");
  const [items, setItems] = useState<Waiting[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api("/api/v1/staff-logins/requests")
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => setItems((payload?.data?.items as Waiting[] | undefined) ?? []))
      .catch(() => undefined);
  }, [refreshKey]);

  async function decide(item: Waiting, decision: "approve" | "refuse") {
    setPending(item.id);
    setError(null);
    const response = await api(`/api/v1/staff-logins/requests/${item.id}/${decision}`, { method: "POST" }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setPending(null);
    if (!response?.ok) return setError(payload?.error?.message ?? t("failed"));
    setItems((all) => all.filter((one) => one.id !== item.id));
    await onChanged(t(decision === "approve" ? "approved" : "refused", { name: item.name }));
  }

  if (items.length === 0) return null;
  return (
    <Card className="space-y-3 border-warning" data-testid="staff-login-waiting">
      <h2 className="text-lg font-semibold">{t("waitingTitle")}</h2>
      <ul className="divide-y divide-border">
        {items.map((item) => (
          <li key={item.id} className="space-y-2 py-3" data-testid="staff-login-request">
            <p className="font-medium">{item.kind === "create" ? t("askedCreate", { name: item.name, role: roles(item.role) }) : t("askedReset", { name: item.name })}</p>
            <p className="break-all text-sm text-muted">
              {item.username} · {t("askedBy", { name: item.requestedBy ?? "" })}
            </p>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Button size="sm" className="w-full justify-center sm:w-auto" disabled={pending !== null} onClick={() => void decide(item, "approve")} data-testid="staff-login-approve">
                {t("approve")}
              </Button>
              <Button size="sm" variant="outline" className="w-full justify-center sm:w-auto" disabled={pending !== null} onClick={() => void decide(item, "refuse")}>
                {t("refuse")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

