import { chromium, expect, test, type Page } from "@playwright/test";
import { signInFresh } from "./auth";

/**
 * Measures the 3D demonstrations; not a pass/fail test. Off unless asked for:
 *   EVOLV_MEASURE=1 pnpm exec playwright test e2e/exercise3d.measure.spec.ts --project=desktop --project=mobile --workers=1
 * EVOLV_SOFTWARE=1 draws without a graphics card (SwiftShader), as a worst case.
 * Results are recorded in docs/3d-exercises/PERFORMANCE.md.
 */
test.skip(!process.env.EVOLV_MEASURE, "set EVOLV_MEASURE=1");
test.setTimeout(180_000);

const ready = (page: Page) => expect(page.locator('[data-3d-state="ready"]')).toBeVisible({ timeout: 60_000 });

test("measure", async ({ contextOptions, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL }, info) => {
  test.skip(info.project.use.defaultBrowserType !== undefined && info.project.use.defaultBrowserType !== "chromium", "Chromium only");
  const browser = await chromium.launch({ args: process.env.EVOLV_SOFTWARE ? [] : process.platform === "darwin" ? ["--use-angle=metal"] : [] });
  const context = await browser.newContext({ ...contextOptions, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL });
  const page = await context.newPage();
  // A frame counts when something was drawn between two animation frames.
  await page.addInitScript(() => {
    const w = window as unknown as { drawn: number };
    w.drawn = 0;
    let dirty = false;
    const draw = WebGL2RenderingContext.prototype.drawElements;
    WebGL2RenderingContext.prototype.drawElements = function (...a) { dirty = true; return draw.apply(this, a); };
    const loop = () => { if (dirty) { w.drawn++; dirty = false; } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  });
  const cdp = await context.newCDPSession(page);
  let requests3d = 0;
  page.on("request", (r) => { if (r.url().includes("/exercise3d/")) requests3d++; });
  const out: Record<string, unknown> = { project: info.project.name, software: !!process.env.EVOLV_SOFTWARE };

  await signInFresh(page);
  for (const p of ["nutrition/", "body/", "workouts/", "settings/"]) { await page.goto(p); await page.waitForTimeout(1500); }
  out["3D files requested on other pages"] = requests3d;

  const open = async () => {
    await page.goto("trainer/");
    await page.getByRole("tab", { name: "Exercise library" }).click();
    await page.getByLabel("Search exercises").fill("Bench press");
    const row = page.getByRole("button", { name: /^Bench press/i }).first();
    await row.waitFor();
    await page.waitForTimeout(1500);
    const t = Date.now();
    await row.click();
    await ready(page);
    return Date.now() - t;
  };
  out.firstLoadMs = await open();
  out.cachedLoadMs = await open();

  const fps = async () => {
    const a = await page.evaluate(() => [(window as unknown as { drawn: number }).drawn, performance.now()]);
    await page.waitForTimeout(5000);
    const b = await page.evaluate(() => [(window as unknown as { drawn: number }).drawn, performance.now()]);
    return Math.round((10_000 * (b[0] - a[0])) / (b[1] - a[1])) / 10;
  };
  await page.waitForTimeout(1500);
  out.fps = await fps();

  const heap = async () => { await cdp.send("HeapProfiler.collectGarbage"); return Math.round((await cdp.send("Runtime.getHeapUsage")).usedSize / 1024 / 102.4) / 10; };
  const cycle = async () => {
    await page.getByRole("tab", { name: "Live workout" }).click();
    await expect(page.locator("canvas")).toHaveCount(0);
    await page.getByRole("tab", { name: "Exercise library" }).click();
    await page.getByLabel("Search exercises").fill("Bench press");
    await page.getByRole("button", { name: /^Bench press/i }).first().click();
    await ready(page);
  };
  const memory: number[] = [];
  for (let i = 0; i < 24; i++) { await cycle(); if (i % 6 === 5) memory.push(await heap()); }
  out["heap MB after 6, 12, 18, 24 openings"] = memory;
  console.log(JSON.stringify(out));
  await browser.close();
});
