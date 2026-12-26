/**
 * Deterministic workout planner. The same inputs always give the same plan,
 * and every choice carries a reason. The plan is a starting point the user
 * can edit freely.
 */
import type { Equipment, ExperienceLevel, Weekday } from "@/lib/profile/profile";
import { availableWith, stressesFromLimitations, type ExerciseGuide, type Muscle, type MovementPattern } from "./library";

export type SplitKind = "full-body" | "upper-lower" | "push-pull-legs" | "bro-split";
export type TrainingFocus = "strength" | "hypertrophy" | "general";

export interface PlannerInput {
  experience: ExperienceLevel;
  daysPerWeek: number;
  sessionMinutes: number;
  equipment: Equipment[];
  focus: TrainingFocus;
  limitations: string[];
  split?: SplitKind;
  /** Preferred weekdays (0 = Sunday); used to place sessions. */
  preferredDays?: Weekday[];
}

export interface PlannedExercise {
  exerciseId: string;
  name: string;
  sets: number;
  repMin: number;
  repMax: number;
  restSec: number;
  reason: string;
}

export interface PlannedDay {
  label: string;
  weekday: Weekday | null;
  exercises: PlannedExercise[];
  estimatedMinutes: number;
  trimmed: string[];
}

export interface WorkoutPlan {
  split: SplitKind;
  days: PlannedDay[];
  weeklySets: Partial<Record<Muscle, number>>;
  reasons: string[];
  warnings: string[];
}

type Slot = { patterns: MovementPattern[]; muscle?: Muscle; label: string };

const S = {
  hPush: { patterns: ["horizontal-push"], label: "Horizontal press" },
  vPush: { patterns: ["vertical-push"], label: "Overhead press" },
  hPull: { patterns: ["horizontal-pull"], muscle: "upper-back", label: "Row" },
  vPull: { patterns: ["vertical-pull"], label: "Vertical pull" },
  squat: { patterns: ["squat"], label: "Squat pattern" },
  hinge: { patterns: ["hinge"], label: "Hip hinge" },
  lunge: { patterns: ["lunge"], label: "Single-leg" },
  chestIso: { patterns: ["chest-isolation"], label: "Chest isolation" },
  sideDelt: { patterns: ["shoulder-isolation"], muscle: "side-delts", label: "Side delts" },
  rearDelt: { patterns: ["horizontal-pull", "shoulder-isolation"], muscle: "rear-delts", label: "Rear delts" },
  biceps: { patterns: ["elbow-flexion"], label: "Biceps" },
  triceps: { patterns: ["elbow-extension"], label: "Triceps" },
  quadIso: { patterns: ["knee-extension"], label: "Quads isolation" },
  hamIso: { patterns: ["knee-flexion", "hinge"], muscle: "hamstrings", label: "Hamstrings" },
  calves: { patterns: ["calf-raise"], label: "Calves" },
  core: { patterns: ["core"], label: "Core" },
} satisfies Record<string, Slot>;

const DAY_TEMPLATES: Record<SplitKind, { label: string; slots: Slot[] }[]> = {
  "full-body": [
    { label: "Full body A", slots: [S.squat, S.hPush, S.hPull, S.hinge, S.sideDelt, S.core] },
    { label: "Full body B", slots: [S.hinge, S.vPush, S.vPull, S.lunge, S.biceps, S.triceps] },
    { label: "Full body C", slots: [S.lunge, S.hPush, S.hPull, S.hamIso, S.rearDelt, S.calves] },
  ],
  "upper-lower": [
    { label: "Upper A", slots: [S.hPush, S.hPull, S.vPush, S.vPull, S.biceps, S.triceps] },
    { label: "Lower A", slots: [S.squat, S.hinge, S.lunge, S.hamIso, S.calves, S.core] },
    { label: "Upper B", slots: [S.vPush, S.vPull, S.hPush, S.hPull, S.sideDelt, S.rearDelt] },
    { label: "Lower B", slots: [S.hinge, S.squat, S.quadIso, S.hamIso, S.calves, S.core] },
  ],
  "push-pull-legs": [
    { label: "Push", slots: [S.hPush, S.vPush, S.chestIso, S.sideDelt, S.triceps] },
    { label: "Pull", slots: [S.vPull, S.hPull, S.rearDelt, S.biceps, S.core] },
    { label: "Legs", slots: [S.squat, S.hinge, S.lunge, S.hamIso, S.calves] },
  ],
  "bro-split": [
    { label: "Chest", slots: [S.hPush, S.hPush, S.chestIso, S.triceps] },
    { label: "Back", slots: [S.vPull, S.hPull, S.hPull, S.biceps] },
    { label: "Legs", slots: [S.squat, S.hinge, S.lunge, S.quadIso, S.calves] },
    { label: "Shoulders", slots: [S.vPush, S.sideDelt, S.rearDelt, S.core] },
    { label: "Arms", slots: [S.biceps, S.triceps, S.biceps, S.triceps] },
  ],
};

const LEVEL: Record<ExperienceLevel, number> = { beginner: 0, intermediate: 1, advanced: 2 };

