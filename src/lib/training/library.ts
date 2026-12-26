/**
 * EVOLV exercise library (V3, Phase 5).
 *
 * Guidance is written for this app in plain language from widely taught,
 * general strength-coaching cues; it is not copied from any proprietary
 * library. It is general education, not individual medical or
 * physiotherapy advice. No illustrations are bundled (none with a
 * redistribution licence were selected); the UI shows the text steps.
 */
import { editDistance, normalizeText } from "@/lib/nutrition/search";
import type { Equipment, ExperienceLevel } from "@/lib/profile/profile";

export const MUSCLES = [
  "chest", "lats", "upper-back", "front-delts", "side-delts", "rear-delts", "biceps", "triceps", "forearms",
  "quads", "hamstrings", "glutes", "calves", "core", "lower-back", "adductors", "cardio", "mobility",
] as const;
export type Muscle = (typeof MUSCLES)[number];

/** The muscle groups shown to users and used by the V2 records' muscleGroup field. */
export const MUSCLE_GROUP_OF: Record<Muscle, string> = {
  chest: "Chest", lats: "Back", "upper-back": "Back", "lower-back": "Back", "front-delts": "Shoulders", "side-delts": "Shoulders", "rear-delts": "Shoulders",
  biceps: "Arms", triceps: "Arms", forearms: "Arms", quads: "Legs", hamstrings: "Legs", glutes: "Legs", calves: "Legs", adductors: "Legs", core: "Core",
  cardio: "Cardio", mobility: "Mobility",
};

export type MovementPattern =
  | "horizontal-push" | "vertical-push" | "horizontal-pull" | "vertical-pull" | "squat" | "hinge" | "lunge"
  | "elbow-flexion" | "elbow-extension" | "shoulder-isolation" | "chest-isolation" | "knee-extension" | "knee-flexion"
  | "calf-raise" | "core" | "carry" | "cardio" | "mobility";

export type JointStress = "overhead" | "deep-knee" | "loaded-spine" | "wrist" | "impact";

export interface ExerciseGuide {
  id: string;
  name: string;
  aliases: string[];
  primary: Muscle[];
  secondary: Muscle[];
  pattern: MovementPattern;
  /** Any one of these is enough (e.g. a row works with dumbbells or a cable). */
  equipment: Equipment[];
  /** Also required, all of them (a bench press needs a barbell and a bench). */
  needs: Equipment[];
  difficulty: ExperienceLevel;
  kind: "compound" | "isolation" | "cardio" | "mobility" | "warm-up";
  setup: string[];
  steps: string[];
  breathing: string;
  mistakes: string[];
  safety: string[];
  rom: string;
  alternatives: string[];
  progressions: string[];
  regressions: string[];
  stresses: JointStress[];
  /** Smallest sensible load jump in kg for this equipment (barbell 2.5, dumbbells 2, machines 5…). */
  incrementKg: number | null;
}

type G = Omit<ExerciseGuide, "needs" | "aliases" | "secondary" | "alternatives" | "progressions" | "regressions" | "stresses" | "incrementKg"> &
  Partial<Pick<ExerciseGuide, "needs" | "aliases" | "secondary" | "alternatives" | "progressions" | "regressions" | "stresses" | "incrementKg">>;
const g = (x: G): ExerciseGuide => ({ needs: [], aliases: [], secondary: [], alternatives: [], progressions: [], regressions: [], stresses: [], incrementKg: null, ...x });

const BRACE = "Breathe in and brace your trunk before each rep; breathe out through the hardest part or at the top.";
const EXHALE = "Breathe out as you lift, in as you lower.";
const STEADY = "Breathe steadily; do not hold your breath.";

