// @vitest-environment node
/**
 * Runs the bundled EVOLV Core (the exact file the iOS app ships) in a bare
 * JavaScript context like JavaScriptCore's (no fetch, timers, crypto,
 * console or process), against an in-memory PostgREST stand-in. Checks the
 * native contract end to end: account set-up, writes through evolv_apply,
 * screen models, and the Gemini JSON import.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import vm from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

const BUNDLE = resolve(process.cwd(), "ios/EVOLVSyncKit/Sources/EVOLVSyncKit/Resources/evolv-core.js");

type Row = Record<string, unknown>;

/** Just enough PostgREST + evolv_apply semantics for the core's requests. */
class FakeServer {
  tables = new Map<string, Row[]>();
  rpcs: { fn: string; args: Row }[] = [];
  offline = false;

  rows(t: string) {
    if (!this.tables.has(t)) this.tables.set(t, []);
    return this.tables.get(t)!;
  }

  handle(raw: string): string {
    const req = JSON.parse(raw) as { method: string; path: string; body?: string; headers?: Record<string, string> };
    if (this.offline) return JSON.stringify({ status: 0, body: "", networkError: "The Internet connection appears to be offline." });
    const [path, query = ""] = req.path.split("?");
    const parts = path.split("/");
    if (parts[2] === "rpc") return this.rpc(parts[3], req.body ? JSON.parse(req.body) : {});
    const table = parts[2];
    if (table.startsWith("health_")) return JSON.stringify({ status: 404, body: JSON.stringify({ code: "PGRST205", message: "not found" }) });
    let rows = [...this.rows(table)];
    let offset = 0;
    let limit = Infinity;
    let order: string[] = [];
    for (const kv of query.split("&").filter(Boolean)) {
      const i = kv.indexOf("=");
      const k = decodeURIComponent(kv.slice(0, i));
      const v = decodeURIComponent(kv.slice(i + 1));
      if (k === "select") continue;
      if (k === "offset") offset = Number(v);
      else if (k === "limit") limit = Number(v);
      else if (k === "order") order = v.split(",");
      else rows = rows.filter((r) => FakeServer.match(r[k], v));
    }
    rows.sort((a, b) => {
      for (const o of order) {
        const [c, dir] = o.split(".");
        const x = a[c] as string | number | null;
        const y = b[c] as string | number | null;
        if (x === y) continue;
        if (x === null) return 1;
        if (y === null) return -1;
        return (x < y ? -1 : 1) * (dir === "desc" ? -1 : 1);
      }
      return 0;
    });
    const page = rows.slice(offset, offset + limit);
    if (req.method === "HEAD") return JSON.stringify({ status: 200, body: "", contentRange: `*/${rows.length}` });
    return JSON.stringify({ status: 200, body: JSON.stringify(page) });
  }

  static unquote(s: string) {
    return s.startsWith('"') ? s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\") : s;
  }

  static match(value: unknown, spec: string): boolean {
    const dot = spec.indexOf(".");
    const op = spec.slice(0, dot);
    const arg = spec.slice(dot + 1);
    const v = value === null || value === undefined ? null : String(value);
    switch (op) {
      case "eq":
        return v === FakeServer.unquote(arg);
      case "neq":
        return v !== FakeServer.unquote(arg);
      case "gte":
        return v !== null && v >= arg;
      case "lte":
        return v !== null && v <= arg;
      case "gt":
        return v !== null && v > arg;
      case "lt":
        return v !== null && v < arg;
      case "is":
        return arg === "null" ? v === null : v === arg;
      case "in":
        return (arg.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g) ?? []).map(FakeServer.unquote).includes(v ?? "");
      default:
        throw new Error(`Unsupported filter ${op}`);
    }
  }

  rpc(fn: string, args: Row): string {
    this.rpcs.push({ fn, args });
    if (fn !== "evolv_apply") return JSON.stringify({ status: 200, body: JSON.stringify(fn === "evolv_usage" ? { counts: {} } : null) });
    const now = new Date().toISOString();
    const out: Row[] = [];
    for (const op of args.ops as Row[]) {
      const t = this.rows(op.table as string);
      let count = 0;
      switch (op.op) {
        case "insert":
        case "insert_ignore":
        case "upsert":
          for (const r of op.rows as Row[]) {
            const i = t.findIndex((x) => x.id === r.id);
            if (i >= 0 && op.op !== "upsert") continue;
            const row = args.preserve_timestamps ? r : { ...r, created_at: now, updated_at: now };
            if (i >= 0) t[i] = row;
            else t.push(row);
            count++;
          }
          break;
        case "update": {
          const r = t.find((x) => x.id === op.id);
          if (r) {
            Object.assign(r, op.patch, { updated_at: now });
            count = 1;
          }
          break;
        }
        case "delete":
          for (const id of op.ids as string[]) {
            const i = t.findIndex((x) => x.id === id);
            if (i >= 0) {
              t.splice(i, 1);
              count++;
            }
          }
          if (op.table === "workout_sessions") {
            const ex = this.rows("workout_exercises");
            this.tables.set("workout_exercises", ex.filter((e) => !(op.ids as string[]).includes(e.session_id as string)));
          }
          break;
        case "delete_where": {
          const m = op.match as Row;
          const keep = t.filter((x) => !Object.entries(m).every(([k, v]) => x[k] === v));
          count = t.length - keep.length;
          this.tables.set(op.table as string, keep);
          break;
        }
        default:
          throw new Error(`Unsupported op ${String(op.op)}`);
      }
      out.push({ op: op.op, table: op.table, count });
    }
    return JSON.stringify({ status: 200, body: JSON.stringify(out) });
  }
}

