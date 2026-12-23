"use client";

import { isHigherPrivilege, Permission, STAFF_ROLES, type Role } from "@bizora/contracts";
import { Badge, Button, Card, Dialog, FormField, SafeForm, Select, SubmitButton, Switch, Textarea } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { useAccess, usePlace } from "../lib/access-context";
import { can } from "../lib/access";
import { api } from "../lib/api";
import { checkTypedPhone, PhoneInput } from "./phone-input";
import { EmailInput } from "./typing";

/** Jobs a person can be given from the Staff page. The owner is never one of them. */
export const PERSON_ROLES = ["ADMINISTRATOR", "MANAGER", "SALES", "CASHIER", "INVENTORY", "ACCOUNTANT", "EMPLOYEE", "AUDITOR"] as const;

/** Owners and managers always get storefront enquiries (ADR-080). */
const ALWAYS_ENQUIRIES = ["OWNER", "MANAGER"];

export type Person = {
  membershipId: string;
  displayName: string | null;
  email: string | null;
  kind: "person" | "staff" | "username";
  /** ADR-122: staff with no email sign in with this, like ada@vigofoods. */
  username?: string | null;
  /** ADR-122: they have not yet replaced their temporary password. */
  firstSignInWaiting?: boolean;
  hasPhoto?: boolean;
  role: string;
  branchId: string | null;
  defaultBranchId: string | null;
  status: string;
  /** ADR-080: gets storefront enquiries (owners and managers always do). */
  receivesEnquiries?: boolean;
};
export type Invitation = { id: string; email: string | null; phoneE164: string | null; role: string; status: string; branchId: string | null };
type Branch = { id: string; name: string; createdAt?: string };

/** Shops oldest first, so the first in the list is the business's first shop, as the server picks it (ADR-077). */
export const firstShopFirst = <T extends Branch>(branches: T[]) => [...branches].sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));

/** "All shops" plus each shop, with the first shop chosen unless told otherwise (ADR-077). */
function ShopSelect({ id, name, branches, allowAll }: { id: string; name: string; branches: Branch[]; allowAll: boolean }) {
  const t = useTranslations("staff");
  const ordered = firstShopFirst(branches);
  // Shops arrive after the form: start again on the first shop once they do.
  return (
    <Select key={ordered.map((branch) => branch.id).join(",")} id={id} name={name} defaultValue={ordered[0]?.id ?? "all"}>
      {ordered.map((branch) => (
        <option key={branch.id} value={branch.id}>
          {branch.name}
        </option>
      ))}
      {allowAll ? <option value="all">{t("allShops")}</option> : null}
    </Select>
  );
}

const shopValue = (value: FormDataEntryValue | string | null) => (value === "all" ? null : value ? String(value) : undefined);