export const EXERCISE_LIBRARY: ExerciseGuide[] = [
  // ------------------------------------------------------------- chest
  g({ id: "bench-press", name: "Bench press", aliases: ["barbell bench", "flat bench", "bench"], primary: ["chest"], secondary: ["triceps", "front-delts"], pattern: "horizontal-push", equipment: ["barbell"], needs: ["bench"], difficulty: "intermediate", kind: "compound",
    setup: ["Lie with eyes under the bar, feet flat.", "Grip a little wider than shoulders; pull shoulder blades back and down.", "Unrack with straight arms over the shoulders."],
    steps: ["Lower the bar under control to the lower chest.", "Touch lightly without bouncing.", "Press up and slightly back to above the shoulders."],
    breathing: BRACE, mistakes: ["Bouncing the bar off the chest", "Flaring elbows straight out", "Lifting the hips off the bench"], safety: ["Use a spotter or safety pins for heavy sets.", "Stop if you feel sharp shoulder pain."],
    rom: "Bar to chest, to straight (not locked hard) arms.", alternatives: ["dumbbell-bench-press", "machine-chest-press", "push-up"], progressions: ["Add load in 2.5 kg steps"], regressions: ["dumbbell-bench-press", "push-up"], incrementKg: 2.5 }),
  g({ id: "dumbbell-bench-press", name: "Dumbbell bench press", aliases: ["db bench", "db press"], primary: ["chest"], secondary: ["triceps", "front-delts"], pattern: "horizontal-push", equipment: ["dumbbells"], difficulty: "beginner", kind: "compound",
    setup: ["Sit with dumbbells on your thighs, lie back and bring them to chest level.", "Shoulder blades back, feet flat."],
    steps: ["Press the dumbbells up until arms are straight.", "Lower slowly until they are level with your chest.", "Keep forearms vertical."],
    breathing: EXHALE, mistakes: ["Lowering too fast", "Clashing the dumbbells at the top"], safety: ["Lower the dumbbells to your thighs, not to the floor from full stretch."],
    rom: "A comfortable stretch at the chest; no pain at the shoulder front.", alternatives: ["bench-press", "push-up"], progressions: ["bench-press", "incline-dumbbell-press"], regressions: ["push-up"], incrementKg: 2 }),
  g({ id: "incline-dumbbell-press", name: "Incline dumbbell press", aliases: ["incline press", "incline db"], primary: ["chest"], secondary: ["front-delts", "triceps"], pattern: "horizontal-push", equipment: ["dumbbells"], needs: ["bench"], difficulty: "beginner", kind: "compound",
    setup: ["Set the bench to about 30°.", "Start with dumbbells at upper-chest level."],
    steps: ["Press up and slightly in.", "Lower with control to upper-chest level."],
    breathing: EXHALE, mistakes: ["Bench too steep (turns into a shoulder press)", "Arching the lower back"], safety: ["Keep the shoulder blades pinned to the bench."],
    rom: "Elbows just below the bench line at the bottom.", alternatives: ["dumbbell-bench-press", "machine-chest-press"], incrementKg: 2 }),
  g({ id: "push-up", name: "Push-up", aliases: ["pushup", "press-up"], primary: ["chest"], secondary: ["triceps", "front-delts", "core"], pattern: "horizontal-push", equipment: ["bodyweight"], difficulty: "beginner", kind: "compound",
    setup: ["Hands slightly wider than shoulders, body in a straight line from head to heels."],
    steps: ["Lower your chest toward the floor with elbows about 45° from the body.", "Push the floor away to straight arms."],
    breathing: EXHALE, mistakes: ["Sagging hips", "Half reps", "Head poking forward"], safety: ["Elevate the hands if the wrists are uncomfortable or the full version is too hard."],
    rom: "Chest a fist's height from the floor.", alternatives: ["dumbbell-bench-press"], progressions: ["Feet elevated", "Weighted vest"], regressions: ["Hands on a bench or wall"], stresses: ["wrist"] }),
  g({ id: "machine-chest-press", name: "Machine chest press", aliases: ["chest press"], primary: ["chest"], secondary: ["triceps", "front-delts"], pattern: "horizontal-push", equipment: ["machines"], difficulty: "beginner", kind: "compound",
    setup: ["Adjust the seat so handles are at mid-chest."], steps: ["Press forward to straight arms.", "Return slowly until you feel a light chest stretch."],
    breathing: EXHALE, mistakes: ["Letting the weight stack slam"], safety: ["Set the range so the shoulders do not roll forward at the start."], rom: "Handles just in front of the chest.", alternatives: ["dumbbell-bench-press"], incrementKg: 5 }),
  g({ id: "cable-fly", name: "Cable fly", aliases: ["cable crossover", "fly", "pec fly"], primary: ["chest"], pattern: "chest-isolation", equipment: ["cables"], difficulty: "beginner", kind: "isolation",
    setup: ["Pulleys at shoulder height, one handle in each hand, staggered stance."], steps: ["With a soft bend in the elbows, bring the hands together in front of the chest.", "Open back out slowly."],
    breathing: EXHALE, mistakes: ["Bending and straightening the elbows (turns into a press)"], safety: ["Do not stretch past what feels comfortable at the shoulders."], rom: "Hands in line with the body at the open position.", alternatives: ["Dumbbell fly", "Pec-deck"], incrementKg: 2.5 }),
  // -------------------------------------------------------------- back
  g({ id: "pull-up", name: "Pull-up", aliases: ["pullup", "chin-up", "chinup"], primary: ["lats"], secondary: ["biceps", "upper-back", "forearms"], pattern: "vertical-pull", equipment: ["pull-up-bar"], difficulty: "intermediate", kind: "compound",
    setup: ["Hang from the bar with hands just wider than shoulders."], steps: ["Pull your chest toward the bar, driving elbows down.", "Lower until arms are straight."],
    breathing: EXHALE, mistakes: ["Kipping or swinging", "Partial reps at the bottom"], safety: ["Step down rather than dropping from a dead hang."], rom: "Chin over the bar, then full hang.", alternatives: ["lat-pulldown"], progressions: ["Weighted pull-up"], regressions: ["Band-assisted pull-up", "lat-pulldown"] }),
  g({ id: "lat-pulldown", name: "Lat pulldown", aliases: ["pulldown", "lat pull"], primary: ["lats"], secondary: ["biceps", "upper-back"], pattern: "vertical-pull", equipment: ["cables", "machines"], difficulty: "beginner", kind: "compound",
    setup: ["Thighs under the pad, hands slightly wider than shoulders."], steps: ["Pull the bar to the upper chest, leading with the elbows.", "Let it rise until the arms are straight."],
    breathing: EXHALE, mistakes: ["Leaning far back", "Pulling behind the neck"], safety: ["Keep the bar in front of the head."], rom: "Bar to upper chest; full stretch at the top.", alternatives: ["pull-up", "band-pulldown"], progressions: ["pull-up"], incrementKg: 5 }),
  g({ id: "barbell-row", name: "Barbell row", aliases: ["bent over row", "bb row"], primary: ["upper-back", "lats"], secondary: ["biceps", "lower-back", "rear-delts"], pattern: "horizontal-pull", equipment: ["barbell"], difficulty: "intermediate", kind: "compound",
    setup: ["Hinge forward to about 45°, bar hanging at arms' length, back flat."], steps: ["Pull the bar to the lower ribs.", "Lower under control without standing up."],
    breathing: BRACE, mistakes: ["Rounding the back", "Using the hips to swing the bar"], safety: ["Choose a supported row if the lower back tires before the upper back."], rom: "Arms straight to bar touching the torso.", alternatives: ["dumbbell-row", "seated-cable-row"], regressions: ["seated-cable-row"], stresses: ["loaded-spine"], incrementKg: 2.5 }),
  g({ id: "dumbbell-row", name: "One-arm dumbbell row", aliases: ["db row", "single arm row"], primary: ["lats", "upper-back"], secondary: ["biceps", "rear-delts"], pattern: "horizontal-pull", equipment: ["dumbbells"], difficulty: "beginner", kind: "compound",
    setup: ["One hand and knee on a bench (or hand on a sturdy surface), back flat."], steps: ["Pull the dumbbell toward the hip.", "Lower until the arm is straight."],
    breathing: EXHALE, mistakes: ["Twisting the torso to lift more"], safety: ["Keep the supporting arm straight and stable."], rom: "Full stretch to elbow past the torso.", alternatives: ["seated-cable-row", "barbell-row"], incrementKg: 2 }),
  g({ id: "seated-cable-row", name: "Seated cable row", aliases: ["cable row", "seated row"], primary: ["upper-back", "lats"], secondary: ["biceps", "rear-delts"], pattern: "horizontal-pull", equipment: ["cables", "machines"], difficulty: "beginner", kind: "compound",
    setup: ["Feet on the platform, knees slightly bent, chest up."], steps: ["Pull the handle to the stomach, squeezing the shoulder blades.", "Return until the arms are straight."],
    breathing: EXHALE, mistakes: ["Rocking the torso back and forth"], safety: ["Keep a neutral spine throughout."], rom: "Arms straight to handle at the stomach.", alternatives: ["dumbbell-row", "band-row"], incrementKg: 5 }),
  g({ id: "band-row", name: "Resistance band row", aliases: ["band row"], primary: ["upper-back"], secondary: ["lats", "biceps"], pattern: "horizontal-pull", equipment: ["resistance-bands"], difficulty: "beginner", kind: "compound",
    setup: ["Anchor the band at chest height or loop it around your feet while seated."], steps: ["Pull the handles to the ribs.", "Return slowly."],
    breathing: EXHALE, mistakes: ["Letting the band snap back"], safety: ["Check the band and anchor for wear before use."], rom: "Arms straight to hands at the ribs.", alternatives: ["seated-cable-row"] }),
  g({ id: "band-pulldown", name: "Resistance band pulldown", aliases: ["band lat pulldown"], primary: ["lats"], secondary: ["biceps"], pattern: "vertical-pull", equipment: ["resistance-bands"], difficulty: "beginner", kind: "compound",
    setup: ["Anchor the band high (door anchor), kneel facing it."], steps: ["Pull the hands down to the shoulders, elbows driving down.", "Return slowly."],
    breathing: EXHALE, mistakes: ["Shrugging the shoulders"], safety: ["Make sure the door is closed and locked toward you."], rom: "Arms overhead to hands at shoulders.", alternatives: ["lat-pulldown"] }),
  g({ id: "deadlift", name: "Deadlift", aliases: ["conventional deadlift", "dl"], primary: ["glutes", "hamstrings", "lower-back"], secondary: ["upper-back", "forearms", "quads"], pattern: "hinge", equipment: ["barbell"], difficulty: "intermediate", kind: "compound",
    setup: ["Bar over mid-foot, hip-width stance.", "Hinge and grip just outside the legs; shins touch the bar.", "Chest up, back flat, slack pulled out of the bar."],
    steps: ["Push the floor away, keeping the bar against the legs.", "Stand tall with hips and knees straight.", "Lower by pushing the hips back, then bending the knees once the bar passes them."],
    breathing: BRACE, mistakes: ["Rounding the lower back", "Bar drifting away from the legs", "Jerking the bar off the floor"], safety: ["Learn the hinge with light loads first.", "Stop the set when your back position breaks down."],
    rom: "Floor to standing.", alternatives: ["romanian-deadlift", "hip-thrust"], regressions: ["Kettlebell deadlift", "romanian-deadlift"], stresses: ["loaded-spine"], incrementKg: 2.5 }),
  // --------------------------------------------------------- shoulders
  g({ id: "overhead-press", name: "Overhead press", aliases: ["military press", "ohp", "barbell shoulder press"], primary: ["front-delts"], secondary: ["triceps", "side-delts", "core"], pattern: "vertical-push", equipment: ["barbell"], difficulty: "intermediate", kind: "compound",
    setup: ["Bar on the front of the shoulders, grip just outside shoulders, glutes squeezed."], steps: ["Press the bar straight up, moving the head back slightly to clear it.", "Finish with the bar over the mid-foot.", "Lower to the shoulders under control."],
    breathing: BRACE, mistakes: ["Leaning back excessively", "Pressing the bar forward"], safety: ["Choose a different press if overhead positions hurt your shoulders."], rom: "Shoulders to straight arms overhead.", alternatives: ["dumbbell-shoulder-press", "landmine-press"], stresses: ["overhead"], incrementKg: 2.5 }),
  g({ id: "dumbbell-shoulder-press", name: "Dumbbell shoulder press", aliases: ["shoulder press", "db shoulder press", "seated press"], primary: ["front-delts"], secondary: ["triceps", "side-delts"], pattern: "vertical-push", equipment: ["dumbbells"], difficulty: "beginner", kind: "compound",
    setup: ["Sit upright (bench at 80–90°), dumbbells at shoulder height."], steps: ["Press up until the arms are straight.", "Lower to shoulder level."],
    breathing: EXHALE, mistakes: ["Arching the lower back", "Cutting the range short"], safety: ["Keep the elbows slightly forward of the body."], rom: "Dumbbells at ear level to overhead.", alternatives: ["overhead-press", "landmine-press"], stresses: ["overhead"], incrementKg: 2 }),
  g({ id: "landmine-press", name: "Landmine press", aliases: ["half kneeling landmine"], primary: ["front-delts"], secondary: ["chest", "triceps", "core"], pattern: "vertical-push", equipment: ["barbell"], difficulty: "beginner", kind: "compound",
    setup: ["One end of a barbell in a corner or landmine; hold the other end at the shoulder."], steps: ["Press up and forward until the arm is straight.", "Lower to the shoulder."],
    breathing: EXHALE, mistakes: ["Twisting the torso"], safety: ["A shoulder-friendlier angle than strict overhead pressing for many people."], rom: "Shoulder to straight arm.", alternatives: ["dumbbell-shoulder-press"], incrementKg: 2.5 }),
  g({ id: "lateral-raise", name: "Lateral raise", aliases: ["side raise", "side lateral raise", "lat raise"], primary: ["side-delts"], pattern: "shoulder-isolation", equipment: ["dumbbells", "cables", "resistance-bands"], difficulty: "beginner", kind: "isolation",
    setup: ["Stand with light dumbbells at your sides, slight bend in the elbows."], steps: ["Raise the arms out to the sides to shoulder height.", "Lower slowly."],
    breathing: EXHALE, mistakes: ["Swinging the weight", "Shrugging the shoulders up"], safety: ["Use light loads; the side delts are small muscles."], rom: "Hands at sides to shoulder height.", alternatives: ["Cable lateral raise"], incrementKg: 1 }),
  g({ id: "face-pull", name: "Face pull", aliases: ["rope face pull"], primary: ["rear-delts"], secondary: ["upper-back"], pattern: "horizontal-pull", equipment: ["cables", "resistance-bands"], difficulty: "beginner", kind: "isolation",
    setup: ["Rope at upper-chest to face height, palms facing in."], steps: ["Pull the rope toward the face, separating the hands.", "Finish with elbows high and hands beside the ears.", "Return slowly."],
    breathing: EXHALE, mistakes: ["Leaning back to move more weight"], safety: ["Keep the load light enough to pause at the end."], rom: "Arms straight to hands beside the face.", alternatives: ["reverse-fly"], incrementKg: 2.5 }),
  g({ id: "reverse-fly", name: "Reverse dumbbell fly", aliases: ["rear delt fly", "bent over fly"], primary: ["rear-delts"], secondary: ["upper-back"], pattern: "shoulder-isolation", equipment: ["dumbbells"], difficulty: "beginner", kind: "isolation",
    setup: ["Hinge forward with a flat back, light dumbbells hanging."], steps: ["Raise the arms out to the sides, leading with the elbows.", "Lower slowly."],
    breathing: EXHALE, mistakes: ["Using momentum"], safety: ["Support your chest on an incline bench if your lower back tires."], rom: "Arms hanging to level with the body.", alternatives: ["face-pull"], incrementKg: 1 }),
  // -------------------------------------------------------------- arms
  g({ id: "dumbbell-curl", name: "Dumbbell curl", aliases: ["bicep curl", "biceps curl", "db curl", "curl"], primary: ["biceps"], secondary: ["forearms"], pattern: "elbow-flexion", equipment: ["dumbbells"], difficulty: "beginner", kind: "isolation",
    setup: ["Stand tall, dumbbells at your sides, palms forward."], steps: ["Curl the weights up, keeping elbows by your sides.", "Lower until the arms are straight."],
    breathing: EXHALE, mistakes: ["Swinging the body", "Elbows drifting forward"], safety: ["Lower under control; do not drop into the bottom."], rom: "Straight arm to full bend.", alternatives: ["barbell-curl", "cable-curl", "band-curl"], incrementKg: 1 }),
  g({ id: "barbell-curl", name: "Barbell curl", aliases: ["bb curl", "ez bar curl"], primary: ["biceps"], secondary: ["forearms"], pattern: "elbow-flexion", equipment: ["barbell"], difficulty: "beginner", kind: "isolation",
    setup: ["Shoulder-width underhand grip."], steps: ["Curl the bar to the shoulders.", "Lower to straight arms."],
    breathing: EXHALE, mistakes: ["Leaning back"], safety: ["An EZ bar may be easier on the wrists."], rom: "Straight arms to full bend.", alternatives: ["dumbbell-curl"], stresses: ["wrist"], incrementKg: 2.5 }),
  g({ id: "cable-curl", name: "Cable curl", aliases: ["cable bicep curl"], primary: ["biceps"], pattern: "elbow-flexion", equipment: ["cables"], difficulty: "beginner", kind: "isolation",
    setup: ["Low pulley with a straight bar or rope."], steps: ["Curl up with elbows fixed.", "Lower slowly."], breathing: EXHALE, mistakes: ["Moving the elbows forward"], safety: ["Stand close enough that the cable is vertical."], rom: "Straight arms to full bend.", alternatives: ["dumbbell-curl"], incrementKg: 2.5 }),
  g({ id: "band-curl", name: "Resistance band curl", aliases: ["band bicep curl"], primary: ["biceps"], pattern: "elbow-flexion", equipment: ["resistance-bands"], difficulty: "beginner", kind: "isolation",
    setup: ["Stand on the band, handles in hand."], steps: ["Curl up, elbows by the sides.", "Lower slowly."], breathing: EXHALE, mistakes: ["Letting the band pull the arms down quickly"], safety: ["Check the band for nicks first."], rom: "Straight arms to full bend.", alternatives: ["dumbbell-curl"] }),
  g({ id: "hammer-curl", name: "Hammer curl", aliases: ["neutral grip curl"], primary: ["biceps", "forearms"], pattern: "elbow-flexion", equipment: ["dumbbells"], difficulty: "beginner", kind: "isolation",
    setup: ["Dumbbells at sides, palms facing each other."], steps: ["Curl up keeping the palms facing in.", "Lower slowly."], breathing: EXHALE, mistakes: ["Swinging"], safety: ["Keep wrists straight."], rom: "Straight arm to full bend.", alternatives: ["dumbbell-curl"], incrementKg: 1 }),
  g({ id: "triceps-pushdown", name: "Triceps pushdown", aliases: ["tricep pushdown", "cable pushdown", "rope pushdown"], primary: ["triceps"], pattern: "elbow-extension", equipment: ["cables"], difficulty: "beginner", kind: "isolation",
    setup: ["High pulley with a bar or rope; elbows at your sides."], steps: ["Push down until the arms are straight.", "Let the hands rise to about chest height."],
    breathing: EXHALE, mistakes: ["Elbows moving forward and back", "Leaning over the weight"], safety: ["Keep the wrists straight."], rom: "Elbows bent ~90° to straight.", alternatives: ["overhead-triceps-extension", "band-pushdown", "close-grip-push-up"], incrementKg: 2.5 }),
  g({ id: "overhead-triceps-extension", name: "Overhead triceps extension", aliases: ["overhead extension", "french press"], primary: ["triceps"], pattern: "elbow-extension", equipment: ["dumbbells", "cables"], difficulty: "beginner", kind: "isolation",
    setup: ["Hold one dumbbell with both hands overhead (seated or standing)."], steps: ["Lower the weight behind the head by bending the elbows.", "Straighten the arms."],
    breathing: EXHALE, mistakes: ["Flaring the elbows wide"], safety: ["Use a moderate load; skip it if overhead positions are painful."], rom: "Deep elbow bend to straight.", alternatives: ["triceps-pushdown"], stresses: ["overhead"], incrementKg: 2 }),
  g({ id: "band-pushdown", name: "Resistance band pushdown", aliases: ["band tricep pushdown"], primary: ["triceps"], pattern: "elbow-extension", equipment: ["resistance-bands"], difficulty: "beginner", kind: "isolation",
    setup: ["Anchor the band high."], steps: ["Push the hands down to straight arms.", "Return slowly."], breathing: EXHALE, mistakes: ["Moving the elbows"], safety: ["Secure the anchor."], rom: "Elbows bent to straight.", alternatives: ["triceps-pushdown"] }),
  g({ id: "close-grip-push-up", name: "Close-grip push-up", aliases: ["diamond push-up", "triceps push-up"], primary: ["triceps"], secondary: ["chest"], pattern: "elbow-extension", equipment: ["bodyweight"], difficulty: "beginner", kind: "compound",
    setup: ["Push-up position with hands under the shoulders."], steps: ["Lower with elbows close to the body.", "Press back up."], breathing: EXHALE, mistakes: ["Elbows flaring out"], safety: ["Elevate the hands to make it easier."], rom: "Chest near the hands.", alternatives: ["triceps-pushdown"], stresses: ["wrist"] }),
  g({ id: "farmer-carry", name: "Farmer's carry", aliases: ["farmers walk", "loaded carry"], primary: ["forearms", "core"], secondary: ["upper-back"], pattern: "carry", equipment: ["dumbbells", "kettlebell"], difficulty: "beginner", kind: "compound",
    setup: ["Pick up heavy dumbbells or kettlebells with a flat back."], steps: ["Walk tall with short, steady steps for distance or time.", "Set the weights down by hinging."],
    breathing: STEADY, mistakes: ["Leaning to one side", "Shrugging"], safety: ["Clear the walking path first."], rom: "Not applicable (a hold).", alternatives: ["Dead hang"] }),
  // -------------------------------------------------------------- legs
  g({ id: "back-squat", name: "Back squat", aliases: ["squat", "barbell squat", "bb squat"], primary: ["quads", "glutes"], secondary: ["adductors", "core", "lower-back"], pattern: "squat", equipment: ["barbell"], needs: ["rack"], difficulty: "intermediate", kind: "compound",
    setup: ["Bar on the upper back, hands just outside shoulders.", "Feet about shoulder width, toes slightly out."],
    steps: ["Brace, then sit down between the hips, knees tracking over the toes.", "Descend to the depth you can control with a neutral back.", "Drive up through the whole foot."],
    breathing: BRACE, mistakes: ["Knees caving in", "Heels lifting", "Rounding the back at the bottom"], safety: ["Set safety pins just below your bottom position.", "Squat inside a rack for heavy sets."],
    rom: "At least thighs parallel if comfortable; depth is individual.", alternatives: ["goblet-squat", "leg-press", "split-squat"], regressions: ["goblet-squat"], stresses: ["deep-knee", "loaded-spine"], incrementKg: 2.5 }),
  g({ id: "goblet-squat", name: "Goblet squat", aliases: ["db squat", "kettlebell squat"], primary: ["quads", "glutes"], secondary: ["core", "adductors"], pattern: "squat", equipment: ["dumbbells", "kettlebell"], difficulty: "beginner", kind: "compound",
    setup: ["Hold one dumbbell or kettlebell at the chest."], steps: ["Squat down keeping the chest tall and elbows inside the knees.", "Stand up through the whole foot."],
    breathing: BRACE, mistakes: ["Letting the weight pull you forward"], safety: ["Elevate the heels slightly if ankle mobility limits depth."], rom: "As deep as you control with a neutral back.", alternatives: ["back-squat", "bodyweight-squat"], progressions: ["back-squat"], regressions: ["bodyweight-squat"], stresses: ["deep-knee"], incrementKg: 2 }),
  g({ id: "bodyweight-squat", name: "Bodyweight squat", aliases: ["air squat"], primary: ["quads", "glutes"], pattern: "squat", equipment: ["bodyweight"], difficulty: "beginner", kind: "compound",
    setup: ["Feet about shoulder width."], steps: ["Sit down and back, arms forward for balance.", "Stand up."], breathing: STEADY, mistakes: ["Heels lifting"], safety: ["Squat to a box or chair to control depth."], rom: "Comfortable depth.", alternatives: ["goblet-squat"], progressions: ["goblet-squat"], stresses: ["deep-knee"] }),
  g({ id: "leg-press", name: "Leg press", aliases: ["machine leg press"], primary: ["quads", "glutes"], secondary: ["adductors"], pattern: "squat", equipment: ["machines"], difficulty: "beginner", kind: "compound",
    setup: ["Back flat against the pad, feet shoulder width mid-platform."], steps: ["Release the safeties and lower the platform under control.", "Press back up without locking the knees hard."],
    breathing: EXHALE, mistakes: ["Lower back lifting off the pad at the bottom", "Locking the knees"], safety: ["Re-engage the safeties at the end of the set."], rom: "As deep as the lower back stays on the pad.", alternatives: ["back-squat", "goblet-squat"], stresses: ["deep-knee"], incrementKg: 10 }),
  g({ id: "split-squat", name: "Bulgarian split squat", aliases: ["split squat", "rear foot elevated split squat", "bss"], primary: ["quads", "glutes"], secondary: ["adductors"], pattern: "lunge", equipment: ["bodyweight", "dumbbells"], difficulty: "intermediate", kind: "compound",
    setup: ["Rear foot on a bench, front foot about a stride ahead."], steps: ["Lower straight down until the front thigh is about parallel.", "Drive up through the front foot."],
    breathing: EXHALE, mistakes: ["Front heel lifting", "Too short a stance"], safety: ["Hold a support for balance at first."], rom: "Rear knee near the floor.", alternatives: ["walking-lunge"], regressions: ["Split squat with rear foot on the floor"], stresses: ["deep-knee"], incrementKg: 2 }),
  g({ id: "walking-lunge", name: "Walking lunge", aliases: ["lunges", "lunge"], primary: ["quads", "glutes"], secondary: ["adductors", "hamstrings"], pattern: "lunge", equipment: ["bodyweight", "dumbbells"], difficulty: "beginner", kind: "compound",
    setup: ["Stand tall, dumbbells at your sides if used."], steps: ["Step forward and lower until both knees are bent about 90°.", "Push through the front foot and step into the next lunge."],
    breathing: EXHALE, mistakes: ["Front knee collapsing inward"], safety: ["Use a clear, flat path."], rom: "Rear knee near the floor.", alternatives: ["split-squat"], stresses: ["deep-knee"], incrementKg: 2 }),
  g({ id: "romanian-deadlift", name: "Romanian deadlift", aliases: ["rdl", "stiff leg deadlift"], primary: ["hamstrings", "glutes"], secondary: ["lower-back", "forearms"], pattern: "hinge", equipment: ["barbell", "dumbbells"], difficulty: "intermediate", kind: "compound",
    setup: ["Stand holding the bar or dumbbells at the thighs, knees soft."], steps: ["Push the hips back, sliding the weight down the thighs.", "Stop when you feel a strong hamstring stretch with a flat back.", "Drive the hips forward to stand."],
    breathing: BRACE, mistakes: ["Rounding the back to reach lower", "Bending the knees into a squat"], safety: ["Range ends where the back would start to round."], rom: "Usually to just below the knee.", alternatives: ["hip-thrust", "leg-curl"], stresses: ["loaded-spine"], incrementKg: 2.5 }),
  g({ id: "hip-thrust", name: "Hip thrust", aliases: ["barbell hip thrust", "glute bridge"], primary: ["glutes"], secondary: ["hamstrings"], pattern: "hinge", equipment: ["barbell", "dumbbells", "bodyweight"], difficulty: "beginner", kind: "compound",
    setup: ["Upper back against a bench, weight across the hips (padded)."], steps: ["Drive the hips up until the body is level from shoulders to knees.", "Lower with control."],
    breathing: EXHALE, mistakes: ["Arching the lower back at the top"], safety: ["Pad the bar."], rom: "Hips low to level.", alternatives: ["romanian-deadlift"], incrementKg: 2.5 }),
  g({ id: "leg-extension", name: "Leg extension", aliases: ["knee extension"], primary: ["quads"], pattern: "knee-extension", equipment: ["machines"], difficulty: "beginner", kind: "isolation",
    setup: ["Knee joint in line with the machine pivot, pad on the lower shin."], steps: ["Straighten the knees.", "Lower slowly."], breathing: EXHALE, mistakes: ["Kicking the weight up"], safety: ["Reduce the range if the knee front is irritated."], rom: "Full bend to straight.", alternatives: ["split-squat"], incrementKg: 5 }),
  g({ id: "leg-curl", name: "Leg curl", aliases: ["hamstring curl", "lying leg curl", "seated leg curl"], primary: ["hamstrings"], pattern: "knee-flexion", equipment: ["machines"], difficulty: "beginner", kind: "isolation",
    setup: ["Knee in line with the pivot, pad just above the heels."], steps: ["Curl the heels toward the glutes.", "Lower slowly."], breathing: EXHALE, mistakes: ["Lifting the hips"], safety: ["Control the lowering phase."], rom: "Straight to fully bent.", alternatives: ["romanian-deadlift", "Nordic curl (advanced)"], incrementKg: 5 }),
  g({ id: "calf-raise", name: "Standing calf raise", aliases: ["calf raises", "calves"], primary: ["calves"], pattern: "calf-raise", equipment: ["bodyweight", "dumbbells", "machines"], difficulty: "beginner", kind: "isolation",
    setup: ["Balls of the feet on a step, heels hanging."], steps: ["Rise as high as possible on the toes.", "Lower until the heels are below the step."], breathing: STEADY, mistakes: ["Bouncing at the bottom"], safety: ["Hold a rail for balance."], rom: "Full stretch to full rise; pause at both ends.", alternatives: ["Seated calf raise"], incrementKg: 2 }),
  // -------------------------------------------------------------- core
  g({ id: "plank", name: "Plank", aliases: ["front plank"], primary: ["core"], pattern: "core", equipment: ["bodyweight"], difficulty: "beginner", kind: "isolation",
    setup: ["Forearms on the floor, elbows under shoulders, body straight."], steps: ["Hold, squeezing the glutes and bracing the stomach."], breathing: STEADY, mistakes: ["Sagging or piking the hips"], safety: ["End the set when the position breaks down."], rom: "Isometric hold.", alternatives: ["dead-bug"], progressions: ["Longer holds", "Plank with shoulder taps"], regressions: ["Knees-down plank"] }),
  g({ id: "dead-bug", name: "Dead bug", aliases: ["deadbug"], primary: ["core"], pattern: "core", equipment: ["bodyweight"], difficulty: "beginner", kind: "isolation",
    setup: ["Lie on your back, arms up, hips and knees at 90°."], steps: ["Lower the opposite arm and leg slowly, keeping the lower back on the floor.", "Return and switch sides."], breathing: "Breathe out as the limbs extend.", mistakes: ["Lower back arching off the floor"], safety: ["Shorten the reach if the back lifts."], rom: "As far as the back stays flat.", alternatives: ["plank"] }),
  g({ id: "hanging-knee-raise", name: "Hanging knee raise", aliases: ["knee raise", "hanging leg raise"], primary: ["core"], secondary: ["forearms"], pattern: "core", equipment: ["pull-up-bar"], difficulty: "intermediate", kind: "isolation",
    setup: ["Hang from a bar."], steps: ["Raise the knees toward the chest, curling the pelvis.", "Lower slowly without swinging."], breathing: EXHALE, mistakes: ["Swinging"], safety: ["Step down rather than dropping."], rom: "Knees to at least hip height.", alternatives: ["Reverse crunch"] }),
  g({ id: "cable-crunch", name: "Cable crunch", aliases: ["kneeling cable crunch"], primary: ["core"], pattern: "core", equipment: ["cables"], difficulty: "beginner", kind: "isolation",
    setup: ["Kneel facing a high pulley, rope beside the head."], steps: ["Curl the ribs toward the hips.", "Return slowly."], breathing: EXHALE, mistakes: ["Pulling with the arms", "Sitting back onto the heels"], safety: ["Move through the spine, not the hips."], rom: "Upright to fully curled.", alternatives: ["dead-bug"], incrementKg: 2.5 }),
  // ---------------------------------------------- cardio, warm-up, mobility
  g({ id: "brisk-walk", name: "Brisk walk", aliases: ["walk", "walking", "incline walk"], primary: ["cardio"], pattern: "cardio", equipment: ["bodyweight", "cardio-machine"], difficulty: "beginner", kind: "cardio",
    setup: ["Comfortable shoes; on a treadmill, start at a pace you can talk at."], steps: ["Walk at a pace that raises breathing but still allows conversation."], breathing: STEADY, mistakes: ["Holding the treadmill rails on an incline"], safety: ["Stop if you feel chest pain, faintness or unusual breathlessness, and seek medical advice."], rom: "Not applicable.", alternatives: ["cycling"] }),
  g({ id: "cycling", name: "Stationary bike", aliases: ["bike", "cycling", "spin"], primary: ["cardio"], secondary: ["quads"], pattern: "cardio", equipment: ["cardio-machine"], difficulty: "beginner", kind: "cardio",
    setup: ["Seat height so the knee is slightly bent at the bottom of the stroke."], steps: ["Pedal at a steady cadence and resistance you can sustain."], breathing: STEADY, mistakes: ["Seat too low"], safety: ["Build duration gradually."], rom: "Not applicable.", alternatives: ["brisk-walk"] }),
  g({ id: "jog", name: "Easy jog", aliases: ["jogging", "run", "running"], primary: ["cardio"], secondary: ["calves", "quads"], pattern: "cardio", equipment: ["bodyweight"], difficulty: "beginner", kind: "cardio",
    setup: ["Supportive shoes, flat route."], steps: ["Jog at a conversational pace; walk breaks are fine."], breathing: STEADY, mistakes: ["Increasing distance too quickly"], safety: ["Increase weekly running time gradually."], rom: "Not applicable.", alternatives: ["brisk-walk", "cycling"], stresses: ["impact"] }),
  g({ id: "joint-warm-up", name: "General warm-up", aliases: ["warm up", "warmup"], primary: ["mobility"], pattern: "mobility", equipment: ["bodyweight"], difficulty: "beginner", kind: "warm-up",
    setup: ["Clear some space."], steps: ["3–5 minutes of easy cardio.", "Arm circles, leg swings, hip circles: 10 each.", "1–2 light sets of the first exercise."], breathing: STEADY, mistakes: ["Skipping the light ramp-up sets"], safety: ["Keep it easy; it should not tire you."], rom: "Gradually increasing range.", alternatives: [] }),
  g({ id: "hip-flexor-stretch", name: "Half-kneeling hip flexor stretch", aliases: ["hip flexor stretch", "couch stretch"], primary: ["mobility"], pattern: "mobility", equipment: ["bodyweight"], difficulty: "beginner", kind: "mobility",
    setup: ["Kneel on one knee (padded), other foot forward."], steps: ["Squeeze the glute of the kneeling side and shift forward slightly.", "Hold 30–45 seconds per side."], breathing: STEADY, mistakes: ["Arching the lower back instead of moving the hip"], safety: ["Gentle stretch only, never painful."], rom: "Mild stretch at the front of the hip.", alternatives: [] }),
  g({ id: "thoracic-rotation", name: "Open book rotation", aliases: ["thoracic rotation", "open book"], primary: ["mobility"], pattern: "mobility", equipment: ["bodyweight"], difficulty: "beginner", kind: "mobility",
    setup: ["Lie on your side, knees bent, arms straight in front."], steps: ["Open the top arm across to the other side, following it with your eyes.", "Return; 8–10 per side."], breathing: "Breathe out as you rotate.", mistakes: ["Knees lifting apart"], safety: ["Move within a comfortable range."], rom: "As far as comfortable.", alternatives: [] }),
];