interface Core {
  call(name: string, args: string): Promise<string>;
  HANDLER_NAMES: string[];
}

let server: FakeServer;
let core: Core;

async function call<T = unknown>(name: string, args: Row = {}): Promise<T> {
  const res = JSON.parse(await core.call(name, JSON.stringify(args)));
  if (!res.ok) throw new Error(`${name}: ${res.error.name}: ${res.error.message}`);
  return res.value as T;
}

beforeEach(() => {
  server = new FakeServer();
  // A context with nothing but the language built-ins and Intl, like JavaScriptCore.
  const ctx = vm.createContext({});
  vm.runInContext("delete globalThis.console;", ctx);
  ctx.__evolvHost = {
    request: (r: string) => Promise.resolve(server.handle(r)),
    uuid: () => randomUUID(),
    setTimeout: (fn: () => void, ms: number) => void setTimeout(fn, ms),
    log: () => {},
    userId: () => "00000000-0000-4000-8000-000000000001",
  };
  vm.runInContext(readFileSync(BUNDLE, "utf8"), ctx, { filename: "evolv-core.js" });
  core = vm.runInContext("EVOLVCore", ctx) as Core;
});

describe("EVOLV Core bundle", () => {
  it("runs without Node or browser globals and exposes the native API", async () => {
    expect(core.HANDLER_NAMES).toContain("screen.day");
    expect(core.HANDLER_NAMES).toContain("import.commit");
    expect(await call("account.status")).toEqual({ initialized: false });
  });

  it("sets up a new account with the website's defaults", async () => {
    await call("account.startFresh");
    expect(await call("account.status")).toEqual({ initialized: true });
    expect(server.rows("profiles")).toHaveLength(1);
    expect(server.rows("goal_versions")[0]).toMatchObject({ calories: 2000, protein: 100, effective_from: "1970-01-01" });
    // BUG-011: no personal defaults.
    expect(server.rows("profiles")[0]).toMatchObject({ height_cm: null, primary_goal: "" });
    expect(server.rows("exercise_library").length).toBeGreaterThan(5);
  });

  it("adds, edits and deletes food with the website's validation", async () => {
    await call("account.startFresh");
    const input = { date: "2026-12-08", time: "08:30", mealCategory: "breakfast", mealLabel: null, mealName: "Oats with whey", description: null, quantity: "1 bowl", brand: null, foodScore: null, foodScoreScale: null, notes: null, calories: 420, protein: 32, carbs: 55, fat: 8, fiber: 7 };
    const id = await call<string>("food.add", { input });
    let day = await call<{ nutrition: { totals: Row; progress: Row[] }; meals: { category: string }[] }>("screen.day", { date: "2026-12-08" });
    expect(day.nutrition.totals).toMatchObject({ calories: 420, protein: 32 });
    expect(day.nutrition.progress.find((p) => p.key === "calories")).toMatchObject({ target: 2000, remaining: 1580 });
    expect(day.meals.map((m) => m.category)).toEqual(["breakfast"]);

    await call("food.update", { id, patch: { calories: 450 } });
    day = await call("screen.day", { date: "2026-12-08" });
    expect(day.nutrition.totals.calories).toBe(450);

    const bad = JSON.parse(await core.call("food.add", JSON.stringify({ input: { ...input, time: "25:00" } })));
    expect(bad).toMatchObject({ ok: false, error: { name: "ValidationError", message: "Time must be in HH:mm format." } });

    await call("food.delete", { id });
    day = await call("screen.day", { date: "2026-12-08" });
    expect(day.nutrition.totals.calories).toBeNull();
  });

  it("logs weight and a strength session, and reports records", async () => {
    await call("account.startFresh");
    await call("weight.add", { date: "2026-12-01", weightKg: 90.4 });
    await call("weight.add", { date: "2026-12-08", weightKg: 89.6 });
    const body = await call<{ latest: Row; weights: Row[] }>("screen.body", { date: "2026-12-08" });
    expect(body.latest).toMatchObject({ date: "2026-12-08", weightKg: 89.6 });
    expect(body.weights).toHaveLength(2);

    await call("workout.save", {
      draft: {
        date: "2026-12-08", startTime: "18:00", name: "Push", type: "strength", durationMin: 60, distanceKm: null, calories: null, avgHeartRate: null, avgSpeedKmh: null, notes: null,
        exercises: [{ exerciseId: null, name: "Bench press", muscleGroup: "Chest", notes: null, sets: [{ reps: 8, weightKg: 60, restSec: null, notes: null }, { reps: 6, weightKg: 70, restSec: null, notes: null }] }],
      },
    });
    const t = await call<{ sessions: { exercises: { sets: Row[] }[]; volumeKg: number }[]; records: Row[] }>("screen.training");
    expect(t.sessions[0].exercises[0].sets).toHaveLength(2);
    expect(t.sessions[0].volumeKg).toBe(900);
    expect(t.records[0]).toMatchObject({ name: "Bench press", maxWeight: { weightKg: 70 } });
  });

  it("imports a Gemini JSON report through preview and commit", async () => {
    await call("account.startFresh");
    const report = {
      schema: "evolv.v2",
      report_type: "meal_log",
      date: "2026-12-08",
      time: "13:10",
      timezone: "Asia/Kolkata",
      entries: [
        { entry_number: 1, time: "13:00", meal_category: "lunch", meal_name: "Dal rice", quantity: "1 plate", nutrition: { calories: 520, protein: 18, carbs: 85, fat: 10, fiber: 9 }, approximate: [] },
      ],
      day_totals: { entries_count: 1, consumed: { calories: 520, protein: 18, carbs: 85, fat: 10, fiber: 9 }, targets: { calories: 2250, protein: 155, carbs: 220, fat: 70, fiber: 32 } },
    };
    const text = "Here is your log.\n```json\n" + JSON.stringify(report) + "\n```";
    const preview = await call<{ session: string; mode: string; canImport: boolean; report: { entries: Row[] } }>("import.preview", { text });
    expect(preview).toMatchObject({ mode: "new", canImport: true });
    expect(preview.report.entries[0]).toMatchObject({ mealName: "Dal rice", calories: 520 });

    const result = await call<{ added: { food: number } }>("import.commit", { session: preview.session, mode: preview.mode });
    expect(result.added.food).toBe(1);
    const day = await call<{ food: Row[]; imports: Row[] }>("screen.day", { date: "2026-12-08" });
    expect(day.food[0]).toMatchObject({ mealName: "Dal rice", source: "import", entryNumber: 1 });
    expect(day.imports).toHaveLength(1);

    // The same reply again: the preview flags it and defaults to no choice.
    const again = await call<{ duplicates: { identical: boolean }; mode: string | null }>("import.preview", { text });
    expect(again.duplicates.identical).toBe(true);
    expect(again.mode).toBeNull();
  });

  it("reports offline as a network error with nothing saved", async () => {
    await call("account.startFresh");
    server.offline = true;
    const res = JSON.parse(await core.call("weight.add", JSON.stringify({ date: "2026-12-08", weightKg: 80 })));
    expect(res.ok).toBe(false);
    expect(res.error.message).toMatch(/could not reach the cloud database/i);
  }, 20_000);

  it("builds every screen on an empty account", async () => {
    await call("account.startFresh");
    for (const [name, args] of [
      ["screen.day", { date: "2026-12-08" }],
      ["screen.nutrition", { mode: "week", anchor: "2026-12-08" }],
      ["screen.activity", { date: "2026-12-08", days: 30 }],
      ["screen.body", { date: "2026-12-08" }],
      ["screen.sleep", { date: "2026-12-08", days: 30 }],
      ["screen.training", {}],
      ["screen.insights", { date: "2026-12-08" }],
      ["screen.calendar", { month: "2026-12-08" }],
      ["screen.goals", { date: "2026-12-08" }],
      ["screen.profile", {}],
      ["screen.health", {}],
      ["screen.imports", {}],
    ] as const) {
      await expect(call(name, args), name).resolves.toBeTruthy();
    }
  });
});
