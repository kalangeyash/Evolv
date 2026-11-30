/**
 * Vocabulary shared with EVOLV Sync (ios/EVOLVSyncKit/Sources/EVOLVSyncKit/
 * HealthCatalog.swift). The app writes these keys; the website reads them.
 * Change both sides together.
 *
 * Two kinds of Apple Health data reach the database:
 * - Daily metrics (health_daily_metrics): one value per day, computed on the
 *   iPhone by HealthKit's statistics queries. For cumulative quantities
 *   HealthKit merges overlapping sources (iPhone and Apple Watch both count
 *   steps) using the user's data-source priority, so nothing is counted twice.
 * - Samples (health_samples): individual measurements that matter one by one
 *   (a weigh-in, a resting heart rate, a sleep stage).
 */

export type HealthCategory = "activity" | "heart" | "sleep" | "body" | "workouts" | "nutrition" | "mindfulness" | "environment";

export const CATEGORY_LABEL: Record<HealthCategory, string> = {
  activity: "Activity",
  heart: "Heart and vitals",
  sleep: "Sleep",
  body: "Body measurements",
  workouts: "Workouts",
  nutrition: "Nutrition and water",
  mindfulness: "Mindfulness",
  environment: "Hearing",
};

export interface MetricSpec {
  label: string;
  unit: string;
  category: HealthCategory;
  decimals: number;
}

/** Daily metrics (health_daily_metrics.metric). */
export const DAILY_METRICS = {
  steps: { label: "Steps", unit: "steps", category: "activity", decimals: 0 },
  walking_running_distance_km: { label: "Walking + running distance", unit: "km", category: "activity", decimals: 2 },
  cycling_distance_km: { label: "Cycling distance", unit: "km", category: "activity", decimals: 2 },
  swimming_distance_m: { label: "Swimming distance", unit: "m", category: "activity", decimals: 0 },
  active_energy_kcal: { label: "Active energy", unit: "kcal", category: "activity", decimals: 0 },
  basal_energy_kcal: { label: "Resting energy", unit: "kcal", category: "activity", decimals: 0 },
  flights_climbed: { label: "Flights climbed", unit: "floors", category: "activity", decimals: 0 },
  exercise_min: { label: "Exercise", unit: "min", category: "activity", decimals: 0 },
  stand_hours: { label: "Stand", unit: "hr", category: "activity", decimals: 0 },
  move_goal_kcal: { label: "Move goal", unit: "kcal", category: "activity", decimals: 0 },
  exercise_goal_min: { label: "Exercise goal", unit: "min", category: "activity", decimals: 0 },
  stand_goal_hours: { label: "Stand goal", unit: "hr", category: "activity", decimals: 0 },
  walking_speed_avg_kmh: { label: "Walking speed", unit: "km/h", category: "activity", decimals: 1 },
  running_speed_avg_kmh: { label: "Running speed", unit: "km/h", category: "activity", decimals: 1 },
  running_power_avg_w: { label: "Running power", unit: "W", category: "activity", decimals: 0 },
  running_stride_length_avg_m: { label: "Running stride length", unit: "m", category: "activity", decimals: 2 },
  running_vertical_oscillation_avg_cm: { label: "Vertical oscillation", unit: "cm", category: "activity", decimals: 1 },
  running_ground_contact_avg_ms: { label: "Ground contact time", unit: "ms", category: "activity", decimals: 0 },
  heart_rate_avg_bpm: { label: "Average heart rate", unit: "bpm", category: "heart", decimals: 0 },
  heart_rate_min_bpm: { label: "Lowest heart rate", unit: "bpm", category: "heart", decimals: 0 },
  heart_rate_max_bpm: { label: "Highest heart rate", unit: "bpm", category: "heart", decimals: 0 },
  environmental_audio_avg_dba: { label: "Environmental sound", unit: "dBA", category: "environment", decimals: 0 },
  water_ml: { label: "Water", unit: "ml", category: "nutrition", decimals: 0 },
  dietary_energy_kcal: { label: "Dietary energy", unit: "kcal", category: "nutrition", decimals: 0 },
  dietary_protein_g: { label: "Protein", unit: "g", category: "nutrition", decimals: 1 },
  dietary_carbs_g: { label: "Carbohydrates", unit: "g", category: "nutrition", decimals: 1 },
  dietary_fat_g: { label: "Fat", unit: "g", category: "nutrition", decimals: 1 },
  dietary_fiber_g: { label: "Fiber", unit: "g", category: "nutrition", decimals: 1 },
  dietary_sugar_g: { label: "Sugar", unit: "g", category: "nutrition", decimals: 1 },
  dietary_sodium_mg: { label: "Sodium", unit: "mg", category: "nutrition", decimals: 0 },
} as const satisfies Record<string, MetricSpec>;

export type DailyMetricKey = keyof typeof DAILY_METRICS;