const BY_ID = new Map(EXERCISE_LIBRARY.map((e) => [e.id, e]));
export const exerciseById = (id: string) => BY_ID.get(id) ?? null;

/** Match a free-text exercise name from a record to a library entry. */
let NORMALIZED: { e: ExerciseGuide; names: string[] }[] | null = null;
const MATCH_CACHE = new Map<string, ExerciseGuide | null>();
const MATCH_CACHE_MAX = 2000;

export function matchExercise(name: string): ExerciseGuide | null {
  const q = normalizeText(name);
  if (!q) return null;
  // Pure function of the name over a static library: memoised (bounded), since
  // analytics call it once per set.
  const hit = MATCH_CACHE.get(q);
  if (hit !== undefined) return hit;
  NORMALIZED ??= EXERCISE_LIBRARY.map((e) => ({ e, names: [e.name, ...e.aliases].map(normalizeText) }));
  let best: { e: ExerciseGuide; d: number } | null = null;
  let exact: ExerciseGuide | null = null;
  outer: for (const { e, names } of NORMALIZED) {
    for (const t of names) {
      if (t === q) { exact = e; break outer; }
      const limit = q.length <= 6 ? 1 : 2;
      const d = editDistance(q, t, limit);
      if (d <= limit && (!best || d < best.d)) best = { e, d };
    }
  }
  const out = exact ?? best?.e ?? null;
  if (MATCH_CACHE.size >= MATCH_CACHE_MAX) MATCH_CACHE.clear();
  MATCH_CACHE.set(q, out);
  return out;
}