export function chooseSplit(days: number, experience: ExperienceLevel): SplitKind {
  if (days <= 3) return "full-body";
  if (days === 4) return "upper-lower";
  return experience === "beginner" && days === 5 ? "upper-lower" : "push-pull-legs";
}

function dosage(ex: ExerciseGuide, focus: TrainingFocus, experience: ExperienceLevel) {
  const compound = ex.kind === "compound";
  const sets = experience === "beginner" ? (compound ? 3 : 2) : 3;
  if (ex.pattern === "core") return { sets, repMin: 8, repMax: 15, restSec: 60 };
  if (focus === "strength" && compound) return { sets: sets + 1, repMin: 3, repMax: 6, restSec: 180 };
  if (focus === "strength") return { sets, repMin: 6, repMax: 10, restSec: 90 };
  if (compound) return { sets, repMin: 6, repMax: 10, restSec: 120 };
  return { sets, repMin: 10, repMax: 15, restSec: 75 };
}

/** ~40 s per set of work plus the rest, plus 8 min warm-up per session. */
export const estimateMinutes = (exs: PlannedExercise[]) => Math.round(8 + exs.reduce((a, e) => a + (e.sets * (40 + e.restSec)) / 60, 0));

export function planWorkouts(input: PlannerInput): WorkoutPlan {
  const days = Math.min(6, Math.max(1, Math.round(input.daysPerWeek)));
  const split = input.split ?? chooseSplit(days, input.experience);
  const { avoid, unrecognised } = stressesFromLimitations(input.limitations);
  const pool = availableWith(input.equipment)
    .filter((e) => LEVEL[e.difficulty] <= LEVEL[input.experience])
    .filter((e) => !e.stresses.some((s) => avoid.includes(s)))
    .filter((e) => e.kind === "compound" || e.kind === "isolation");
  const reasons: string[] = [
    input.split ? `${split} split, as chosen.` : `${split} split: suits ${days} day${days === 1 ? "" : "s"} a week${input.experience === "beginner" ? " for a beginner" : ""}.`,
    `Rep ranges set for a ${input.focus} focus.`,
  ];
  const warnings: string[] = [];
  if (avoid.length) reasons.push(`Avoiding exercises that load: ${avoid.join(", ")} (from your limitations).`);
  if (unrecognised.length) warnings.push(`Not interpreted (check exercises yourself): ${unrecognised.join("; ")}.`);

  const templates = DAY_TEMPLATES[split];
  const used = new Map<string, number>();
  const weekdays = placeDays(days, input.preferredDays);
  const out: PlannedDay[] = [];
  for (let d = 0; d < days; d++) {
    const t = templates[d % templates.length];
    const exercises: PlannedExercise[] = [];
    for (const slot of t.slots) {
      const fits = pool
        .filter((e) => slot.patterns.includes(e.pattern) && (!slot.muscle || e.primary.includes(slot.muscle)))
        .filter((e) => !exercises.some((x) => x.exerciseId === e.id));
      if (!fits.length) {
        warnings.push(`${t.label}: no ${slot.label.toLowerCase()} exercise fits your equipment and limitations.`);
        continue;
      }
      // Prefer the least-used option this week, then compound for main slots, then library order.
      const pick = [...fits].sort((a, b) => (used.get(a.id) ?? 0) - (used.get(b.id) ?? 0) || Number(b.kind === "compound") - Number(a.kind === "compound"))[0];
      used.set(pick.id, (used.get(pick.id) ?? 0) + 1);
      exercises.push({ exerciseId: pick.id, name: pick.name, ...dosage(pick, input.focus, input.experience), reason: `${slot.label}: ${pick.name} (${pick.equipment.join(" or ")}).` });
    }
    const trimmed: string[] = [];
    while (exercises.length > 2 && estimateMinutes(exercises) > input.sessionMinutes) trimmed.push(exercises.pop()!.name);
    if (trimmed.length) warnings.push(`${t.label}: dropped ${trimmed.join(", ")} to fit ${input.sessionMinutes} minutes.`);
    out.push({ label: t.label, weekday: weekdays[d] ?? null, exercises, estimatedMinutes: estimateMinutes(exercises), trimmed });
  }

  const weeklySets: Partial<Record<Muscle, number>> = {};
  for (const day of out) {
    for (const e of day.exercises) {
      const g = pool.find((p) => p.id === e.exerciseId)!;
      for (const m of g.primary) weeklySets[m] = (weeklySets[m] ?? 0) + e.sets;
      for (const m of g.secondary) weeklySets[m] = (weeklySets[m] ?? 0) + e.sets / 2;
    }
  }
  return { split, days: out, weeklySets, reasons, warnings };
}

/** Spread sessions across the week, honouring preferred days when there are enough. */
export function placeDays(count: number, preferred?: Weekday[]): Weekday[] {
  if (preferred && preferred.length >= count) return [...preferred].sort().slice(0, count) as Weekday[];
  const spreads: Record<number, Weekday[]> = { 1: [1], 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 5, 6], 6: [1, 2, 3, 4, 5, 6] };
  return spreads[count] ?? [];
}
