"use client";

import { Permission, STAFF_ROLES, isWeakPin } from "@bizora/contracts";
import { Badge, Button, Card, EmptyState, FormField, PageHeader, SafeForm, Select, SubmitButton } from "@bizora/ui";
import { useFormatter, useTranslations } from "next-intl";
import { FormEvent, useEffect, useState } from "react";
import { RequireAccess } from "../../../components/require-access";
import { api } from "../../../lib/api";
import { usePlace } from "../../../lib/access-context";
import { checkTypedPhone, PhoneInput } from "../../../components/phone-input";
import { DigitsInput, NameInput, SentenceInput } from "../../../components/typing";
import { clearDevice, summary } from "../../../lib/offline/outbox";
import { InviteStaff, PeopleList, ShopSelect, shopValue, type Invitation, type Person } from "../../../components/staff-people";
import { useAccess } from "../../../lib/access-context";
import { AddStaffLogin, mayResetLogin, ResetLogin, WaitingLogins } from "../../../components/staff-logins";
import { can } from "../../../lib/access";

type Staff = {
  id: string;
  displayName: string;
  role: string;
  branchId: string | null;
  branchName: string | null;
  phoneE164: string | null;
  status: "active" | "inactive";
};
type Device = {
  id: string;
  name: string;
  branchName: string | null;
  lastSeenAt: string | null;
  status: "active" | "suspended" | "revoked";
};
type Branch = { id: string; name: string };
type Plan = {
  plan: { code: string; name: string };
  limits: { max_branches: number; max_staff: number; max_devices: number };
  usage: { max_branches: number; max_staff: number; max_devices: number };
};

function pinProblem(pin: string, confirm: string): "pinFormat" | "pinWeak" | "pinMismatch" | null {
  if (!/^\d{4,6}$/.test(pin)) return "pinFormat";
  if (isWeakPin(pin)) return "pinWeak";
  if (pin !== confirm) return "pinMismatch";
  return null;
}

