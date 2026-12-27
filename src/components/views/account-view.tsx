"use client";
import * as React from "react";
import { DeleteAccountCard } from "@/components/v3/delete-account-card";
import { KeyRound, LogOut, MonitorSmartphone, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { getSupabase } from "@/lib/supabase/client";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { describeAuthError, MIN_PASSWORD_LENGTH, passwordProblem, SIGNUP_ENABLED, signOut, useAuth } from "@/components/auth/auth-provider";

export function AccountView() {
  const { user } = useAuth();
  const [pw, setPw] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [globalOpen, setGlobalOpen] = React.useState(false);

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const p = passwordProblem(pw);
    if (p) return setError(p);
    if (pw !== confirm) return setError("The passwords do not match.");
    setBusy(true);
    const { error: err } = await getSupabase().auth.updateUser({ password: pw });
    setBusy(false);
    if (err) return setError(describeAuthError(err));
    setPw("");
    setConfirm("");
    toast.success("Password changed");
  };

  const created = user?.created_at ? new Date(user.created_at).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "—";
  const lastSignIn = user?.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

  return (
    <div>
      <PageHeader title="Account" description="Sign-in, password and devices. Your health records are tied to this account and protected by row-level security." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Signed in" />
          <CardBody className="space-y-3 text-[13.5px]">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              <dt className="text-muted">Email</dt>
              <dd className="break-all">{user?.email}</dd>
              <dt className="text-muted">Account created</dt>
              <dd>{created}</dd>
              <dt className="text-muted">Last sign-in</dt>
              <dd>{lastSignIn}</dd>
            </dl>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="secondary" onClick={() => void signOut("local")}>
                <LogOut /> Sign out of this device
              </Button>
              <Button variant="outline" onClick={() => setGlobalOpen(true)}>
                <MonitorSmartphone /> Sign out everywhere
              </Button>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Change password" />
          <CardBody>
            <form className="space-y-3" onSubmit={changePassword} noValidate>
              <Field label="New password" htmlFor="acc-pw" hint={`At least ${MIN_PASSWORD_LENGTH} characters, letters and numbers`}>
                <Input id="acc-pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
              </Field>
              <Field label="Confirm new password" htmlFor="acc-pw2">
                <Input id="acc-pw2" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </Field>
              {error ? (
                <p role="alert" className="text-[13px] text-bad">
                  {error}
                </p>
              ) : null}
              <Button type="submit" variant="primary" disabled={busy || !pw || !confirm}>
                <KeyRound /> {busy ? "Saving…" : "Change password"}
              </Button>
            </form>
          </CardBody>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Security" />
          <CardBody className="space-y-2 text-[13.5px] text-muted">
            <p className="flex gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-good" />
              Every table enforces row-level security in the database: requests can only read or change rows owned by the signed-in account, whatever the app does.
            </p>
            <p>Passwords are handled by Supabase Auth and never stored by EVOLV. The browser keeps only a session token, which you can revoke with “Sign out everywhere”.</p>
            {SIGNUP_ENABLED ? (
              <Callout tone="info" title="Registration is open">
                For single-owner use, turn off new sign-ups in Supabase (Authentication → Sign In / Providers → “Allow new users to sign up”) and rebuild with <code className="break-all">NEXT_PUBLIC_EVOLV_ALLOW_SIGNUP=false</code>. See DEPLOYMENT.md.
              </Callout>
            ) : (
              <p>Registration is closed in this build (single-owner mode).</p>
            )}
          </CardBody>
        </Card>
        <DeleteAccountCard />
      </div>
      <ConfirmDialog
        open={globalOpen}
        onOpenChange={setGlobalOpen}
        tone="primary"
        title="Sign out on every device?"
        description="Every browser and phone signed in to this account will need to sign in again. Your data is not affected."
        confirmLabel="Sign out everywhere"
        onConfirm={async () => {
          await signOut("global");
          setGlobalOpen(false);
        }}
      />
    </div>
  );
}
