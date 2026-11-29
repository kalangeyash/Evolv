"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyRound, MailCheck } from "lucide-react";
import { getSupabase } from "@/lib/supabase/client";
import { EvolvWordmark } from "@/components/layout/brand";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/input";
import { appUrl, describeAuthError, MIN_PASSWORD_LENGTH, passwordProblem, SIGNUP_ENABLED, useAuth } from "./auth-provider";

function AuthCard({ title, description, children, footer }: { title: string; description?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg px-4 py-10" style={{ paddingTop: "max(2.5rem, env(safe-area-inset-top))" }}>
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex justify-center">
          <EvolvWordmark />
        </div>
        <div className="rounded-[16px] border border-line bg-surface p-6 shadow-sm sm:p-7">
          <h1 className="font-display text-[22px] font-semibold tracking-tight">{title}</h1>
          {description ? <p className="mt-1.5 text-[13.5px] text-muted">{description}</p> : null}
          <div className="mt-5">{children}</div>
        </div>
        {footer ? <div className="mt-5 text-center text-[13px] text-muted">{footer}</div> : null}
      </div>
    </div>
  );
}

/** Where to go after signing in: a same-app path from ?next=, else Overview. */
function nextPath(): string {
  if (typeof window === "undefined") return "/";
  const n = new URLSearchParams(window.location.search).get("next");
  return n && n.startsWith("/") && !n.startsWith("//") ? n : "/";
}

