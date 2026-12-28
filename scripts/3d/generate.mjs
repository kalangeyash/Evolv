#!/usr/bin/env node
/**
 * Builds the 3D exercise data shared by the website and the iPhone app from
 * the pinned upstream files, EVOLV's exercise library and the reviewed
 * mapping (mapping.curated.json).
 *
 *   pnpm 3d:generate           write the files
 *   pnpm 3d:generate --check   fail if a committed file is out of date (CI)
 *   pnpm 3d:report             print the coverage only
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DATA_DIR, LOCK_FILE, PIN, ROOT, VERSION, importTs, readBuffer, readJson, requireAssets, sha256 } from "./common.mjs";

const dir = requireAssets();
const upstream = readJson(join(dir, "catalog.json"));
const lock = readJson(LOCK_FILE);
const curated = readJson(join(ROOT, "scripts/3d/mapping.curated.json"));
const { readClip, equipmentOf } = await importTs("src/lib/exercise3d/player/asset.ts");
const { EXERCISE_LIBRARY, MUSCLE_GROUP_OF } = await importTs("src/lib/training/library.ts");
const { DEFAULT_EXERCISES } = await importTs("src/lib/db/seed.ts");
const { normalizeText } = await importTs("src/lib/nutrition/search.ts");

/* ------------------------------------------------------------- catalog */

/** Equipment by EVOLV's names, from the exercise's own name first, then from what the clip draws. */
function equipmentFor(e, props) {
  const n = ` ${e.id.replace(/-/g, " ")} `;
  const has = (re) => re.test(n);
  const out = new Set();
  if (has(/ suspension /)) return ["suspension"];
  if (has(/ (treadmill|bike|cycling|ride|elliptical|arc trainer|stair climber|versaclimber|rowing machine|rowing|ski erg) /)) return ["cardio-machine"];
  if (has(/ (dumbbell|arnold|zottman|devil press|man maker|tate press|spider curl) /) || props.some((p) => /dumbbell/.test(p))) out.add("dumbbells");
  if (has(/ (kettlebell) /) || props.some((p) => /kettlebell/.test(p))) out.add("kettlebell");
  if (has(/ (cable) /) || props.some((p) => /cable-column|lat-pulldown|seated-row/.test(p))) out.add("cables");
  if (has(/ (band|banded) /)) out.add("resistance-bands");
  if (has(/ (machine|smith|lever|hammer strength|pec deck|selectorized|pendulum) /) || props.some((p) => /^gym-(ab-crunch|biceps-curl|hack-squat|iso|leg|smith|chest|shoulder|pec|hip|calf|glute|lat-machine|assist|torso)/.test(p))) out.add("machines");
  if (has(/ (barbell|ez bar|landmine|clean|snatch|jerk|deadlift|zercher|pendlay|yates|meadows|jm press|bradford|z press|good mornings|front squat|trap bar) /) || props.some((p) => /^(bar|bar-|ez|cambered|gym-held-(bar|ez|trapbar))/.test(p))) if (!out.size) out.add("barbell");
  if (!out.has("machines") && (has(/ (pull ups?|chin ups?|muscle up|hang|hanging|toes to bar) /) || props.some((p) => /pull-?up/.test(p)))) out.add("pull-up-bar");
  if (!out.size && (props.length || has(/ (plate|medicine ball|wall ball|box|rope|sled|roller|towel|backpack|stability ball|slider|parallel bar|dip bar|bench|foam roller|broomstick) /)) && has(/ (plate|medicine ball|wall ball|rope|ropes|sled|roller|backpack|stability ball|slider|foam roller|broomstick) /)) out.add("other");
  if (!out.size) out.add("bodyweight");
  // A machine drawn with a cable column is still one machine to the person using it.
  if (has(/ (machine|lever) /) && out.has("machines")) out.delete("cables");
  if (!out.has("machines") && props.some((p) => /bench/.test(p))) out.add("bench");
  return [...out];
}

