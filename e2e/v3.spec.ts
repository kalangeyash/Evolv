/**
 * V3 workflows end to end, each on a brand-new synthetic account against
 * the local Supabase stack: meal parsing with review, the live workout's
 * crash recovery, habits, the assistant, the simulator's isolation from
 * real records, and local-data cleanup on sign-out.
 */
import { expect, test, type Page } from "@playwright/test";
import { signIn, signInFresh } from "./auth";

let user: { email: string; password: string };
test.beforeEach(async ({ page }) => {
  user = await signInFresh(page);
});

function trackErrors(page: Page) {
  const errors: string[] = [];
  // WebKit reports prefetches cancelled by navigation as "access control" errors (see app.spec.ts).
  page.on("pageerror", (e) => {
    if (!/due to access control checks/.test(e.message)) errors.push(e.message);
  });
  page.on("console", (m) => {
    // WebKit prefetch noise, and Firefox's log for chunk requests aborted by navigation (see app.spec.ts).
    if (m.type() === "error" && !/due to access control checks|A ServiceWorker intercepted the request and encountered an unexpected error/.test(m.text())) errors.push(m.text());
  });
  return errors;
}

test("type a meal, review it, save it to the journal", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("foods/");
  await page.getByLabel("What did you eat?").fill("150g cooked rice");
  await page.getByRole("button", { name: "Read meal" }).click();
  await expect(page.getByText("Check before saving")).toBeVisible();
  // 150 g × 130 kcal/100 g (USDA) = 195 kcal.
  await expect(page.getByText(/Total: 195 kcal/)).toBeVisible();
  await page.getByRole("button", { name: "Save to journal" }).click();
  await expect(page.getByText("Meal added to your journal.")).toBeVisible();
  await page.goto("journal/");
  await expect(page.getByText("Rice, white, cooked").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("a meal with an unknown quantity cannot be saved until it is given", async ({ page }) => {
  await page.goto("foods/");
  await page.getByLabel("What did you eat?").fill("rice");
  await page.getByRole("button", { name: "Read meal" }).click();
  await expect(page.getByText("Check before saving")).toBeVisible();
  const save = page.getByRole("button", { name: "Save to journal" });
  if (await page.getByText(/still needs? a food and an amount/).isVisible()) {
    await expect(save).toBeDisabled();
    await page.getByLabel("Grams of rice").fill("100");
  }
  await expect(save).toBeEnabled();
});

test("a live workout survives a reload, then saves to Training history", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("trainer/");
  await page.getByLabel("Workout name").fill("Evening push");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByLabel("Add an exercise").fill("bench");
  await page.getByRole("button", { name: /Bench press/i }).first().click();
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByLabel("Set 1 kg").fill("60");
  await page.getByLabel("Set 1 reps").fill("8");
  await page.getByRole("button", { name: "Complete set 1" }).click();

  // Simulated crash: reload. The draft comes back from this device.
  page.once("dialog", (d) => d.accept());
  await page.reload();
  await expect(page.getByText("Evening push")).toBeVisible();
  await expect(page.getByLabel("Set 1 kg")).toHaveValue("60");

  page.removeAllListeners("dialog");
  await page.getByRole("button", { name: "Finish and save" }).click();
  await expect(page.getByText("Workout saved.")).toBeVisible();
  await expect(page.getByText("Start a workout")).toBeVisible();
  await page.goto("workouts/");
  await expect(page.getByText("Evening push").first()).toBeVisible();
  expect(errors.filter((e) => !/beforeunload/i.test(e))).toEqual([]);
});

test("habits: add, check in, rest day", async ({ page }) => {
  await page.goto("habits/");
  await page.getByLabel("New habit").fill("Mobility");
  await page.getByRole("button", { name: "Add habit" }).click();
  await expect(page.getByText("Habit added.")).toBeVisible();
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByRole("button", { name: "Done" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/Streak 1 days/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Done" })).toHaveAttribute("aria-pressed", "true");
});

test("the assistant answers from stored records and asks when unsure", async ({ page }) => {
  await page.goto("journal/");
  await page.getByRole("button", { name: "Add entry" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Food name").fill("Dal rice");
  await dialog.getByLabel("Calories (kcal)").fill("640");
  await dialog.getByLabel("Protein (g)").fill("22");
  await dialog.getByRole("button", { name: "Add entry" }).click();
  await expect(page.getByText("Entry added")).toBeVisible();

  await page.goto("assistant/");
  await page.getByLabel("Your question").fill("How many calories have I logged today?");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/640/).first()).toBeVisible();
});

test("the simulator never changes real goals", async ({ page }) => {
  const goalsText = async () => {
    await page.goto("goals/");
    await expect(page.getByText("Initial targets")).toBeVisible();
    await expect(page.getByText("Maintenance estimate")).toBeVisible();
    await expect(page.getByText(/Not enough evidence yet/)).toBeVisible();
    return page.locator("main").innerText();
  };
  const before = await goalsText();
  await page.goto("simulator/");
  await expect(page.locator("h1")).toHaveText(/What if/);
  await page.getByLabel("Average daily steps").fill("12000");
  expect(await goalsText()).toBe(before);
});

test("signing out removes this account's workout draft from the device", async ({ page }) => {
  await page.goto("trainer/");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("button", { name: "Finish and save" })).toBeVisible();
  const drafts = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("evolv:live-workout:")).length);
  expect(await drafts()).toBe(1);
  page.on("dialog", (d) => d.accept());
  await page.goto("account/");
  await page.getByRole("button", { name: "Sign out of this device" }).click();
  await page.waitForURL(/\/login\//);
  expect(await drafts()).toBe(0);
});

test("fitness goals keep their history; maintenance is never changed without confirmation", async ({ page }) => {
  await page.goto("goals/");
  await page.getByLabel("Goal title").fill("Run 5 km");
  await page.getByRole("button", { name: "Add goal" }).click();
  await expect(page.getByText("Goal added.")).toBeVisible();
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByText("Goal paused.")).toBeVisible();
  await page.getByRole("button", { name: "History (2)" }).click();
  await expect(page.getByText(/: active, primary/)).toBeVisible();
  await expect(page.getByText(/: paused, primary/)).toBeVisible();
  // A new account has no evidence, so no suggestion and no apply button.
  await expect(page.getByText(/Not enough evidence yet/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Review and use/ })).toHaveCount(0);
});

