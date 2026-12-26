"use client";
import * as React from "react";
import { clearLocalAccountData } from "@/lib/offline/local-data";
import type { Session, User } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase/client";

/**
 * Supabase Auth session for the whole app. Sessions are persisted by
 * supabase-js (the supported mechanism) and refreshed automatically.
 * Passwords never pass through EVOLV's own code beyond the sign-in call.
 *
 * Whenever the signed-in user changes (sign out, or a different account),
 * the in-memory data cache is cleared so one account's records can never be
 * shown to another.
 */
export type AuthStatus = "loading" | "signedOut" | "signedIn" | "unconfigured";

interface AuthState {
  status: AuthStatus;
  session: Session | null;
  user: User | null;
  /** True after arriving from a password-reset email link. */
  recovery: boolean;
  clearRecovery: () => void;
}

const AuthContext = React.createContext<AuthState>({
  status: "loading",
  session: null,
  user: null,
  recovery: false,
  clearRecovery: () => undefined,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const configured = isSupabaseConfigured();
  const [session, setSession] = React.useState<Session | null>(null);
  const [status, setStatus] = React.useState<AuthStatus>(configured ? "loading" : "unconfigured");
  const [recovery, setRecovery] = React.useState(false);
  const userRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!configured) return;
    const sb = getSupabase();
    const apply = (s: Session | null) => {
      const uid = s?.user.id ?? null;
      if (userRef.current !== uid) {
        qc.clear();
        userRef.current = uid;
      }
      setSession(s);
      setStatus(s ? "signedIn" : "signedOut");
    };
    void sb.auth.getSession().then(({ data }) => apply(data.session));
    const { data: sub } = sb.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      if (event === "SIGNED_OUT") setRecovery(false);
      apply(s);
    });
    return () => sub.subscription.unsubscribe();
  }, [configured, qc]);

  const value = React.useMemo<AuthState>(
    () => ({ status, session, user: session?.user ?? null, recovery, clearRecovery: () => setRecovery(false) }),
    [status, session, recovery],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => React.useContext(AuthContext);

/** Sign out this device, or every device signed in to the account. */
export async function signOut(scope: "local" | "global" = "local") {
  const { data } = await getSupabase().auth.getSession();
  const uid = data.session?.user.id ?? null;
  // V3 keeps a workout draft and queued offline edits on the device; remove
  // this account's copy so the next person to sign in here cannot see it.
  // Done first: the sign-out event redirects to /login and may end this task.
  if (uid) await clearLocalAccountData(uid);
  await getSupabase().auth.signOut({ scope });
}

/** Where auth emails should send the user back to (works under the GitHub Pages subpath). */
export function appUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  return `${window.location.origin}${base}${path}`;
}

export const SIGNUP_ENABLED = process.env.NEXT_PUBLIC_EVOLV_ALLOW_SIGNUP !== "false";
export const MIN_PASSWORD_LENGTH = 10;

export function passwordProblem(pw: string): string | null {
  if (pw.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return "Use both letters and numbers.";
  if (pw.length > 72) return "Use at most 72 characters.";
  return null;
}

/** Plain-language versions of Supabase Auth errors. Never reveals whether an email has an account. */
export function describeAuthError(err: { message?: string; status?: number; code?: string } | null): string {
  if (!err) return "Something went wrong.";
  const m = (err.message ?? "").toLowerCase();
  const code = err.code ?? "";
  if (code === "invalid_credentials" || m.includes("invalid login")) return "That email and password do not match.";
  if (code === "email_not_confirmed" || m.includes("not confirmed")) return "Confirm your email first — check your inbox for the link.";
  if (code === "over_request_rate_limit" || code === "over_email_send_rate_limit" || err.status === 429 || m.includes("rate limit"))
    return "Too many attempts. Wait a few minutes and try again.";
  if (code === "signup_disabled" || m.includes("signups not allowed")) return "New accounts are switched off for this EVOLV.";
  if (code === "user_already_exists" || m.includes("already registered")) return "Could not create the account. If you already have one, sign in or reset your password.";
  if (code === "weak_password" || m.includes("weak") || m.includes("password should")) return "That password is too weak. Use at least 10 characters with letters and numbers.";
  if (code === "same_password") return "Choose a password different from your current one.";
  if (m.includes("fetch") || m.includes("network")) return "EVOLV could not reach the server. Check your connection.";
  return err.message || "Something went wrong.";
}