const POWER = / (clean|snatch|jerk|jump|bounds?|bound|hop|hops|burpee|thrusts|devil|maker|get up|swing|throw|wall ball|plyometric|skater|landing) /;
/** Coarse movement type for filtering, from upstream's own grouping and the working muscles. */
function movementFor(e) {
  const n = ` ${e.id.replace(/-/g, " ")} `;
  const top = e.muscles[0].name;
  if (e.set === "r_cardio" || / (jumping jack|jump rope) /.test(n)) return "Cardio";
  if (e.set === "q_mobility" || / (stretch|pass throughs|dislocates|arm circles|rotation test) /.test(n)) return "Mobility";
  if (e.set === "n_power" || POWER.test(n)) return "Power";
  if (e.set === "m_core" || ["Core", "Obliques"].includes(top)) return "Core";
  if (/ carry /.test(n)) return "Carry";
  if (/ (lunge|lunges|step up|step ups|split squat|step down) /.test(n)) return "Lunge";
  if (/ (squat|leg press|single leg press|wall sit) /.test(n) || e.set === "a_squat") return "Squat";
  if (e.set === "d_hinge" || / (deadlift|deadlifts|hinge|thrust|bridge|good mornings?|back extension|frog pump) /.test(n)) return "Hinge";
  if (["Chest", "Front Delts", "Triceps", "Side Delts"].includes(top)) return / (press|push up|push ups|dips?|jm) /.test(n) ? "Push" : "Isolation";
  if (["Lats", "Upper Back", "Traps", "Rear Delts"].includes(top)) return / (row|rows|pull up|pull ups|chin ups|pulldown|muscle up|pull) /.test(n) && !/ fly /.test(n) ? "Pull" : "Isolation";
  return "Isolation";
}

const size = (f) => {
  const e = lock.files[f];
  if (!e) throw new Error(`Missing dependency ${f}`);
  return e[0];
};
const pair = (p) => size(`${p}.bin`) + size(`${p}.json`);
/** Upstream lists a muscle twice for a few exercises; the second has no surface on the body, so it can only be the last. */
function musclesOf(e) {
  const out = [];
  e.muscles.forEach((m, i) => {
    const same = out.find((x) => x.name === m.name);
    if (!same) { out.push({ ...m }); return; }
    if (i !== e.muscles.length - 1) throw new Error(`${e.id}: ${m.name} is listed twice, and not last, which would shift the painted muscles`);
    same.share = Math.max(same.share, m.share);
  });
  return out;
}
const equipment = {}, rigs = {};
const exercises = upstream.map((e) => {
  const need = ["male", "female"].map((sex) => {
    const h = readClip(readBuffer(join(dir, `clips/${e.id}-${sex}.bin`))).header;
    const gear = equipmentOf(h).sort();
    for (const g of gear) equipment[g] = pair(`equipment/${g}`);
    rigs[h.rig] = pair(`rigs/${h.rig}`);
    if (!h.rig.endsWith(`-${sex}`)) throw new Error(`${e.id}: unexpected rig ${h.rig}`);
    return { rig: h.rig, gear, bytes: size(`clips/${e.id}-${sex}.bin`), props: gear.length + (h.parts?.length ?? 0) > 0 };
  });
  return {
    id: e.id, name: curated.titles[e.id] ?? e.name, frames: e.frames, fps: e.fps,
    movement: curated.movement[e.id] ?? movementFor(e), equipment: curated.equipment[e.id] ?? equipmentFor(e, need[0].gear),
    muscles: musclesOf(e), mistakes: e.mistakes, hasEquipment: need[0].props,
    male: { rig: need[0].rig, gear: need[0].gear, bytes: need[0].bytes }, female: { rig: need[1].rig, gear: need[1].gear, bytes: need[1].bytes },
  };
});
for (const id of [...Object.keys(curated.equipment), ...Object.keys(curated.movement), ...Object.keys(curated.titles)]) if (!exercises.some((e) => e.id === id)) throw new Error(`mapping.curated.json: upstream has no "${id}"`);
const byId = new Map(exercises.map((e) => [e.id, e]));

/* ------------------------------------------------------------- mapping */