/** Library entries usable with the given equipment (bodyweight always counts). */
export function availableWith(equipment: Equipment[]): ExerciseGuide[] {
  const have = new Set<Equipment>([...equipment, "bodyweight"]);
  return EXERCISE_LIBRARY.filter((e) => e.equipment.some((q) => have.has(q)) && e.needs.every((q) => have.has(q)));
}

/** Map free-text limitations to joint stresses to avoid. Unrecognised text is reported, not guessed. */
export function stressesFromLimitations(limitations: string[]): { avoid: JointStress[]; unrecognised: string[] } {
  const avoid = new Set<JointStress>();
  const unrecognised: string[] = [];
  const rules: [RegExp, JointStress][] = [
    [/shoulder|overhead|rotator/i, "overhead"],
    [/knee|menisc|acl|patell/i, "deep-knee"],
    [/back|spine|disc|lumbar/i, "loaded-spine"],
    [/wrist|carpal/i, "wrist"],
    [/impact|jump|ankle|shin|run/i, "impact"],
  ];
  for (const l of limitations) {
    const hits = rules.filter(([re]) => re.test(l));
    if (!hits.length) unrecognised.push(l);
    for (const [, s] of hits) avoid.add(s);
  }
  return { avoid: [...avoid], unrecognised };
}