export function LoginView() {
  const router = useRouter();
  const { status } = useAuth();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (status === "signedIn") router.replace(nextPath());
  }, [status, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { error: err } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (err) setError(describeAuthError(err));
  };

  return (
    <AuthCard
      title="Sign in"
      description="Your EVOLV data lives in your private cloud account and is the same on every device you sign in on."
      footer={
        SIGNUP_ENABLED ? (
          <>
            New to EVOLV?{" "}
            <Link className="font-medium text-accent-text" href="/signup/">
              Create your account
            </Link>
          </>
        ) : null
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" htmlFor="login-email">
          <Input id="login-email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="login-password">
          <Input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error ? (
          <p role="alert" className="text-[13px] text-bad">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" className="w-full" disabled={busy || !email || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <div className="text-center">
          <Link href="/forgot-password/" className="text-[13px] text-muted hover:text-text">
            Forgot your password?
          </Link>
        </div>
      </form>
    </AuthCard>
  );
}

export function SignupView() {
  const router = useRouter();
  const { status } = useAuth();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [sent, setSent] = React.useState(false);

  React.useEffect(() => {
    if (status === "signedIn") router.replace("/");
  }, [status, router]);

  if (!SIGNUP_ENABLED) {
    return (
      <AuthCard title="Registration is closed" description="This EVOLV is set up for a single owner.">
        <Link href="/login/" className="text-sm font-medium text-accent-text">
          Go to sign in
        </Link>
      </AuthCard>
    );
  }

  if (sent) {
    return (
      <AuthCard title="Check your email" description={`We sent a confirmation link to ${email}. Open it on this device to finish creating your account.`}>
        <p className="flex items-center gap-2 text-[13px] text-muted">
          <MailCheck className="size-4" /> The link expires after an hour. Check spam if it does not arrive.
        </p>
      </AuthCard>
    );
  }

  const problem = password ? passwordProblem(password) : null;
  const mismatch = confirm.length > 0 && confirm !== password;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const p = passwordProblem(password);
    if (p) return setError(p);
    if (password !== confirm) return setError("The passwords do not match.");
    setBusy(true);
    const { data, error: err } = await getSupabase().auth.signUp({
      email: email.trim(),
      password,
      options: { emailRedirectTo: appUrl("/login/") },
    });
    setBusy(false);
    if (err) return setError(describeAuthError(err));
    if (!data.session) setSent(true);
  };

  return (
    <AuthCard
      title="Create your account"
      description="One account holds all your EVOLV data and keeps every device in sync."
      footer={
        <>
          Already have an account?{" "}
          <Link className="font-medium text-accent-text" href="/login/">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" htmlFor="su-email">
          <Input id="su-email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="su-password" hint={`At least ${MIN_PASSWORD_LENGTH} characters, letters and numbers`} error={problem ?? undefined}>
          <Input id="su-password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!problem} />
        </Field>
        <Field label="Confirm password" htmlFor="su-confirm" error={mismatch ? "The passwords do not match." : undefined}>
          <Input id="su-confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={mismatch} />
        </Field>
        {error ? (
          <p role="alert" className="text-[13px] text-bad">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" className="w-full" disabled={busy || !email || !password || !confirm}>
          {busy ? "Creating account…" : "Create account"}
        </Button>
      </form>
    </AuthCard>
  );
}

export function ForgotPasswordView() {
  const [email, setEmail] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { error: err } = await getSupabase().auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl("/reset-password/") });
    setBusy(false);
    // Same message whether or not the address has an account (no account enumeration),
    // except for rate limits and connection problems, which the user must know about.
    if (err && (err.status === 429 || /fetch|network|rate/i.test(err.message))) return setError(describeAuthError(err));
    setSent(true);
  };

  return (
    <AuthCard
      title="Reset your password"
      description="Enter your account email. If it has an EVOLV account, a reset link will arrive shortly."
      footer={
        <Link className="font-medium text-accent-text" href="/login/">
          Back to sign in
        </Link>
      }
    >
      {sent ? (
        <Callout tone="good" title="Check your email">
          If an account exists for {email}, a reset link is on its way. Open it in this same browser — for security the link only works where it was requested.
        </Callout>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Email" htmlFor="fp-email">
            <Input id="fp-email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {error ? (
            <p role="alert" className="text-[13px] text-bad">
              {error}
            </p>
          ) : null}
          <Button type="submit" variant="primary" className="w-full" disabled={busy || !email}>
            {busy ? "Sending…" : "Send reset link"}
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

export function ResetPasswordView() {
  const router = useRouter();
  const { status, clearRecovery } = useAuth();
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [linkError, setLinkError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search + window.location.hash.replace(/^#/, "&"));
    const desc = params.get("error_description");
    if (desc) setLinkError(desc.replace(/\+/g, " "));
  }, []);

  if (status === "loading") {
    return <AuthCard title="Checking your reset link…">{null}</AuthCard>;
  }
  if (status !== "signedIn") {
    return (
      <AuthCard title="This reset link cannot be used" description={linkError ?? "It may have expired, been used already, or been opened in a different browser from the one that requested it."}>
        <Link href="/forgot-password/" className="text-sm font-medium text-accent-text">
          Request a new link
        </Link>
      </AuthCard>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const p = passwordProblem(password);
    if (p) return setError(p);
    if (password !== confirm) return setError("The passwords do not match.");
    setBusy(true);
    const { error: err } = await getSupabase().auth.updateUser({ password });
    setBusy(false);
    if (err) return setError(describeAuthError(err));
    clearRecovery();
    router.replace("/");
  };

  return (
    <AuthCard title="Choose a new password" description="You will stay signed in on this device.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="New password" htmlFor="rp-password" hint={`At least ${MIN_PASSWORD_LENGTH} characters, letters and numbers`}>
          <Input id="rp-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Confirm new password" htmlFor="rp-confirm">
          <Input id="rp-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        {error ? (
          <p role="alert" className="text-[13px] text-bad">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" className="w-full" disabled={busy || !password || !confirm}>
          <KeyRound /> {busy ? "Saving…" : "Save new password"}
        </Button>
      </form>
    </AuthCard>
  );
}

export function NotConfiguredView() {
  return (
    <AuthCard title="EVOLV is not connected to its database" description="This build was made without Supabase settings.">
      <p className="text-[13.5px] text-muted">
        Set <code className="rounded bg-surface-2 px-1">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
        <code className="rounded bg-surface-2 px-1">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> when building. See DEPLOYMENT.md.
      </p>
    </AuthCard>
  );
}