const check = (id, where) => { if (id && !byId.has(id)) throw new Error(`${where}: upstream has no "${id}"`); return id; };
const guides = {}, names = {}, origin = {}, report = { exact: [], alias: [], manual: [], ambiguous: [], conflicts: [] };
/** First claim wins; a different later claim is reported, never silently used. */
const claim = (name, id, why) => {
  const k = normalizeText(name);
  if (!k) return;
  if (k in names) { if (names[k] !== id) report.conflicts.push([name, names[k], id, why]); return; }
  names[k] = id;
  origin[k] = why;
};
const libraryIds = new Set(EXERCISE_LIBRARY.map((g) => g.id));
for (const id of Object.keys(curated.guides)) if (!libraryIds.has(id)) throw new Error(`mapping.curated.json: EVOLV has no exercise "${id}"`);
for (const g of EXERCISE_LIBRARY) {
  const c = curated.guides[g.id];
  if (!c) throw new Error(`"${g.id}" is not reviewed. Add it to mapping.curated.json (animation, or null with a reason).`);
  const id = check(c.animation, g.id);
  if (!id && !c.reason) throw new Error(`${g.id}: say why it has no animation`);
  if (id) {
    const variants = Object.fromEntries(Object.entries(c.variants ?? {}).map(([q, v]) => {
      if (!g.equipment.includes(q)) throw new Error(`${g.id}: variant ${q} is not in the guide's equipment`);
      return [q, check(v, g.id)];
    }));
    guides[g.id] = { animation: id, ...(Object.keys(variants).length ? { variants } : {}) };
  }
  for (const [n, v] of Object.entries(c.elsewhere ?? {})) claim(n, check(v, g.id), `${g.id}, reviewed`);
  claim(g.name, id, `${g.id}, name`);
  for (const n of c.aliases ?? []) claim(n, id, `${g.id}, alias`);
  const covered = new Set([...(c.aliases ?? []), ...Object.keys(c.elsewhere ?? {})].map(normalizeText));
  const open = g.aliases.filter((a) => !covered.has(normalizeText(a)) && normalizeText(a) !== normalizeText(g.name));
  const undecided = open.filter((a) => !(id && normalizeText(byId.get(id).name) === normalizeText(a)));
  if (id && undecided.length) throw new Error(`${g.id}: decide about the alias(es) ${undecided.join(", ")}`);
  const how = !id ? "ambiguous" : normalizeText(byId.get(id).name) === normalizeText(g.name) ? "exact" : g.aliases.some((a) => normalizeText(a) === normalizeText(byId.get(id).name)) ? "alias" : "manual";
  report[how].push([g, id, c.reason ?? ""]);
}
for (const [n, id] of Object.entries(curated.names)) claim(n, check(id, n), "reviewed name");
// A demonstration nobody can open by its own name could not be found again after logging it.
for (const e of exercises) if ((names[normalizeText(e.name)] ?? e.id) !== e.id) throw new Error(`${e.id}: "${e.name}" already means something else in EVOLV. Give it its own title in mapping.curated.json.`);
for (const e of exercises) { claim(e.name, e.id, "upstream name"); claim(e.id.replace(/-/g, " "), e.id, "upstream id"); }
for (const k of Object.keys(names)) if (names[k] === null) names[k] = ""; // reviewed, and deliberately without a demonstration

// Exercises EVOLV's library does not have yet, offered for browsing and logging.
const used = new Set(Object.values(guides).flatMap((g) => [g.animation, ...Object.values(g.variants ?? {})]));
const fresh = exercises.filter((e) => !used.has(e.id));
const guideOf = Object.fromEntries(Object.entries(guides).flatMap(([g, m]) => [m.animation, ...Object.values(m.variants ?? {})].map((a) => [a, g])));

const catalog = {
  version: VERSION, commit: PIN.commit,
  manifestSha256: sha256(JSON.stringify({ version: VERSION, files: lock.files })),
  skins: { male: size("skins/male.jpg"), female: size("skins/female.jpg") }, rigs, equipment,
  guides, guideOf, names, exercises,
};

/* -------------------------------------------------------------- report */

const total = EXERCISE_LIBRARY.length, mapped = Object.keys(guides).length;
const seeds = DEFAULT_EXERCISES.map((s) => [s.name, names[normalizeText(s.name)] || null]);
const pct = (a, b) => `${((100 * a) / b).toFixed(1)}%`;
const mistakes = exercises.reduce((a, e) => a + e.mistakes.length, 0);
const dupes = exercises.length - new Set(exercises.map((e) => normalizeText(e.name))).size;
const row = (r) => `| ${r[0].name} (\`${r[0].id}\`) | ${r[1] ? `${byId.get(r[1]).name} (\`${r[1]}\`)` : "none"} | ${r[2] || ""} |`;
const table = (rows) => (rows.length ? `| EVOLV exercise | Demonstration | Note |\n|---|---|---|\n${rows.map(row).join("\n")}\n` : "None.\n");
const count = (f) => Object.entries(exercises.flatMap(f).reduce((a, k) => ((a[k] = (a[k] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ");
const md = `# Mapping report