/** Individual samples (health_samples.sample_type). */
export const SAMPLE_TYPES = {
  body_mass: { label: "Weight", unit: "kg", category: "body", decimals: 1 },
  height: { label: "Height", unit: "cm", category: "body", decimals: 1 },
  bmi: { label: "BMI", unit: "", category: "body", decimals: 1 },
  body_fat_pct: { label: "Body fat", unit: "%", category: "body", decimals: 1 },
  lean_body_mass: { label: "Lean body mass", unit: "kg", category: "body", decimals: 1 },
  waist_circumference: { label: "Waist", unit: "cm", category: "body", decimals: 1 },
  resting_heart_rate: { label: "Resting heart rate", unit: "bpm", category: "heart", decimals: 0 },
  walking_heart_rate_avg: { label: "Walking heart rate", unit: "bpm", category: "heart", decimals: 0 },
  hrv_sdnn: { label: "Heart rate variability (SDNN)", unit: "ms", category: "heart", decimals: 0 },
  vo2_max: { label: "VO2 max", unit: "mL/kg·min", category: "heart", decimals: 1 },
  respiratory_rate: { label: "Respiratory rate", unit: "breaths/min", category: "heart", decimals: 1 },
  oxygen_saturation: { label: "Blood oxygen", unit: "%", category: "heart", decimals: 0 },
  blood_pressure_systolic: { label: "Systolic blood pressure", unit: "mmHg", category: "heart", decimals: 0 },
  blood_pressure_diastolic: { label: "Diastolic blood pressure", unit: "mmHg", category: "heart", decimals: 0 },
  heart_rate_recovery: { label: "Heart rate recovery (1 min)", unit: "bpm", category: "heart", decimals: 0 },
  walking_steadiness: { label: "Walking steadiness", unit: "%", category: "activity", decimals: 0 },
  sleep_analysis: { label: "Sleep", unit: "min", category: "sleep", decimals: 0 },
  mindful_session: { label: "Mindful minutes", unit: "min", category: "mindfulness", decimals: 0 },
} as const satisfies Record<string, MetricSpec>;

export type SampleTypeKey = keyof typeof SAMPLE_TYPES;

/** Sleep stage values (health_samples.category_value for sleep_analysis). */
export type SleepStage = "in_bed" | "asleep_unspecified" | "awake" | "asleep_core" | "asleep_deep" | "asleep_rem";

export function metricLabel(key: string): string {
  return (DAILY_METRICS as Record<string, MetricSpec>)[key]?.label ?? (SAMPLE_TYPES as Record<string, MetricSpec>)[key]?.label ?? key.replace(/_/g, " ");
}

export function metricSpec(key: string): MetricSpec | null {
  return (DAILY_METRICS as Record<string, MetricSpec>)[key] ?? (SAMPLE_TYPES as Record<string, MetricSpec>)[key] ?? null;
}

/**
 * The HealthKit data types EVOLV Sync can enable (health_integrations.
 * enabled_types, health_sync_state.data_type), grouped for the Sync Center.
 */
export const SYNC_TYPE_LABEL: Record<string, string> = {
  step_count: "Steps",
  distance_walking_running: "Walking + running distance",
  distance_cycling: "Cycling distance",
  distance_swimming: "Swimming distance",
  active_energy: "Active energy",
  basal_energy: "Resting energy",
  flights_climbed: "Flights climbed",
  exercise_time: "Exercise minutes",
  stand_hour: "Stand hours and ring goals",
  walking_speed: "Walking speed",
  walking_steadiness: "Walking steadiness",
  running_speed: "Running speed",
  running_power: "Running power",
  running_stride_length: "Running stride length",
  running_vertical_oscillation: "Vertical oscillation",
  running_ground_contact_time: "Ground contact time",
  heart_rate: "Heart rate",
  resting_heart_rate: "Resting heart rate",
  walking_heart_rate_avg: "Walking heart rate",
  hrv_sdnn: "Heart rate variability",
  vo2_max: "VO2 max",
  respiratory_rate: "Respiratory rate",
  oxygen_saturation: "Blood oxygen",
  blood_pressure_systolic: "Blood pressure (systolic)",
  blood_pressure_diastolic: "Blood pressure (diastolic)",
  heart_rate_recovery: "Heart rate recovery",
  sleep_analysis: "Sleep",
  body_mass: "Weight",
  height: "Height",
  bmi: "BMI",
  body_fat_pct: "Body fat",
  lean_body_mass: "Lean body mass",
  waist_circumference: "Waist circumference",
  workouts: "Workouts",
  dietary_energy: "Dietary energy",
  dietary_protein: "Protein",
  dietary_carbs: "Carbohydrates",
  dietary_fat: "Fat",
  dietary_fiber: "Fiber",
  dietary_sugar: "Sugar",
  dietary_sodium: "Sodium",
  water: "Water",
  mindful_session: "Mindful minutes",
  environmental_audio: "Environmental sound levels",
};

export function syncTypeLabel(t: string): string {
  return SYNC_TYPE_LABEL[t] ?? t.replace(/_/g, " ");
}