function StaffPageScreen() {
  const t = useTranslations("staff");
  const place = usePlace();
  const roles = useTranslations("roles");
  const common = useTranslations("common");
  const format = useFormatter();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const access = useAccess();
  const managesPinStaff = can(access, Permission.STAFF_MANAGE);
  const [devices, setDevices] = useState<Device[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [thisDeviceEnrolled, setThisDeviceEnrolled] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [resetFor, setResetFor] = useState<Staff | null>(null);
  // ADR-122: answering a waiting request, or making one, refreshes the waiting list.
  const [round, setRound] = useState(0);

  async function refresh() {
    setRound((value) => value + 1);
    // Everyone who works here, in one place (ADR-077): people with their own sign-in, PIN staff, invitations.
    const [staffResponse, peopleResponse, inviteResponse, deviceResponse, branchResponse, planResponse, shopResponse] = await Promise.all([
      api("/api/v1/staff"),
      api("/api/v1/memberships"),
      api("/api/v1/invitations"),
      api("/api/v1/shop-devices"),
      api("/api/v1/branches"),
      api("/api/v1/plan"),
      fetch("/api/v1/shop/device", { credentials: "include" }),
    ]);
    if (staffResponse.status === 403 && peopleResponse.status === 403) {
      setAllowed(false);
      return;
    }
    setAllowed(true);
    setStaff(staffResponse.ok ? ((await staffResponse.json()).data?.items ?? []) : []);
    setPeople(peopleResponse.ok ? ((await peopleResponse.json()).data?.items ?? []) : []);
    setInvitations(inviteResponse.ok ? ((await inviteResponse.json()).data?.items ?? []) : []);
    setDevices(deviceResponse.ok ? ((await deviceResponse.json()).data?.items ?? []) : []);
    setBranches(branchResponse.ok ? ((await branchResponse.json()).data?.items ?? []) : []);
    setPlan(planResponse.ok ? ((await planResponse.json()).data ?? null) : null);
    setThisDeviceEnrolled(shopResponse.ok);
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function run(action: () => Promise<Response>, success: string, options: { reload?: boolean } = {}) {
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      const response = await action();
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const message = payload?.error?.fieldErrors?.[0]?.message && payload?.error?.code === "VALIDATION_ERROR"
          ? payload.error.fieldErrors[0].message
          : (payload?.error?.message ?? t("actionFailed"));
        setError(message);
        return false;
      }
      setNotice(success);
      if (options.reload !== false) await refresh();
      return true;
    } finally {
      setPending(false);
    }
  }

  async function addStaff(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const data = new FormData(form);
    const pin = String(data.get("pin") ?? "");
    const problem = pinProblem(pin, String(data.get("confirmPin") ?? ""));
    if (problem) {
      setError(t(problem));
      return;
    }
    const phoneText = String(data.get("phone") ?? "").trim();
    const checked = phoneText ? await checkTypedPhone(phoneText, place.country) : null;
    if (phoneText && !checked?.ok) {
      setError(t("phoneCheck"));
      return;
    }
    const phone = checked?.ok ? checked.e164 : "";
    const ok = await run(
      () =>
        api("/api/v1/staff", {
          method: "POST",
          body: JSON.stringify({
            displayName: data.get("displayName"),
            role: data.get("role"),
            branchId: shopValue(data.get("branchId")) ?? null,
            ...(phone ? { phoneE164: phone } : {}),
            pin,
          }),
        }),
      t("added"),
    );
    if (ok) form.reset();
  }

  async function savePin(event: FormEvent<HTMLFormElement>) {
    if (!resetFor) return;
    const data = new FormData(event.currentTarget);
    const pin = String(data.get("pin") ?? "");
    const problem = pinProblem(pin, String(data.get("confirmPin") ?? ""));
    if (problem) {
      setError(t(problem));
      return;
    }
    const ok = await run(
      () => api(`/api/v1/staff/${resetFor.id}/pin`, { method: "POST", body: JSON.stringify({ pin }) }),
      t("pinReset", { name: resetFor.displayName }),
    );
    if (ok) setResetFor(null);
  }

  async function enableShopMode(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    const ok = await run(
      () =>
        api("/api/v1/shop-devices", {
          method: "POST",
          body: JSON.stringify({ name: data.get("deviceName"), branchId: data.get("branchId") || undefined }),
        }),
      t("enable"),
      // Turning on Shop mode signs the owner out on this phone (ADR-026): go straight to the staff list.
      { reload: false },
    );
    if (ok) window.location.assign("/shop");
  }

  async function exitShopMode() {
    // Work saved offline must reach the server before this device forgets it.
    const waiting = (await summary()).devicePending;
    if (waiting > 0) {
      setError(t("exitWaiting", { count: waiting }));
      return;
    }
    const ok = await run(() => api("/api/v1/shop-devices/current/exit", { method: "POST" }), t("exited"));
    if (ok) {
      await clearDevice().catch(() => undefined);
      setThisDeviceEnrolled(false);
    }
  }

  function roleLabel(role: string) {
    return roles.has(role) ? roles(role) : role;
  }

  function deviceStatus(device: Device) {
    if (device.status === "suspended") return <Badge tone="warning">{t("deviceSuspended")}</Badge>;
    if (device.status === "revoked") return <Badge>{t("deviceRevoked")}</Badge>;
    return <Badge tone="success">{t("deviceActive")}</Badge>;
  }

  if (allowed === false) {
    return <EmptyState title={t("title")} description={t("noPermission")} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} intro={t("description")} />
      {notice ? (
        <p className="rounded-control border border-success bg-success-bg px-3 py-2 text-sm text-success" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="rounded-control border border-danger bg-danger-bg px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}

      {plan ? (
        <Card className="space-y-1">
          <h2 className="text-lg font-semibold">{t("planTitle")}</h2>
          <p className="text-sm text-muted">
            {t("planUsage", {
              plan: plan.plan.name,
              staff: plan.usage.max_staff,
              maxStaff: plan.limits.max_staff,
              branches: plan.usage.max_branches,
              maxBranches: plan.limits.max_branches,
              devices: plan.usage.max_devices,
              maxDevices: plan.limits.max_devices,
            })}
          </p>
        </Card>
      ) : null}

      <Card className="space-y-4">
        <h2 className="text-lg font-semibold">{t("listTitle")}</h2>
        {people.length === 0 && staff.length === 0 ? <p className="text-sm text-muted">{t("listEmpty")}</p> : null}
        <PeopleList
          people={people.length > 0 ? people : staff.map((member) => ({ membershipId: member.id, displayName: member.displayName, email: null, kind: "staff" as const, role: member.role, branchId: member.branchId, defaultBranchId: null, status: member.status === "active" ? "ACTIVE" : "INACTIVE" }))}
          branches={branches}
          onChanged={async (message) => {
            setError(null);
            setNotice(message);
            await refresh();
          }}
          loginActions={(person) =>
            mayResetLogin(access, person.role) ? (
              <ResetLogin
                membershipId={person.membershipId}
                name={person.displayName ?? person.username ?? ""}
                onChanged={async (message) => {
                  setError(null);
                  setNotice(message);
                  await refresh();
                }}
              />
            ) : null
          }
          pinActions={(membershipId) => {
            const member = staff.find((item) => item.id === membershipId);
            if (!member || !managesPinStaff) return null;
            return (
              <>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => setResetFor(member)}>
                  {t("resetPin")}
                </Button>
              </>
            );
          }}
        />
        {resetFor ? (
          <SafeForm className="grid gap-3 rounded-control border border-border p-4 sm:grid-cols-2" pending={pending} onSubmit={savePin}>
            <h3 className="font-medium sm:col-span-2">{t("resetPinTitle", { name: resetFor.displayName })}</h3>
            <FormField id="reset-pin" label={t("pin")} hint={t("pinHint")}>
              <DigitsInput maxDigits={6} id="reset-pin" name="pin" type="password" required />
            </FormField>
            <FormField id="reset-confirm" label={t("confirmPin")}>
              <DigitsInput maxDigits={6} id="reset-confirm" name="confirmPin" type="password" required />
            </FormField>
            <div className="flex gap-2 sm:col-span-2">
              <SubmitButton pending={pending} pendingLabel={common("saving")}>
                {t("resetPinSave")}
              </SubmitButton>
              <Button type="button" variant="ghost" onClick={() => setResetFor(null)}>
                {common("back")}
              </Button>
            </div>
          </SafeForm>
        ) : null}
      </Card>

      {can(access, Permission.USERS_MANAGE) ? (
        <WaitingLogins
          refreshKey={round}
          onChanged={async (message) => {
            setError(null);
            setNotice(message);
            await refresh();
          }}
        />
      ) : null}
      {can(access, Permission.USERS_MANAGE) || managesPinStaff ? (
        <AddStaffLogin
          branches={branches}
          onChanged={async (message) => {
            setError(null);
            setNotice(message);
            await refresh();
          }}
        />
      ) : null}
      {can(access, Permission.USERS_INVITE) ? (
        <InviteStaff
          branches={branches}
          invitations={invitations}
          onChanged={async (message) => {
            setError(null);
            setNotice(message);
            await refresh();
          }}
        />
      ) : null}
      {managesPinStaff ? (
      <Card className="space-y-4">
        <h2 className="text-lg font-semibold">{t("addTitle")}</h2>
        <p className="text-sm text-muted">{t("addLead")}</p>
        <SafeForm className="grid gap-3 sm:grid-cols-2" pending={pending} onSubmit={addStaff}>
          <FormField id="staff-name" label={t("name")}>
            <NameInput id="staff-name" name="displayName" maxLength={120} required />
          </FormField>
          <FormField id="staff-role" label={t("role")}>
            <Select id="staff-role" name="role" defaultValue="SALES">
              {STAFF_ROLES.map((role) => (
                <option key={role} value={role}>
                  {roleLabel(role)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="staff-branch" label={t("shop")} hint={branches.length > 1 ? t("shopHint") : undefined}>
            <ShopSelect
              id="staff-branch"
              name="branchId"
              branches={access.membershipBranchId ? branches.filter((branch) => branch.id === access.membershipBranchId) : branches}
              allowAll={!access.membershipBranchId}
            />
          </FormField>
          <FormField id="staff-phone" label={t("phone")}>
            <PhoneInput id="staff-phone" name="phone" country={place.country} autoComplete="off" />
          </FormField>
          <FormField id="staff-pin" label={t("pin")} hint={t("pinHint")}>
            <DigitsInput maxDigits={6} id="staff-pin" name="pin" type="password" required />
          </FormField>
          <FormField id="staff-confirm" label={t("confirmPin")}>
            <DigitsInput maxDigits={6} id="staff-confirm" name="confirmPin" type="password" required />
          </FormField>
          <div className="sm:col-span-2">
            <SubmitButton pending={pending} pendingLabel={t("adding")}>
              {t("add")}
            </SubmitButton>
          </div>
        </SafeForm>
      </Card>
      ) : null}

      <Card className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">{t("devicesTitle")}</h2>
          <p className="text-sm text-muted">{t("devicesLead")}</p>
        </div>
        {devices.length === 0 ? <p className="text-sm text-muted">{t("devicesEmpty")}</p> : null}
        <ul className="divide-y divide-border">
          {devices.map((device) => (
            <li key={device.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{device.name}</p>
                <p className="text-sm text-muted">
                  {device.branchName ? `${device.branchName} · ` : ""}
                  {device.lastSeenAt
                    ? t("lastSeen", { when: format.relativeTime(new Date(device.lastSeenAt)) })
                    : t("neverSeen")}
                </p>
              </div>
              {deviceStatus(device)}
              {device.status === "suspended" ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    void run(() => api(`/api/v1/shop-devices/${device.id}/approve`, { method: "POST" }), t("approved"))
                  }
                >
                  {t("approve")}
                </Button>
              ) : null}
              {device.status !== "revoked" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    void run(() => api(`/api/v1/shop-devices/${device.id}/revoke`, { method: "POST" }), t("revoked"))
                  }
                >
                  {t("revoke")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      {thisDeviceEnrolled ? (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">{t("exitTitle")}</h2>
          <Button variant="outline" disabled={pending} onClick={() => void exitShopMode()}>
            {t("exit")}
          </Button>
        </Card>
      ) : (
        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">{t("enableTitle")}</h2>
            <p className="text-sm text-muted">{t("enableLead")}</p>
          </div>
          <SafeForm className="grid gap-3 sm:grid-cols-2" pending={pending} onSubmit={enableShopMode}>
            <FormField id="device-name" label={t("deviceName")}>
              <SentenceInput id="device-name" name="deviceName" maxLength={80} placeholder={t("deviceNamePlaceholder")} required />
            </FormField>
            <FormField id="device-branch" label={t("shop")}>
              <Select id="device-branch" name="branchId">
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <div className="sm:col-span-2">
              <SubmitButton pending={pending} pendingLabel={t("enabling")}>
                {t("enable")}
              </SubmitButton>
            </div>
          </SafeForm>
        </Card>
      )}
    </div>
  );
}

export default function StaffPage() {
  return (
    <RequireAccess anyOf={[Permission.STAFF_MANAGE, Permission.DEVICES_MANAGE]}>
      <StaffPageScreen />
    </RequireAccess>
  );
}