Generated by \`pnpm 3d:generate\`. Do not edit. How the mapping works: [EXERCISE_MAPPING.md](EXERCISE_MAPPING.md).

| | |
|---|---|
| Upstream version | ${VERSION} |
| EVOLV library exercises | ${total} |
| Upstream exercises | ${exercises.length} |
| Exact name matches | ${report.exact.length} |
| Alias matches | ${report.alias.length} |
| Manually verified matches | ${report.manual.length} |
| Unmatched or ambiguous, kept with their written guide | ${report.ambiguous.length} |
| **Library coverage** | **${mapped} of ${total} (${pct(mapped, total)})** |
| Default exercises of a new account with a demonstration | ${seeds.filter((s) => s[1]).length} of ${seeds.length} |
| Extra demonstrations for another equipment of the same exercise | ${Object.values(guides).reduce((a, g) => a + Object.keys(g.variants ?? {}).length, 0)} |
| Newly available exercises (3D only, not used by the planner) | ${fresh.length} |
| Duplicate upstream names | ${dupes} |
| Missing asset dependencies | 0 (generation fails otherwise) |
| Names that open a demonstration | ${Object.values(names).filter(Boolean).length} |

Every clip exists for both bodies; ${exercises.filter((e) => e.mistakes.length).length} of ${exercises.length} exercises have common mistakes (${mistakes} in all); ${exercises.filter((e) => e.muscles.length).length} have muscle highlighting; ${exercises.filter((e) => e.hasEquipment).length} draw equipment.

Equipment: ${count((e) => e.equipment)}.
Movement: ${count((e) => [e.movement])}.

## Exact matches

${table(report.exact)}
## Alias matches

${table(report.alias)}
## Manually verified matches

${table(report.manual)}
## Unmatched or ambiguous

${table(report.ambiguous)}
## Names claimed twice

The first meaning is used. EVOLV's own reviewed names come before upstream's.

${report.conflicts.length ? `| Name | Used for | Not used for |\n|---|---|---|\n${report.conflicts.map(([n, a, b]) => `| ${n} | ${a || "no demonstration"} | ${b || "no demonstration"} |`).join("\n")}\n` : "None.\n"}
## Newly available exercises

${fresh.map((e) => e.name).join(", ")}.
`;

console.log(`${VERSION}: ${exercises.length} upstream exercises; EVOLV library ${mapped}/${total} mapped (${pct(mapped, total)}): ${report.exact.length} exact, ${report.alias.length} alias, ${report.manual.length} reviewed; ${report.ambiguous.length} without; ${fresh.length} new; ${report.conflicts.length} name conflicts settled.`);
if (process.argv.includes("--report")) process.exit(0);

const json = `{\n${Object.entries(catalog).map(([k, v]) => `${JSON.stringify(k)}: ${k === "exercises" ? `[\n${v.map((e) => JSON.stringify(e)).join(",\n")}\n]` : JSON.stringify(v)}`).join(",\n")}\n}\n`;
const ios = join(ROOT, "ios/EVOLVSyncKit/Sources/EVOLVSyncKit/Resources");
/*
 * What the iPhone app needs besides the catalog, from the website's own
 * code: the written guides, EVOLV's muscle groups, and names with the
 * demonstration the website opens for them. The Swift version of the lookup
 * is checked against those (swift run evolv-sync-checks).
 */
const web = await importTs("src/lib/exercise3d/catalog.ts");
const probe = [
  ...EXERCISE_LIBRARY.flatMap((g) => [[g.name], ...g.aliases.map((a) => [a])]), ...DEFAULT_EXERCISES.map((e) => [e.name, e.equipment]),
  ...Object.keys(names).filter((_, i) => i % 12 === 0).map((n) => [n]),
  ["Bench press", "Dumbbells"], ["Bench press", "Cable"], ["Front squat", "Cable"], ["Pull-ups", "Bodyweight"], ["Lunges", "Barbell"], ["bnch press"], ["press"], [""], ["  BENCH-press "], ["Développé & couché"],
];
const app = {
  muscles: Object.fromEntries(Object.entries(web.EVOLV_MUSCLE).map(([n, m]) => [n, { muscle: m, group: web.muscleGroupOf(n) }])),
  guides: EXERCISE_LIBRARY.map(({ id, name, aliases, primary, secondary, equipment: gear, difficulty, kind, setup, steps, breathing, rom, mistakes, safety, alternatives }) => ({ id, name, aliases, primary, secondary, equipment: gear, difficulty, kind, group: MUSCLE_GROUP_OF[primary[0]], setup, steps, breathing, rom, mistakes, safety, alternatives })),
  vectors: probe.map(([n, q]) => [n, q ?? "", web.resolveName(catalog, n, q)?.exercise.id ?? ""]),
};
const outputs = {
  [join(ios, "exercise3d-app.json")]: `{\n${Object.entries(app).map(([k, v]) => `${JSON.stringify(k)}: ${Array.isArray(v) ? `[\n${v.map((e) => JSON.stringify(e)).join(",\n")}\n]` : JSON.stringify(v)}`).join(",\n")}\n}\n`,
  [join(DATA_DIR, "catalog.json")]: json,
  [join(ios, "exercise3d-catalog.json")]: json,
  [join(ios, "exercise3d-licenses.json")]: readFileSync(join(DATA_DIR, "licenses.json"), "utf8"),
  [join(ROOT, "docs/3d-exercises/mapping-report.md")]: md,
};
let stale = 0;
for (const [f, text] of Object.entries(outputs)) {
  if (process.argv.includes("--check")) {
    if (!existsSync(f) || readFileSync(f, "utf8") !== text) { console.error(`Out of date: ${f.replace(`${ROOT}/`, "")}. Run \`pnpm 3d:generate\` and commit the result.`); stale++; }
  } else {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, text);
  }
}
process.exit(stale ? 1 : 0);