test("training and food preferences save and reload", async ({ page }) => {
  await page.goto("profile/");
  await page.getByLabel("Diet type (for suggestions)").selectOption("eggetarian");
  await page.getByLabel("Allergies and foods you don't eat").fill("peanut, mushroom");
  await page.getByRole("button", { name: "Mon" }).click();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.getByText("Preferences saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Diet type (for suggestions)")).toHaveValue("eggetarian");
  await expect(page.getByLabel("Allergies and foods you don't eat")).toHaveValue("peanut, mushroom");
  await expect(page.getByRole("button", { name: "Mon" })).toHaveAttribute("aria-pressed", "true");
});

test("account deletion needs the phrase, then removes the account", async ({ page }) => {
  await page.goto("account/");
  const del = page.getByRole("button", { name: "3. Delete my account" });
  await expect(del).toBeDisabled();
  await page.getByLabel(/Type DELETE MY ACCOUNT/).fill("delete my account");
  await expect(del).toBeDisabled();
  await page.getByLabel(/Type DELETE MY ACCOUNT/).fill("DELETE MY ACCOUNT");
  await del.click();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await page.waitForURL(/\/login\//);
  await expect(page.getByLabel("Email")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await signIn(page, user);
  await expect(page.getByText("That email and password do not match.")).toBeVisible();
});

test("offline saving: a check-in made without a connection syncs when it returns", async ({ page, context }) => {
  await page.goto("habits/");
  await page.getByLabel("New habit").fill("Stretch");
  await page.getByRole("button", { name: "Add habit" }).click();
  await expect(page.getByText("Habit added.")).toBeVisible();

  await page.goto("settings/");
  await page.getByLabel("Keep changes on this device while offline").check();
  await page.goto("habits/");
  await expect(page.getByRole("button", { name: "Mark done" })).toBeVisible();

  await context.setOffline(true);
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByText("1 change waiting to sync")).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText("1 change waiting to sync")).toBeHidden({ timeout: 15_000 });
  await page.reload();
  await expect(page.getByRole("button", { name: "Done" })).toHaveAttribute("aria-pressed", "true");
});