/** Everyone who works here: people who sign in with their own email, and staff with a PIN, in one list. */
export function PeopleList({
  people,
  branches,
  pinActions,
  loginActions,
  onChanged,
}: {
  people: Person[];
  branches: Branch[];
  /** Reset PIN for PIN staff, from the Staff page. */
  pinActions?: (membershipId: string) => React.ReactNode;
  /** A new temporary password for staff who sign in with a username (ADR-122). */
  loginActions?: (person: Person) => React.ReactNode;
  onChanged: (message: string) => Promise<void> | void;
}) {
  const t = useTranslations("staff");
  const roles = useTranslations("roles");
  const access = useAccess();
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const shopName = (id: string | null) => (id ? (branches.find((branch) => branch.id === id)?.name ?? "") : t("allShops"));
  const keptToShop = access.membershipBranchId ?? null;

  function canChange(person: Person) {
    if (person.role === "OWNER" || person.membershipId === access.owner?.membershipId) return false;
    if (!can(access, person.kind === "staff" ? Permission.STAFF_MANAGE : Permission.USERS_MANAGE)) return false;
    if (access.role && isHigherPrivilege(person.role as Role, access.role as Role)) return false;
    return !keptToShop || person.branchId === keptToShop;
  }

  async function save(person: Person, event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    setError(null);
    setPending(true);
    const response = await api(`/api/v1/memberships/${person.membershipId}`, {
      method: "PATCH",
      body: JSON.stringify({ role: String(data.get("role")), branchId: shopValue(data.get("branchId")) ?? null }),
    }).catch(() => null);
    setPending(false);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("actionFailed"));
      return;
    }
    setEditing(null);
    await onChanged(t("changed", { name: person.displayName ?? person.email ?? "" }));
  }

  async function setEnquiries(person: Person, receivesEnquiries: boolean) {
    setError(null);
    const response = await api(`/api/v1/memberships/${person.membershipId}`, { method: "PATCH", body: JSON.stringify({ receivesEnquiries }) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) return setError(payload?.error?.message ?? t("actionFailed"));
    const name = person.displayName ?? person.email ?? "";
    await onChanged(receivesEnquiries ? t("receivesEnquiriesOn", { name }) : t("receivesEnquiriesOff", { name }));
  }

  async function setDefaultShop(person: Person, branchId: string | null) {
    const response = await api(`/api/v1/memberships/${person.membershipId}/default-shop`, { method: "PUT", body: JSON.stringify({ branchId }) }).catch(() => null);
    if (response?.ok) await onChanged(t("opensInSaved", { name: person.displayName ?? person.email ?? "" }));
  }

  const jobs = (person: Person) =>
    (person.kind === "staff" ? STAFF_ROLES : PERSON_ROLES).filter((role) => !access.role || !isHigherPrivilege(role as Role, access.role as Role));

  return (
    <ul className="divide-y divide-border" data-testid="staff-people">
      {people.map((person) => (
        <li key={person.membershipId} className="space-y-3 py-3" data-testid="staff-person">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex w-full min-w-0 items-center gap-3 sm:w-auto sm:flex-1">
              {person.hasPhoto ? (
                <img src={`/api/v1/staff-logins/${person.membershipId}/photo`} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" data-testid="staff-photo" />
              ) : null}
              <div className="min-w-0">
                <p className="font-medium">{person.displayName ?? person.email}</p>
                <p className="text-sm text-muted">
                  {roles(person.role)} · {shopName(person.branchId)}
                </p>
                <p className="break-all text-xs text-muted">{person.kind === "staff" ? t("kindPin") : person.kind === "username" ? t("kindUsername", { username: person.username ?? "" }) : (person.email ?? "")}</p>
              </div>
            </div>
            {person.status === "PENDING" ? (
              <Badge tone="warning" data-testid="staff-waiting">
                {t("waitingBadge")}
              </Badge>
            ) : person.status !== "ACTIVE" ? (
              <Badge tone="warning" data-testid="staff-suspended">
                {t("suspendedBadge")}
              </Badge>
            ) : person.firstSignInWaiting ? (
              <Badge data-testid="staff-not-signed-in">{t("notSignedInBadge")}</Badge>
            ) : null}
            {canChange(person) && editing !== person.membershipId && person.status === "ACTIVE" ? (
              <Button size="sm" variant="outline" onClick={() => setEditing(person.membershipId)}>
                {t("change")}
              </Button>
            ) : null}
            {person.kind === "staff" ? pinActions?.(person.membershipId) : null}
            {person.kind === "username" && person.status === "ACTIVE" ? loginActions?.(person) : null}
            {canChange(person) && person.status !== "PENDING" ? <StatusActions person={person} onChanged={onChanged} /> : null}
          </div>
          {person.kind === "person" && !person.branchId && branches.length > 1 && can(access, Permission.USERS_MANAGE) ? (
            // The shop Bukzora opens in for someone who works in all shops (ADR-032).
            <label className="flex flex-wrap items-center gap-2 text-sm text-muted">
              {t("opensIn")}
              <Select
                className="w-auto"
                aria-label={t("opensInLabel", { name: person.displayName ?? person.email ?? "" })}
                value={person.defaultBranchId ?? ""}
                onChange={(event) => void setDefaultShop(person, event.target.value || null)}
              >
                <option value="">{t("allShops")}</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          {person.kind === "person" && !ALWAYS_ENQUIRIES.includes(person.role) && (canChange(person) || person.receivesEnquiries) ? (
            // ADR-080: storefront enquiries go to owners and managers, and to the people chosen here.
            <Switch
              label={t("receivesEnquiries")}
              checked={person.receivesEnquiries === true}
              disabled={!canChange(person)}
              onCheckedChange={(value) => void setEnquiries(person, value)}
            />
          ) : null}
          {editing === person.membershipId ? (
            <SafeForm className="grid gap-3 rounded-control border border-border p-3 sm:grid-cols-2" pending={pending} onSubmit={(event) => save(person, event)}>
              <p className="font-medium sm:col-span-2">{t("changeTitle", { name: person.displayName ?? person.email ?? "" })}</p>
              <FormField id={`job-${person.membershipId}`} label={t("role")}>
                <Select id={`job-${person.membershipId}`} name="role" defaultValue={person.role}>
                  {jobs(person).map((role) => (
                    <option key={role} value={role}>
                      {roles(role)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField id={`shop-${person.membershipId}`} label={t("shop")}>
                <Select id={`shop-${person.membershipId}`} name="branchId" defaultValue={person.branchId ?? "all"}>
                  {(keptToShop ? branches.filter((branch) => branch.id === keptToShop) : branches).map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                  {keptToShop ? null : <option value="all">{t("allShops")}</option>}
                </Select>
              </FormField>
              <p className="text-xs text-muted sm:col-span-2">{t("changeNote")}</p>
              {error ? (
                <p className="text-sm text-danger sm:col-span-2" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="flex gap-2 sm:col-span-2">
                <SubmitButton pending={pending} pendingLabel={t("saving")}>
                  {t("saveChange")}
                </SubmitButton>
                <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                  {t("cancel")}
                </Button>
              </div>
            </SafeForm>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * ADR-098: suspend someone (they cannot sign in until switched back on) or remove them (they leave the business).
 * Each asks first, says what happens, and takes an optional reason for the activity log.
 */
function StatusActions({ person, onChanged }: { person: Person; onChanged: (message: string) => Promise<void> | void }) {
  const t = useTranslations("staff");
  const [asking, setAsking] = useState<"suspend" | "remove" | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const name = person.displayName ?? person.email ?? "";
  const pin = person.kind === "staff";

  async function run(action: "suspend" | "reactivate" | "remove") {
    setError(null);
    setPending(true);
    const response = await api(`/api/v1/memberships/${person.membershipId}/${action}`, {
      method: "POST",
      body: JSON.stringify(reason.trim() ? { reason: reason.trim() } : {}),
    }).catch(() => null);
    setPending(false);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("actionFailed"));
      return;
    }
    setAsking(null);
    setReason("");
    await onChanged(action === "suspend" ? t("suspended", { name }) : action === "reactivate" ? t("switchedOn", { name }) : t("removed", { name }));
  }

  const dialog = (action: "suspend" | "remove") => (
    <Dialog
      open={asking === action}
      onOpenChange={(open) => {
        setAsking(open ? action : null);
        setError(null);
      }}
      title={action === "suspend" ? t("suspendTitle", { name }) : t("removeTitle", { name })}
      description={action === "suspend" ? t("suspendLead") : pin ? t("removeLeadPin") : t("removeLead")}
      trigger={
        <Button size="sm" variant="ghost" className={action === "remove" ? "text-danger" : undefined} data-testid={`staff-${action}`}>
          {action === "suspend" ? t("suspend") : t("remove")}
        </Button>
      }
    >
      <div className="space-y-3">
        <FormField id={`reason-${action}-${person.membershipId}`} label={t("statusReason")} hint={t("statusReasonHint")}>
          <Textarea id={`reason-${action}-${person.membershipId}`} rows={2} maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
        </FormField>
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setAsking(null)}>
            {t("cancel")}
          </Button>
          <Button type="button" variant={action === "remove" ? "danger" : "primary"} disabled={pending} onClick={() => void run(action)} data-testid={`staff-${action}-confirm`}>
            {action === "suspend" ? t("suspendConfirm") : t("removeConfirm")}
          </Button>
        </div>
      </div>
    </Dialog>
  );

  return (
    <>
      {person.status === "ACTIVE" ? (
        dialog("suspend")
      ) : (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => void run("reactivate")} data-testid="staff-reactivate">
          {t("switchOn")}
        </Button>
      )}
      {dialog("remove")}
      {error && asking === null ? (
        <p className="w-full text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** Invite someone who will sign in on their own phone: by email, or by WhatsApp from the owner's own WhatsApp. */
export function InviteStaff({ branches, invitations, onChanged }: { branches: Branch[]; invitations: Invitation[]; onChanged: (message: string) => Promise<void> | void }) {
  const t = useTranslations("staff");
  const roles = useTranslations("roles");
  const access = useAccess();
  const place = usePlace();
  const [by, setBy] = useState<"email" | "whatsapp">("email");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [whatsApp, setWhatsApp] = useState<string | null>(null);
  const keptToShop = access.membershipBranchId ?? null;
  const shops = keptToShop ? branches.filter((branch) => branch.id === keptToShop) : branches;
  const jobs = PERSON_ROLES.filter((role) => !access.role || !isHigherPrivilege(role as Role, access.role as Role));
  const shopName = (id: string | null) => (id ? (branches.find((branch) => branch.id === id)?.name ?? "") : t("allShops"));

  async function invite(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const data = new FormData(form);
    setError(null);
    setWhatsApp(null);
    let contact: Record<string, string>;
    if (by === "email") {
      contact = { email: String(data.get("email") ?? "").trim() };
    } else {
      const checked = await checkTypedPhone(String(data.get("phone") ?? "").trim(), place.country);
      if (!checked?.ok) {
        setError(t("whatsAppCheck"));
        return;
      }
      contact = { phoneE164: checked.e164 };
    }
    setPending(true);
    const response = await api("/api/v1/invitations", {
      method: "POST",
      body: JSON.stringify({ ...contact, role: String(data.get("role")), branchId: shopValue(data.get("branchId")) ?? null, receivesEnquiries: data.get("receivesEnquiries") === "on" }),
    }).catch(() => null);
    setPending(false);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("inviteFailed"));
      return;
    }
    form.reset();
    const href = payload?.data?.invitation?.whatsApp?.href as string | undefined;
    if (href) setWhatsApp(href);
    await onChanged(href ? t("invitedWhatsApp") : t("invitedEmail"));
  }

  async function act(invitation: Invitation, action: "resend" | "revoke") {
    const response = await api(`/api/v1/invitations/${invitation.id}/${action}`, { method: "POST" }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("actionFailed"));
      return;
    }
    const href = payload?.data?.invitation?.whatsApp?.href as string | undefined;
    setWhatsApp(action === "resend" && href ? href : null);
    await onChanged(action === "revoke" ? t("inviteRevoked") : href ? t("invitedWhatsApp") : t("inviteResent"));
  }

  const open = invitations.filter((invitation) => invitation.status === "PENDING");
  return (
    <Card className="space-y-4" data-testid="staff-invite">
      <div>
        <h2 className="text-lg font-semibold">{t("inviteTitle")}</h2>
        <p className="text-sm text-muted">{t("inviteLead")}</p>
      </div>
      <div className="flex gap-2" role="radiogroup" aria-label={t("inviteBy")}>
        {(["email", "whatsapp"] as const).map((choice) => (
          <button
            key={choice}
            type="button"
            role="radio"
            aria-checked={by === choice}
            className={`min-h-11 rounded-control border px-4 text-sm ${by === choice ? "border-primary bg-primary text-primary-fg" : "border-border"}`}
            onClick={() => setBy(choice)}
          >
            {choice === "email" ? t("byEmail") : t("byWhatsApp")}
          </button>
        ))}
      </div>
      <SafeForm className="grid gap-3 sm:grid-cols-2" pending={pending} onSubmit={invite}>
        {by === "email" ? (
          <FormField id="invite-email" label={t("emailLabel")}>
            <EmailInput id="invite-email" name="email" placeholder={t("emailPlaceholder")} required />
          </FormField>
        ) : (
          <FormField id="invite-phone" label={t("whatsAppLabel")} hint={t("whatsAppHint")}>
            <PhoneInput id="invite-phone" name="phone" country={place.country} autoComplete="off" required />
          </FormField>
        )}
        <FormField id="invite-role" label={t("inviteRole")}>
          <Select id="invite-role" name="role" defaultValue="SALES">
            {jobs.map((role) => (
              <option key={role} value={role}>
                {roles(role)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="invite-shop" label={t("inviteShop")} hint={shops.length > 1 ? t("shopHint") : undefined}>
          <ShopSelect id="invite-shop" name="branchId" branches={shops} allowAll={!keptToShop} />
        </FormField>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="receivesEnquiries" className="mt-1" />
          <span>
            <span className="block font-medium">{t("receivesEnquiries")}</span>
            <span className="block text-muted">{t("receivesEnquiriesHint")}</span>
          </span>
        </label>
        <div className="sm:col-span-2">
          <SubmitButton pending={pending} pendingLabel={t("saving")}>
            {by === "email" ? t("sendInvite") : t("makeWhatsAppInvite")}
          </SubmitButton>
        </div>
      </SafeForm>
      {whatsApp ? (
        <a href={whatsApp} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-control bg-success px-4 text-sm font-medium text-white" data-testid="invite-whatsapp-open">
          {t("openWhatsApp")}
        </a>
      ) : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {open.length > 0 ? (
        <div className="space-y-2">
          <h3 className="font-medium">{t("pendingTitle")}</h3>
          <ul className="space-y-2 text-sm" data-testid="staff-invitations">
            {open.map((invitation) => (
              <li key={invitation.id} className="flex flex-wrap items-center gap-2">
                <span className="w-full min-w-0 sm:w-auto sm:flex-1">
                  {invitation.email ?? t("whatsAppTo", { phone: invitation.phoneE164 ?? "" })} · {roles(invitation.role)} · {shopName(invitation.branchId)}
                </span>
                <Button size="sm" variant="outline" onClick={() => void act(invitation, "resend")}>
                  {invitation.email ? t("resend") : t("sendAgainWhatsApp")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void act(invitation, "revoke")}>
                  {t("cancelInvite")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

export { ShopSelect, shopValue };
