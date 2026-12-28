import sharp from "sharp";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { signInFresh } from "./auth";

/**
 * 3D demonstrations against the production build with the real exercise
 * files (pnpm 3d:sync). "It renders" is judged by the pixels on screen, not
 * by the presence of a canvas.
 */
// Headless Chromium draws 3D on the processor unless told otherwise, which is far slower than any phone.
const test = base.extend<object, { launchOptions: object }>({
  launchOptions: [async ({ browserName }, use) => { await use(browserName === "chromium" && process.platform === "darwin" ? { args: ["--use-angle=metal"] } : {}); }, { scope: "worker" }],
});
type Player = { frame: number; frames: number; playing: boolean; memory: { geometries: number; textures: number }; camera: { position: { x: number; y: number; z: number } } };
const player = (page: Page) => page.locator("canvas").evaluate((c) => { const p = (c as unknown as { player: Player }).player; return { frame: p.frame, frames: p.frames, playing: p.playing, ...p.memory, at: [p.camera.position.x, p.camera.position.y, p.camera.position.z] }; });
const ready = (page: Page) => expect(page.locator('[data-3d-state="ready"]')).toBeVisible({ timeout: 20_000 });

/** Part of the middle of the picture that shows the body or equipment (much lighter than the background), and the raw pixels. */
async function picture(canvas: Locator) {
  // Headless WebKit returns the previous frame for the first screenshot after a change, however long ago that was.
  if (canvas.page().context().browser()?.browserType().name() === "webkit") await canvas.screenshot();
  const { data, info } = await sharp(await canvas.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let light = 0, red = 0, n = 0;
  for (let y = 0; y < info.height; y += 2) for (let x = 0; x < info.width * 0.78; x += 2) {
    const i = 3 * (y * info.width + x);
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    n++;
    if (Math.min(r, g, b) > 120 && Math.min(r, g, b) < 225) light++;
    if (r > 150 && r - g > 50 && r - b > 40) red++;
  }
  return { data, body: light / n, red: red / n };
}
const different = (a: Buffer, b: Buffer) => { let d = 0; for (let i = 0; i < Math.min(a.length, b.length); i += 3) if (Math.abs(a[i] - b[i]) > 24) d++; return d / (a.length / 3); };

async function openLibrary(page: Page, search: string) {
  await page.goto("trainer/");
  await page.getByRole("tab", { name: "Exercise library" }).click();
  await page.getByLabel("Search exercises").fill(search);
}
async function openExercise(page: Page, name: string) {
  await openLibrary(page, name);
  await page.getByRole("button", { name: new RegExp(`^${name}`, "i") }).first().click();
  await ready(page);
}
const pause = async (page: Page) => { await page.getByRole("button", { name: "Pause", exact: true }).last().click(); await expect.poll(async () => (await player(page)).playing).toBe(false); };

test("the library opens a real, moving, controllable demonstration", async ({ page }) => {
  const errors: string[] = [];
  // WebKit reports prefetches cancelled by navigation as "access control" errors (see app.spec.ts).
  page.on("pageerror", (e) => { if (!/due to access control checks/.test(e.message)) errors.push(e.message); });
  await signInFresh(page);
  await openExercise(page, "Bench press");
  const canvas = page.locator("canvas");
  await canvas.scrollIntoViewIfNeeded();

  // Moves by itself, in the data and on screen.
  const first = (await player(page)).frame;
  await expect.poll(async () => (await player(page)).frame).not.toBe(first);
  await page.getByLabel("Position in the movement").fill("0");
  const top = await picture(canvas);
  expect(top.body).toBeGreaterThan(0.02);
  expect(top.red, "the chest is highlighted").toBeGreaterThan(0.0005);
  const { frames } = await player(page);
  await page.getByLabel("Position in the movement").fill(String(Math.floor(frames / 2)));
  expect(different(top.data, (await picture(canvas)).data), "the picture changes with the movement").toBeGreaterThan(0.005);

  // Single steps, while paused.
  const at = (await player(page)).frame;
  await page.getByRole("button", { name: "One frame forward" }).click();
  expect((await player(page)).frame).toBe(at + 1);

  // Another body keeps the exercise, the position and the camera.
  await page.getByLabel("Camera view").first().selectOption("back");
  await page.waitForTimeout(700);
  const before = await player(page);
  const male = await picture(canvas);
  await page.getByRole("radio", { name: "Female", exact: true }).first().click();
  await expect(page.getByRole("img", { name: /female body/ })).toBeVisible();
  await ready(page);
  const after = await player(page);
  expect(Math.abs(after.frame - before.frame)).toBeLessThanOrEqual(1);
  after.at.forEach((v, i) => expect(v).toBeCloseTo(before.at[i], 1));
  expect(different(male.data, (await picture(canvas)).data)).toBeGreaterThan(0.002);

  // Preferences survive a reload; the playback speed is the chosen one.
  await page.getByLabel("Playback speed").first().selectOption("0.25");
  await openExercise(page, "Bench press");
  await expect(page.getByLabel("Playback speed").first()).toHaveValue("0.25");
  await expect(page.getByRole("img", { name: /female body/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("muscles, common mistakes and full screen", async ({ page }) => {
  await signInFresh(page);
  await openExercise(page, "Bench press");
  const canvas = page.locator("canvas");
  await pause(page);
  await page.getByLabel("Position in the movement").fill("30");
  await canvas.scrollIntoViewIfNeeded();
  const all = await picture(canvas);

  const muscles = page.getByRole("region", { name: "Muscles worked" });
  await muscles.getByRole("button", { name: "Triceps" }).click();
  await expect(muscles.getByRole("button", { name: "Triceps" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await picture(canvas)).red, { message: "only the chosen muscle stays coloured" }).toBeLessThan(all.red / 2);
  await muscles.getByRole("button", { name: "Show all muscles" }).click();
  await expect.poll(async () => (await picture(canvas)).red).toBeGreaterThan(all.red / 2);
  await expect(muscles).toContainText("not measurements");

  // A mistake is labelled, marked in red and explained; the correct form keeps the camera.
  const form = page.getByRole("region", { name: "Learn proper form" });
  await form.getByRole("button").first().click();
  await expect(page.getByText("✕ Mistake")).toBeVisible();
  await page.waitForTimeout(900);
  const wrong = await player(page);
  const marked = await picture(canvas);
  expect(marked.red).toBeGreaterThan(0.001);
  await form.getByRole("radio", { name: "Correct form" }).click();
  await expect(page.getByText("✓ Correct form")).toBeVisible();
  await page.waitForTimeout(900);
  (await player(page)).at.forEach((v, i) => expect(v).toBeCloseTo(wrong.at[i], 2));
  const right = await picture(canvas);
  if (process.env.SHOTS) await canvas.screenshot({ path: `${process.env.SHOTS}/right-${test.info().project.name}.png` });
  expect(right.red).toBeLessThan(marked.red / 2);
  expect(right.body, "only the place itself is tinted").toBeGreaterThan(0.05);
  await form.getByRole("radio", { name: "Side by side" }).click();
  await expect(page.getByText("✕ Mistake")).toBeVisible();
  await expect(page.getByText("✓ Correct form")).toBeVisible();
  expect(await page.locator("canvas").count()).toBe(1);

  // Full screen covers the app's own bars, and Escape or Back returns to the same place.
  await page.getByRole("button", { name: "Full screen" }).click();
  await expect(page.getByRole("button", { name: "Close full screen" })).toBeVisible();
  await expect.poll(async () => canvas.evaluate((c) => { const b = c.getBoundingClientRect(); return Math.round(b.width) >= innerWidth - 1 && b.top <= 1; })).toBe(true);
  expect(await page.evaluate(() => { const e = document.elementFromPoint(innerWidth / 2, 20); return e?.tagName; })).toBe("CANVAS");
  await page.goBack();
  await expect(page.getByRole("button", { name: "Full screen", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bench press", exact: true })).toBeVisible();
});

test("a demonstration during a live workout changes nothing in the workout", async ({ page }) => {
  await signInFresh(page);
  await page.goto("trainer/");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const add = page.getByLabel("Add an exercise");
  await add.fill("bench press");
  await page.getByRole("button", { name: "Bench press", exact: true }).click();
  await add.fill("lat pulldown");
  await page.getByRole("button", { name: "Lat pulldown", exact: true }).click();
  await page.getByRole("button", { name: "Add set" }).first().click();
  await page.getByLabel("Set 1 kg").fill("62.5");
  await page.getByLabel("Set 1 reps").fill("8");
  await page.getByLabel("Set 1 RPE").fill("7.5");
  await page.getByRole("button", { name: "Complete set 1" }).click();
  await page.getByRole("button", { name: "Add set" }).first().click();
  await page.getByLabel("Set 2 reps").fill("6");
  await page.getByLabel("Notes for Bench press").fill("left shoulder fine");
  const draft = () => page.evaluate(() => { const k = Object.keys(localStorage).find((x) => { try { return Array.isArray(JSON.parse(localStorage[x]).exercises); } catch { return false; } })!; const { updatedAt, ...w } = JSON.parse(localStorage[k]); void updatedAt; return w; });
  const before = await draft();
  expect(before.exercises[0].sets).toHaveLength(2);

  await page.getByRole("button", { name: "Show 3D demonstration of Bench press" }).click();
  await ready(page);
  const sheet = page.getByRole("dialog", { name: "Bench press" });
  const seconds = async () => { const [m, s] = (await sheet.getByText(/^Rest \d/).innerText()).replace("Rest ", "").split(":").map(Number); return 60 * m + s; };
  const rest = await seconds();
  await expect.poll(seconds, { message: "the rest timer keeps running" }).toBeLessThan(rest - 1);
  // The movement ends and repeats without completing anything.
  await sheet.getByRole("button", { name: "Next exercise" }).click();
  await expect(page.getByRole("dialog", { name: "Lat pulldown" })).toBeVisible();
  await ready(page);
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Set 1 kg")).toHaveValue("62.5");
  await expect(page.getByLabel("Set 2 reps")).toHaveValue("6");
  expect(await draft()).toEqual(before);

  // Replacing uses EVOLV's own substitutions.
  await page.getByRole("button", { name: "Show 3D demonstration of Bench press" }).click();
  await page.getByRole("button", { name: /^Use instead: / }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Instead of Bench press")).toBeVisible();
  expect((await draft()).exercises[0].sets).toEqual(before.exercises[0].sets);

  // Crash recovery with the demonstration open.
  await page.getByRole("button", { name: "Show 3D demonstration of Lat pulldown" }).click();
  await ready(page);
  page.on("dialog", (d) => void d.accept());
  await page.reload();
  await expect(page.getByLabel("Notes for", { exact: false }).first()).toHaveValue("left shoulder fine");
  expect((await draft()).startedAt).toBe(before.startedAt);
});

test("the planner, settings and favourites", async ({ page }) => {
  await signInFresh(page);
  await page.goto("trainer/");
  await page.getByRole("tab", { name: "Planner" }).click();
  await page.getByRole("button", { name: /^Show 3D demonstration of/ }).first().click();
  await ready(page);
  await page.getByRole("button", { name: "Back to plan" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Plan saved and set active.")).toBeVisible();

  await openExercise(page, "Goblet squat");
  await page.getByRole("button", { name: "Add Goblet squat to favourites" }).click();
  await page.getByLabel("Add to a routine").selectOption({ index: 1 });
  await expect(page.getByText(/^Added to /)).toBeVisible();
  await page.getByRole("button", { name: "Add to workout" }).click();
  await expect(page.getByText(/Workout started with Goblet squat/)).toBeVisible();
  await page.getByRole("tab", { name: "Live workout" }).click();
  await expect(page.getByLabel("Notes for Goblet squat")).toBeVisible();

  await page.goto("settings/");
  const card = page.locator("#exercise-3d");
  await card.getByLabel("Speed").selectOption("0.5");
  await card.getByRole("switch", { name: "Loop" }).click();
  await expect(card.getByRole("button", { name: /Download favourites \(/ })).toBeEnabled();
  await card.getByRole("button", { name: "Licences" }).click();
  await expect(page.getByRole("dialog")).toContainText("Mustafa Cihat Aykaş");
  await expect(page.getByRole("dialog")).toContainText("gym3d", { ignoreCase: true });
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(card.getByLabel("Speed")).toHaveValue("0.5");
  await expect(card.getByRole("switch", { name: "Loop" })).toHaveAttribute("aria-checked", "false");
  await card.getByRole("button", { name: "Reset viewer settings" }).click();
  await expect(card.getByLabel("Speed")).toHaveValue("1");
});

test("keyboard and touch", async ({ page, isMobile }) => {
  await signInFresh(page);
  await openExercise(page, "Goblet squat");
  await pause(page);
  const canvas = page.locator("canvas");
  await canvas.focus();
  const start = await player(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect((await player(page)).at[0]).not.toBeCloseTo(start.at[0], 2);
  await page.keyboard.press(".");
  expect((await player(page)).frame).toBe(start.frame + 1);
  await page.keyboard.press(" ");
  expect((await player(page)).playing).toBe(true);
  await page.keyboard.press(" ");
  if (!isMobile) return;
  // A horizontal drag turns the body; the page must stay where it is.
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  const from = await player(page);
  const scroll = await page.evaluate(() => scrollY);
  await canvas.evaluate((c, [x, y]) => {
    const e = (type: string, dx: number) => c.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true, clientX: x + dx, clientY: y }));
    c.setPointerCapture = () => {}; c.releasePointerCapture = () => {};
    e("pointerdown", 0); for (let i = 1; i <= 8; i++) e("pointermove", 12 * i); e("pointerup", 96);
  }, [box.x + 60, box.y + box.height / 2]);
  await expect.poll(async () => Math.hypot(...(await player(page)).at.map((v, i) => v - from.at[i]))).toBeGreaterThan(0.5);
  expect(await page.evaluate(() => scrollY)).toBe(scroll);
});

test("zoom, pinch, turning, loop, and hiding muscles and equipment", async ({ page }) => {
  await signInFresh(page);
  await openExercise(page, "Bench press");
  await pause(page);
  const canvas = page.locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  const away = async () => Math.hypot(...(await player(page)).at);
  const reset = async () => { await page.getByRole("button", { name: "Reset camera" }).click(); await page.waitForTimeout(700); };
  const closer = async (from: number, what: string) => expect.poll(away, { message: what }).toBeLessThan(from * 0.92);

  let far = await away();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await closer(far, "the button");
  await reset();
  expect(await away()).toBeCloseTo(far, 0);
  await canvas.evaluate((c) => { const b = c.getBoundingClientRect(); for (let i = 0; i < 4; i++) c.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 })); });
  await closer(far, "the mouse wheel");
  await reset();
  far = await away();
  await canvas.evaluate((c) => {
    const b = c.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    c.setPointerCapture = () => {}; c.releasePointerCapture = () => {};
    const e = (type: string, id: number, dx: number) => c.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", isPrimary: id === 1, bubbles: true, cancelable: true, clientX: x + dx, clientY: y }));
    e("pointerdown", 1, -30); e("pointerdown", 2, 30);
    for (let i = 1; i <= 6; i++) { e("pointermove", 1, -30 - 6 * i); e("pointermove", 2, 30 + 6 * i); }
    e("pointerup", 1, -66); e("pointerup", 2, 66);
  });
  await closer(far, "two fingers");
  await reset();

  const all = await picture(canvas);
  await page.getByRole("button", { name: "Muscles", exact: true }).click();
  await expect.poll(async () => (await picture(canvas)).red, { message: "a neutral body" }).toBeLessThan(all.red / 4);
  await page.getByRole("button", { name: "Muscles", exact: true }).click();
  await page.getByRole("button", { name: "Equipment", exact: true }).click();
  await expect.poll(async () => different(all.data, (await picture(canvas)).data), { message: "no bench and bar" }).toBeGreaterThan(0.03);
  await page.getByRole("button", { name: "Equipment", exact: true }).click();

  const still = (await player(page)).at;
  await page.getByRole("button", { name: "Turn automatically" }).click();
  await expect.poll(async () => Math.hypot(...(await player(page)).at.map((v, i) => v - still[i]))).toBeGreaterThan(0.3);
  await page.getByRole("button", { name: "Turn automatically" }).click();

  // Without the loop it stops on the last frame.
  await page.getByRole("button", { name: "Loop", exact: true }).click();
  await page.getByLabel("Playback speed").first().selectOption("2");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(async () => (await player(page)).playing, { timeout: 10_000 }).toBe(false);
  const end = await player(page);
  expect(end.frame).toBe(end.frames - 1);
});

test("without 3D graphics the written guide still works", async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...a: unknown[]) { return /webgl/.test(kind) ? null : (real as (...x: unknown[]) => unknown).call(this, kind, ...a); } as typeof real;
  });
  await signInFresh(page);
  await openLibrary(page, "Bench press");
  await page.getByRole("button", { name: /^Bench press/ }).first().click();
  await expect(page.getByText("3D preview is currently unavailable.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Common mistakes" })).toBeVisible();
  await page.getByRole("button", { name: "How to perform" }).click();
  await expect(page.getByText("Starting position")).toBeVisible();
});

test.describe("damaged files", () => {
  test.use({ serviceWorkers: "block" });
  test("a damaged or missing file gives a clear message and a retry that works", async ({ page }) => {
    await signInFresh(page);
    let broken = true;
    await page.route("**/clips/barbell-bench-press-male.bin", (r) => (broken ? r.fulfill({ body: "not a clip" }) : r.continue()));
    await openLibrary(page, "Bench press");
    await page.getByRole("button", { name: /^Bench press/ }).first().click();
    const alert = page.locator('[data-3d-state="error"]').getByRole("alert");
    await expect(alert).toContainText("Unable to load the demonstration. Please try again.");
    await expect(alert).not.toContainText(/bin|404|Error|undefined/);
    broken = false;
    await alert.getByRole("button", { name: "Try again" }).click();
    await ready(page);
    expect((await picture(page.locator("canvas"))).body).toBeGreaterThan(0.02);
  });
});

test("downloaded exercises play offline, in both themes", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Offline emulation with a service worker is only reliable in Chromium.");
  await signInFresh(page);
  await page.goto("trainer/");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  // Nothing of the 3D library is fetched or precached by using the app.
  const precached = await page.evaluate(async () => { const out: string[] = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) if (r.url.includes("/exercise3d/")) out.push(r.url); return out; });
  expect(precached).toEqual([]);
  await expect.poll(() => page.evaluate(async () => { const k = (await caches.keys()).find((x) => /^evolv-/.test(x)); return k ? (await (await caches.open(k)).keys()).length : 0; }), { timeout: 20_000 }).toBeGreaterThan(200);

  await openExercise(page, "Goblet squat");
  await page.getByRole("button", { name: /^Download \(/ }).click();
  await expect(page.getByText("Goblet squat is available offline.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Offline · Remove" })).toBeVisible();

  // Without a connection, in the open app: the downloaded one plays, another one says what it needs.
  await context.setOffline(true);
  const back = page.getByRole("button", { name: "Back to the list" });
  if (await back.isVisible()) await back.click();
  await page.getByLabel("Search exercises").fill("deadlift");
  await page.getByRole("button", { name: /^Deadlift/ }).first().click();
  await expect(page.locator('[data-3d-state="error"]')).toContainText("Connect to the internet to download this exercise.");
  await context.setOffline(false);
  await page.getByRole("button", { name: "Try again" }).click();
  await ready(page);

  // After a restart without a connection EVOLV has no records to show, but downloads still play.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "You are offline" })).toBeVisible();
  await page.getByRole("region", { name: "Downloaded exercises" }).getByRole("button", { name: "Goblet squat" }).click();
  await ready(page);
  const f = (await player(page)).frame;
  await expect.poll(async () => (await player(page)).frame).not.toBe(f);
  const dark = await picture(page.locator("canvas"));
  expect(dark.body).toBeGreaterThan(0.02);
  await page.evaluate(() => document.documentElement.classList.toggle("dark"));
  await page.waitForTimeout(300);
  expect(different(dark.data, (await picture(page.locator("canvas"))).data), "the view follows the theme").toBeGreaterThan(0.3);

});

test("opening, closing and switching quickly leaves nothing behind", async ({ page }) => {
  await signInFresh(page);
  await page.addInitScript(() => {
    const w = window as unknown as { contexts: WebGL2RenderingContext[] };
    w.contexts = [];
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...a: unknown[]) { const c = (real as (...x: unknown[]) => unknown).call(this, kind, ...a) as WebGL2RenderingContext | null; if (kind === "webgl2" && c && !w.contexts.includes(c)) w.contexts.push(c); return c; } as typeof real;
  });
  await openExercise(page, "Bench press");
  // Faster than anything can load: only the last one may appear.
  const next = page.getByRole("button", { name: "Next exercise" });
  for (let i = 0; i < 8; i++) await next.click();
  await ready(page);
  const name = await page.locator("canvas").getAttribute("aria-label");
  expect(name).toContain(await page.locator("h2").first().innerText().then((t) => t.slice(0, 6)));
  const early = await player(page);
  for (let i = 0; i < 6; i++) { await page.getByRole("button", { name: i % 2 ? "Next exercise" : "Previous exercise" }).click(); await ready(page); }
  const late = await player(page);
  expect(late.geometries).toBeLessThanOrEqual(early.geometries + 4);
  expect(late.textures).toBeLessThanOrEqual(early.textures + 1);

  for (let i = 0; i < 10; i++) {
    await page.getByRole("tab", { name: "Progress" }).click();
    await page.getByRole("tab", { name: "Exercise library" }).click();
    await page.getByLabel("Search exercises").fill("bench press");
    await page.getByRole("button", { name: /^Bench press/ }).first().click();
    await ready(page);
  }
  await page.getByRole("tab", { name: "Progress" }).click();
  await expect(page.locator("canvas")).toHaveCount(0);
  const live = await page.evaluate(() => (window as unknown as { contexts: WebGL2RenderingContext[] }).contexts.map((c) => c.isContextLost()));
  expect(live.length).toBeGreaterThanOrEqual(10);
  expect(live.filter((lost) => !lost)).toHaveLength(0);
});
