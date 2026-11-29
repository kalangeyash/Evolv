/**
 * E2E sign-in helpers. Tests run against a production build wired to the
 * LOCAL Supabase stack (see playwright.config.ts) and never touch the real
 * project. Each test gets a brand-new confirmed user, so tests are isolated.
 * The service key is used only here, in Node, to create those users.
 */
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";

function localEnv() {
  const out = execSync("pnpm exec supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const env: Record<string, string> = {};
  for (const line of out.split("\n")) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) env[m[1]] = m[2];
  }
  return { url: env.API_URL, service: env.SECRET_KEY || env.SERVICE_ROLE_KEY };
}

export async function createUser(): Promise<{ email: string; password: string }> {
  const { url, service } = localEnv();
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  const password = `E2e-${Math.random().toString(36).slice(2)}-7`;
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  return { email, password };
}

export async function signIn(page: Page, user: { email: string; password: string }) {
  await page.goto("login/");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** New account, signed in, defaults created ("Start fresh"). */
export async function signInFresh(page: Page) {
  const user = await createUser();
  await signIn(page, user);
  await page.getByRole("button", { name: /Start fresh/ }).click();
  await expect(page.getByText("Account ready")).toBeVisible();
  await expect(page.locator("h1").first()).toBeVisible();
  return user;
}