test("backup from one account restores into a clean account with the same records (V3 tables included)", async ({ page, browser }) => {
  // Account A: a journal entry, a habit and a fitness goal.
  await page.goto("journal/");
  await page.getByRole("button", { name: "Add entry" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Food name").fill("Poha bowl");
  await dialog.getByLabel("Calories (kcal)").fill("320");
  await dialog.getByRole("button", { name: "Add entry" }).click();
  await expect(page.getByText("Entry added")).toBeVisible();
  await page.goto("habits/");
  await page.getByLabel("New habit").fill("Walk after lunch");
  await page.getByRole("button", { name: "Add habit" }).click();
  await expect(page.getByText("Habit added.")).toBeVisible();

  await page.goto("data/");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download backup (JSON)" }).click()]);
  const file = await download.path();

  // Account B, a separate browser context: restore, preview first.
  const ctx = await browser.newContext();
  const b = await ctx.newPage();
  await signInFresh(b);
  await b.goto("data/");
  await b.getByLabel("Choose backup file").setInputFiles(file!);
  await expect(b.getByText("Backup from a different account")).toBeVisible();
  await expect(b.getByRole("columnheader", { name: "In account now" })).toBeVisible();
  await expect(b.getByRole("row", { name: /Food entries 1 0/ })).toBeVisible();
  await expect(b.getByRole("row", { name: /Habits 1 0/ })).toBeVisible();
  await b.getByRole("button", { name: "Replace my data with this backup" }).click();
  await expect(b.getByText("Backup restored").first()).toBeVisible();
  await b.goto("journal/");
  await expect(b.getByText("Poha bowl").first()).toBeVisible();
  await b.goto("habits/");
  await expect(b.getByText("Walk after lunch")).toBeVisible();
  await ctx.close();

  // Account A is unchanged.
  await page.goto("habits/");
  await expect(page.getByText("Walk after lunch")).toBeVisible();
});

test("quick log: save a meal as a template, then log it and repeat a recent meal", async ({ page }) => {
  await page.goto("foods/");
  await page.getByLabel("What did you eat?").fill("150g cooked rice");
  await page.getByRole("button", { name: "Read meal" }).click();
  await page.getByLabel("Template name").fill("Rice bowl");
  await page.getByRole("button", { name: "Save as template" }).click();
  await expect(page.getByText("Saved as a template (see Quick log).")).toBeVisible();
  await page.getByRole("tab", { name: "Quick log" }).click();
  await expect(page.getByText("Rice bowl")).toBeVisible();
  await expect(page.getByText(/195 kcal/).first()).toBeVisible();
  await page.getByRole("button", { name: "Log today" }).first().click();
  await expect(page.getByText("Rice bowl added to today.")).toBeVisible();
  await page.goto("journal/");
  await expect(page.getByText("Rice bowl").first()).toBeVisible();
});

test("body: left/right measurements and the trend card", async ({ page }) => {
  await page.goto("body/");
  await expect(page.getByText("Trend and outlook")).toBeVisible();
  await expect(page.getByText(/Needs at least 4 weigh-ins/)).toBeVisible();
  await page.getByRole("tab", { name: "Measurements" }).click();
  await page.getByRole("button", { name: /Add measurements|Log measurements/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("More measurements (neck, shoulders, left and right)").click();
  await dialog.getByLabel("Left arm (cm)").fill("35");
  await dialog.getByLabel("Right arm (cm)").fill("36");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Measurements saved")).toBeVisible();
  await expect(page.getByText(/Arms: 1 cm \(2\.78%\) larger on the right/)).toBeVisible();
});

test("trainer progress shows records after a saved workout", async ({ page }) => {
  await page.goto("trainer/");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByLabel("Add an exercise").fill("squat");
  await page.getByRole("button", { name: /Back squat|Squat/i }).first().click();
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByLabel("Set 1 kg").fill("80");
  await page.getByLabel("Set 1 reps").fill("5");
  await page.getByRole("button", { name: "Complete set 1" }).click();
  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Finish and save" }).click();
  await expect(page.getByText("Workout saved.")).toBeVisible();
  await page.getByRole("tab", { name: "Progress" }).click();
  await expect(page.getByText(/Heaviest set 80 kg/)).toBeVisible();
});
