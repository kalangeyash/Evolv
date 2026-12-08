import Foundation

// Swift mirrors of the records and screen models EVOLV Core returns
// (src/lib/db/types.ts, src/native/core.ts). Dates stay "yyyy-MM-dd" strings
// and times "HH:mm", exactly as stored, so nothing is shifted by time zones.
// `nil` always means "not recorded", never zero.

/// Any JSON value, for the parts of a record the app shows but never edits.
public enum AnyJSON: Codable, Hashable, Sendable {
    case null, bool(Bool), number(Double), string(String), array([AnyJSON]), object([String: AnyJSON])

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([AnyJSON].self) { self = .array(a) }
        else { self = .object(try c.decode([String: AnyJSON].self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let b): try c.encode(b)
        case .number(let n): try c.encode(n)
        case .string(let s): try c.encode(s)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }

    public subscript(key: String) -> AnyJSON? { if case .object(let o) = self { return o[key] } else { return nil } }
    public var string: String? { if case .string(let s) = self { return s } else { return nil } }
    public var number: Double? { if case .number(let n) = self { return n } else { return nil } }
    public var array: [AnyJSON] { if case .array(let a) = self { return a } else { return [] } }
    public var strings: [String] { array.compactMap(\.string) }
}

// MARK: - Nutrients

public enum Nutrient: String, CaseIterable, Codable, Sendable, Identifiable {
    case calories, protein, carbs, fat, fiber
    public var id: String { rawValue }
    public var title: String { rawValue.prefix(1).uppercased() + rawValue.dropFirst() }
    public var unit: String { self == .calories ? "kcal" : "g" }
}

public struct NutrientValues: Codable, Hashable, Sendable {
    public var calories: Double?
    public var protein: Double?
    public var carbs: Double?
    public var fat: Double?
    public var fiber: Double?

    public init(calories: Double? = nil, protein: Double? = nil, carbs: Double? = nil, fat: Double? = nil, fiber: Double? = nil) {
        self.calories = calories
        self.protein = protein
        self.carbs = carbs
        self.fat = fat
        self.fiber = fiber
    }

    public subscript(n: Nutrient) -> Double? {
        get {
            switch n {
            case .calories: return calories
            case .protein: return protein
            case .carbs: return carbs
            case .fat: return fat
            case .fiber: return fiber
            }
        }
        set {
            switch n {
            case .calories: calories = newValue
            case .protein: protein = newValue
            case .carbs: carbs = newValue
            case .fat: fat = newValue
            case .fiber: fiber = newValue
            }
        }
    }
}

public enum MealCategory: String, CaseIterable, Codable, Sendable, Identifiable {
    case breakfast, morning_snack, lunch, evening_snack, dinner, other
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .breakfast: return "Breakfast"
        case .morning_snack: return "Morning snack"
        case .lunch: return "Lunch"
        case .evening_snack: return "Evening snack"
        case .dinner: return "Dinner"
        case .other: return "Other"
        }
    }
    public var symbol: String {
        switch self {
        case .breakfast: return "sunrise"
        case .morning_snack, .evening_snack: return "carrot"
        case .lunch: return "sun.max"
        case .dinner: return "moon.stars"
        case .other: return "fork.knife"
        }
    }
    /// The website's default category for a time of day (inferMealCategory).
    public static func forTime(_ hour: Int) -> MealCategory {
        switch hour {
        case 4..<11: return .breakfast
        case 11..<12: return .morning_snack
        case 12..<16: return .lunch
        case 16..<19: return .evening_snack
        case 19..<24: return .dinner
        default: return .other
        }
    }
}

// MARK: - Records

public struct FoodItem: Codable, Hashable, Sendable {
    public var name: String
    public var brand: String?
    public var portion: String?
    public var weightG: Double?
    public var calories: Double?
    public var protein: Double?
    public var carbs: Double?
    public var fat: Double?
    public var fiber: Double?
}

public struct FoodDetails: Codable, Hashable, Sendable {
    public var items: [FoodItem]?
    public var proteinRich: Bool?
    public var fiberLevel: String?
    public var assumptions: [String]?
}

public struct FoodEntry: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var date: String
    public var time: String?
    public var order: Int?
    public var entryNumber: Int?
    public var mealCategory: MealCategory
    public var mealLabel: String?
    public var mealName: String
    public var description: String?
    public var quantity: String?
    public var brand: String?
    public var calories: Double?
    public var protein: Double?
    public var carbs: Double?
    public var fat: Double?
    public var fiber: Double?
    public var foodScore: Double?
    public var foodScoreScale: Double?
    public var approximateFields: [String]?
    public var source: String
    public var importId: String?
    public var corrected: Bool?
    public var correctedFields: [String]?
    public var notes: String?
    public var details: FoodDetails?
    public var updatedAt: String?

    public var nutrients: NutrientValues { NutrientValues(calories: calories, protein: protein, carbs: carbs, fat: fat, fiber: fiber) }
    public func isApproximate(_ n: Nutrient) -> Bool { approximateFields?.contains(n.rawValue) ?? false }
}

public struct ActivityStored: Codable, Hashable, Sendable {
    public var id: String
    public var date: String
    public var moveCalories: Double?
    public var moveGoal: Double?
    public var exerciseMinutes: Double?
    public var exerciseGoal: Double?
    public var standHours: Double?
    public var standGoal: Double?
    public var steps: Double?
    public var distanceKm: Double?
    public var source: String?
    public var notes: String?
    public var updatedAt: String?
}

/// A day's activity: EVOLV's record and Apple Health, reconciled per field.
public struct ActivityRecord: Codable, Hashable, Sendable {
    public var id: String?
    public var date: String
    public var moveCalories: Double?
    public var moveGoal: Double?
    public var exerciseMinutes: Double?
    public var exerciseGoal: Double?
    public var standHours: Double?
    public var standGoal: Double?
    public var steps: Double?
    public var distanceKm: Double?
    public var source: String?
    public var notes: String?
    public var origin: [String: String]?
    public var stored: ActivityStored?
    public var healthFields: [String]?
    public var healthSources: [String]?
}

public struct ActivityGoals: Codable, Hashable, Sendable {
    public var move: Double?
    public var exercise: Double?
    public var stand: Double?
    public var steps: Double?
}

public struct WeightEntry: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var date: String
    public var time: String?
    public var weightKg: Double
    public var source: String
    public var importId: String?
    public var note: String?
    public var readOnly: Bool?
    public var sourceName: String?
    public var updatedAt: String?
}

public enum MeasurementKey: String, CaseIterable, Codable, Sendable, Identifiable {
    case waistCm, chestCm, armCm, thighCm, hipCm, bodyFatPct
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .waistCm: return "Waist"
        case .chestCm: return "Chest"
        case .armCm: return "Arm"
        case .thighCm: return "Thigh"
        case .hipCm: return "Hip"
        case .bodyFatPct: return "Body fat"
        }
    }
    public var unit: String { self == .bodyFatPct ? "%" : "cm" }
}

public struct BodyMeasurement: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var date: String
    public var waistCm: Double?
    public var chestCm: Double?
    public var armCm: Double?
    public var thighCm: Double?
    public var hipCm: Double?
    public var bodyFatPct: Double?
    public var source: String?
    public var note: String?
    public var readOnly: Bool?
    public var updatedAt: String?

    public subscript(k: MeasurementKey) -> Double? {
        switch k {
        case .waistCm: return waistCm
        case .chestCm: return chestCm
        case .armCm: return armCm
        case .thighCm: return thighCm
        case .hipCm: return hipCm
        case .bodyFatPct: return bodyFatPct
        }
    }
}

public struct GoalVersion: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var effectiveFrom: String
    public var calories: Double
    public var protein: Double
    public var carbs: Double
    public var fat: Double
    public var fiber: Double
    public var steps: Double?
    public var moveCalories: Double?
    public var exerciseMinutes: Double?
    public var standHours: Double?
    public var targetWeightKg: Double?
    public var targetWaistCm: Double?
    public var note: String?
    public var source: String?

    public subscript(n: Nutrient) -> Double {
        switch n {
        case .calories: return calories
        case .protein: return protein
        case .carbs: return carbs
        case .fat: return fat
        case .fiber: return fiber
        }
    }
}

public struct UserProfile: Codable, Hashable, Sendable {
    public var id: String
    public var displayName: String?
    public var dateOfBirth: String?
    public var ageYears: Double?
    public var sex: String?
    public var heightCm: Double?
    public var primaryGoal: String?
    public var secondaryGoals: [String]?
    public var activityDevice: String?
    public var country: String?
    public var timezone: String?
    public var currency: String?
    public var fitnessExperience: String?
    public var activityLevel: String?
    public var dietaryPreferences: String?
    public var foodAllergies: String?
    public var foodRestrictions: String?
    public var workoutPreferences: String?
    public var targetTimeline: String?
    public var maintenanceCaloriesOverride: Double?
}

public struct AppSettings: Codable, Hashable, Sendable {
    public var id: String
    public var theme: String?
    public var dashboardRangeDays: Int?
    public var lastBackupAt: String?
    public var backupReminderDays: Int?
    public var calorieTolerancePct: Double?
}

public struct WorkoutSet: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var setNumber: Int
    public var reps: Int?
    public var weightKg: Double?
    public var restSec: Double?
    public var notes: String?
}

public struct WorkoutExercise: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var exerciseId: String?
    public var name: String
    public var muscleGroup: String?
    public var order: Int?
    public var notes: String?
    public var sets: [WorkoutSet]
}

public struct AppleHealthMatch: Codable, Hashable, Sendable {
    public var name: String?
    public var sourceName: String?
    public var durationMin: Double?
    public var calories: Double?
    public var avgHeartRate: Double?
    public var distanceKm: Double?
}

public enum WorkoutType: String, CaseIterable, Codable, Sendable, Identifiable {
    case strength, walking, running, cycling, swimming, cardio, sports, other
    public var id: String { rawValue }
    public var title: String { rawValue.prefix(1).uppercased() + rawValue.dropFirst() }
    public var symbol: String {
        switch self {
        case .strength: return "dumbbell"
        case .walking: return "figure.walk"
        case .running: return "figure.run"
        case .cycling: return "figure.outdoor.cycle"
        case .swimming: return "figure.pool.swim"
        case .cardio: return "heart"
        case .sports: return "sportscourt"
        case .other: return "figure.mixed.cardio"
        }
    }
}

/// A session with its exercises and sets nested (Apple Health workouts have none and are read-only).
public struct WorkoutSession: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var date: String
    public var startTime: String?
    public var name: String
    public var type: WorkoutType
    public var durationMin: Double?
    public var distanceKm: Double?
    public var calories: Double?
    public var avgHeartRate: Double?
    public var avgSpeedKmh: Double?
    public var notes: String?
    public var source: String
    public var importId: String?
    public var updatedAt: String?
    public var exercises: [WorkoutExercise]
    public var volumeKg: Double?
    public var setCount: Int?
    public var readOnly: Bool?
    public var appleHealth: AppleHealthMatch?
}

public struct ExerciseDefinition: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var muscleGroup: String
    public var equipment: String?
    public var category: String
    public var builtIn: Bool?
}

public struct ImportSummary: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var date: String
    public var parserVersion: String?
    public var metadata: AnyJSON?
    public var reportedTotals: NutrientValues?
    public var calculatedTotals: NutrientValues?
    public var energyBalanceText: String?
    public var notes: [String]?
    public var uncertainties: [String]?
    public var warnings: [String]?
    public var status: String
    public var mode: String?
    public var createdAt: String?
    public var rawText: String?
    public var details: AnyJSON?

    public var isJSON: Bool { metadata?["format"]?.string == "json" }
    public var reportType: String? { metadata?["reportType"]?.string }
}

// MARK: - Shared analytics shapes

public struct DailyWeight: Codable, Hashable, Sendable { public var date: String; public var weightKg: Double; public var readings: Int? }
public struct MovingAveragePoint: Codable, Hashable, Sendable { public var date: String; public var weightKg: Double; public var average: Double; public var samples: Int }
public struct WeekChange: Codable, Hashable, Sendable { public var current: Double; public var previous: Double; public var change: Double }
public struct WeightTrend: Codable, Hashable, Sendable { public var kgPerWeek: Double; public var samples: Int; public var spanDays: Int }
public struct PeriodAverage: Codable, Hashable, Sendable { public var key: String; public var start: String; public var average: Double; public var samples: Int }
public struct MacroShare: Codable, Hashable, Sendable { public var protein: Double; public var carbs: Double; public var fat: Double; public var derivedKcal: Double }
public struct MetCount: Codable, Hashable, Sendable { public var met: Int; public var of: Int }

public struct NutrientProgress: Codable, Hashable, Sendable, Identifiable {
    public var key: Nutrient
    public var consumed: Double?
    public var target: Double?
    public var remaining: Double?
    public var ratio: Double?
    /// below | within | above | unknown (the website's progressState).
    public var state: String
    public var met: Bool?
    public var id: String { key.rawValue }
}

public struct DayNutrition: Codable, Hashable, Sendable {
    public var date: String
    public var logged: Bool
    public var totals: NutrientValues
    public var source: String
    public var entryCount: Int
    public var missing: [String: Int]?
    public var progress: [NutrientProgress]?
    public var macroShare: MacroShare?
    public var foodScore: Double?
    public var targets: NutrientValues?
    public var met: [String: Bool?]?
}

public struct DayObservation: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var text: String
    public var tone: String
}

public struct IntakePoint: Codable, Hashable, Sendable {
    public var time: String
    public var minutes: Double
    public var calories: Double
    public var protein: Double
    public var label: String
    public var partial: Bool
}

public struct MealGroup: Codable, Hashable, Sendable, Identifiable {
    public var category: MealCategory
    public var entries: [FoodEntry]
    public var id: String { category.rawValue }
}

public struct HealthNutritionDay: Codable, Hashable, Sendable {
    public var calories: Double?
    public var protein: Double?
    public var carbs: Double?
    public var fat: Double?
    public var fiber: Double?
    public var waterMl: Double?
    public var sources: [String]?
}

// MARK: - Screens

public struct DayScreen: Codable, Sendable {
    public struct Weight: Codable, Sendable {
        public var latest: DailyWeight?
        public var previous: DailyWeight?
        public var movingAverage: MovingAveragePoint?
        public var weekChange: WeekChange?
        public var trend: WeightTrend?
        public var onDay: [WeightEntry]
        public var recent: [DailyWeight]
    }
    public struct Override: Codable, Sendable { public var id: String; public var totals: NutrientValues; public var importId: String? }
    public var date: String
    public var goals: GoalVersion?
    public var nutrition: DayNutrition
    public var override: Override?
    public var food: [FoodEntry]
    public var meals: [MealGroup]
    public var intake: [IntakePoint]
    public var untimedEntries: Int
    public var activity: ActivityRecord?
    public var activityGoals: ActivityGoals?
    public var weight: Weight
    public var sessions: [WorkoutSession]
    public var observations: [DayObservation]
    public var imports: [ImportSummary]
    public var appleHealthNutrition: HealthNutritionDay?
}

public struct NutritionScreen: Codable, Sendable {
    public struct Period: Codable, Sendable {
        public var start: String
        public var end: String
        public var days: Int
        public var loggedDays: Int
        public var averages: NutrientValues
        public var targetMetDays: [String: MetCount]
    }
    public struct Meal: Codable, Sendable, Identifiable { public var category: MealCategory; public var entries: Int; public var totals: NutrientValues; public var id: String { category.rawValue } }
    public struct Frequent: Codable, Sendable, Identifiable {
        public var key: String
        public var name: String
        public var count: Int
        public var lastDate: String
        public var avgCalories: Double?
        public var avgProtein: Double?
        public var id: String { key }
    }
    public struct Streak: Codable, Sendable { public var count: Int; public var since: String? }
    public var mode: String
    public var start: String
    public var end: String
    public var period: Period
    public var days: [DayNutrition]
    public var meals: [Meal]
    public var macroShare: MacroShare?
    public var foodScore: Double?
    public var frequent: [Frequent]
    public var streaks: [String: Streak]
    public var targets: GoalVersion?
}

public struct ActivityScreen: Codable, Sendable {
    public struct Day: Codable, Sendable, Identifiable { public var date: String; public var entry: ActivityRecord?; public var goals: ActivityGoals; public var id: String { date } }
    public struct Summary: Codable, Sendable {
        public var daysWithData: Int
        public var days: Int
        public var avgSteps: Double?
        public var avgMove: Double?
        public var avgExercise: Double?
        public var avgStand: Double?
        public var totalDistanceKm: Double?
        public var totalExerciseMin: Double?
        public var moveGoalMet: MetCount
        public var exerciseGoalMet: MetCount
        public var standGoalMet: MetCount
        public var stepGoalMet: MetCount
    }
    public struct Energy: Codable, Sendable { public var active: Double?; public var basal: Double?; public var total: Double?; public var flights: Double? }
    public struct Week: Codable, Sendable, Identifiable { public var week: String; public var sessions: Int; public var minutes: Double?; public var id: String { week } }
    public var date: String
    public var start: String
    public var days: Int
    public var series: [Day]
    public var summary: Summary
    public var today: ActivityRecord?
    public var stored: ActivityStored?
    public var energy: Energy
    public var sessions: [WorkoutSession]
    public var weekly: [Week]
    public var appleHealthConnected: Bool
}

public struct BodyScreen: Codable, Sendable {
    public struct BMICategory: Codable, Sendable { public var who: String; public var asianIndian: String }
    public struct Change: Codable, Sendable, Identifiable {
        public struct Point: Codable, Sendable { public var date: String; public var value: Double }
        public var key: MeasurementKey
        public var first: Point?
        public var latest: Point?
        public var change: Double?
        public var count: Int
        public var id: String { key.rawValue }
    }
    public var date: String
    public var heightCm: Double?
    public var weights: [WeightEntry]
    public var daily: [DailyWeight]
    public var movingAverage: [MovingAveragePoint]
    public var weekly: [PeriodAverage]
    public var monthly: [PeriodAverage]
    public var weekChange: WeekChange?
    public var trend: WeightTrend?
    public var latest: DailyWeight?
    public var first: DailyWeight?
    public var bmi: Double?
    public var bmiCategory: BMICategory?
    public var measurements: [BodyMeasurement]
    public var measurementChanges: [Change]
    public var targetWeightKg: Double?
    public var targetWaistCm: Double?
}

public struct SleepScreen: Codable, Sendable {
    public struct Session: Codable, Sendable {
        public var start: String
        public var end: String
        public var asleepMin: Double
        public var awakeMin: Double
        public var remMin: Double
        public var coreMin: Double
        public var deepMin: Double
        public var unspecifiedMin: Double
        public var inBedMin: Double?
        public var staged: Bool
        public var source: String
    }
    public struct Night: Codable, Sendable, Identifiable { public var date: String; public var main: Session; public var asleepMin: Double; public var inBedMin: Double?; public var id: String { date } }
    public struct Point: Codable, Sendable, Identifiable {
        public var date: String
        public var asleepMin: Double?
        public var deepMin: Double?
        public var remMin: Double?
        public var coreMin: Double?
        public var awakeMin: Double?
        public var restingHeartRate: Double?
        public var hrv: Double?
        public var id: String { date }
    }
    public struct Consistency: Codable, Sendable { public var bedtimeSdMin: Double; public var wakeSdMin: Double; public var nights: Int }
    public struct Dated: Codable, Sendable { public var value: Double?; public var date: String }
    public var date: String
    public var days: Int
    public var nights: [Night]
    public var last: Night?
    public var series: [Point]
    public var consistency: Consistency?
    public var avgAsleepMin: Double?
    public var prevAvgAsleepMin: Double?
    public var avgRestingHeartRate: Double?
    public var prevRestingHeartRate: Double?
    public var avgHrv: Double?
    public var prevHrv: Double?
    public var vo2Max: Dated?
    public var respiratoryRate: Double?
    public var oxygenSaturation: Double?
    public var mindfulMin: Double
    public var appleHealthConnected: Bool
    public var hasData: Bool
}

public struct ExerciseRecord: Codable, Sendable, Identifiable {
    public struct Top: Codable, Sendable { public var weightKg: Double?; public var reps: Int?; public var date: String }
    public struct E1RM: Codable, Sendable { public var value: Double; public var weightKg: Double; public var reps: Int; public var date: String }
    public struct Step: Codable, Sendable { public var date: String; public var topWeight: Double?; public var bestE1RM: Double?; public var volume: Double }
    public var name: String
    public var muscleGroup: String?
    public var sessions: Int
    public var totalSets: Int
    public var maxWeight: Top?
    public var maxReps: Top?
    public var bestE1RM: E1RM?
    public var progression: [Step]
    public var id: String { name }
}

public struct TrainingScreen: Codable, Sendable {
    public struct Group: Codable, Sendable, Identifiable { public var group: String; public var sets: Int; public var id: String { group } }
    public var sessions: [WorkoutSession]
    public var records: [ExerciseRecord]
    public var muscleGroups: [Group]
    public var weekly: [ActivityScreen.Week]
    public var library: [ExerciseDefinition]
    public var e1rmFormula: String
}

public struct Insight: Codable, Sendable, Identifiable {
    public struct Range: Codable, Sendable { public var start: String; public var end: String }
    public var id: String
    public var title: String
    public var observation: String
    public var evidence: String
    public var range: Range
    public var why: String
    public var action: String
    public var tone: String
    public var area: String
}

public struct MaintenanceEstimate: Codable, Sendable {
    public var kcal: Double?
    public var confidence: String
    public var method: String
    public var assumptions: [String]
    public var missingInputs: [String]
}

public struct InsightsScreen: Codable, Sendable {
    public struct Balance: Codable, Sendable { public var intake: Double?; public var maintenance: Double?; public var balance: Double?; public var confidence: String; public var reason: String? }
    public struct Energy: Codable, Sendable {
        public var formula: MaintenanceEstimate?
        public var trend: MaintenanceEstimate?
        public var chosen: MaintenanceEstimate?
        public var confidenceLabel: String?
        public var today: Balance?
        public var avg7Intake: Double?
        public var avg7Balance: Double?
    }
    public var date: String
    public var insights: [Insight]
    public var energy: Energy
}

public struct CalendarScreen: Codable, Sendable {
    public struct Day: Codable, Sendable, Identifiable {
        public var date: String
        public var inMonth: Bool
        public var calories: Double?
        public var caloriesTarget: Double?
        public var imported: Bool
        public var food: Bool
        public var protein: Bool?
        public var fiber: Bool?
        public var activity: Bool
        public var workout: Bool
        public var weight: Bool
        public var id: String { date }
    }
    public var month: String
    public var prevMonth: String
    public var nextMonth: String
    public var days: [Day]
}

public struct MacroConsistency: Codable, Sendable { public var derived: Double; public var target: Double; public var difference: Double; public var differencePct: Double; public var material: Bool }

public struct GoalsScreen: Codable, Sendable {
    public var versions: [GoalVersion]
    public var current: GoalVersion?
    public var calorieTolerancePct: Double
    public var macroConsistency: MacroConsistency?
}

public struct ProfileScreen: Codable, Sendable {
    public var profile: UserProfile?
    public var settings: AppSettings?
    public var latestWeight: DailyWeight?
    public var maintenance: MaintenanceEstimate?
}

public struct HealthScreen: Codable, Sendable {
    public struct Integration: Codable, Sendable, Identifiable {
        public var id: String
        public var deviceName: String?
        public var deviceModel: String?
        public var connectionStatus: String
        public var connectedAt: String?
        public var lastSyncAt: String?
        public var lastStatus: String?
        public var historyStart: String?
    }
    public struct Run: Codable, Sendable, Identifiable {
        public var id: String
        public var trigger: String
        public var status: String
        public var startedAt: String
        public var inserted: Int
        public var updated: Int
        public var deleted: Int
        public var failed: Int
        public var error: String?
    }
    public struct Count: Codable, Sendable { public var count: Int; public var first: String?; public var last: String? }
    public struct Summary: Codable, Sendable { public var samples: [String: Count]?; public var metrics: [String: Count]?; public var workouts: Count? }
    public var integrations: [Integration]
    public var summary: Summary?
    public var runs: [Run]
}

// MARK: - Import

public struct ImportIssue: Codable, Hashable, Sendable { public var level: String; public var message: String; public var field: String? }

public struct ParsedEntry: Codable, Hashable, Sendable, Identifiable {
    public var key: String
    public var include: Bool
    public var entryNumber: Int?
    public var time: String?
    public var mealCategory: MealCategory
    public var mealName: String
    public var quantity: String?
    public var brand: String?
    public var calories: Double?
    public var protein: Double?
    public var carbs: Double?
    public var fat: Double?
    public var fiber: Double?
    public var approximateFields: [String]?
    public var issues: [ImportIssue]?
    public var fromSummary: Bool?
    public var details: FoodDetails?
    public var id: String { key }
}

public struct ParsedWorkout: Codable, Hashable, Sendable, Identifiable {
    public struct Exercise: Codable, Hashable, Sendable {
        public struct Set: Codable, Hashable, Sendable { public var reps: Int?; public var weightKg: Double? }
        public var name: String
        public var muscleGroup: String?
        public var sets: [Set]
    }
    public var key: String
    public var include: Bool
    public var name: String
    public var type: WorkoutType
    public var durationMin: Double?
    public var distanceKm: Double?
    public var calories: Double?
    public var startTime: String?
    public var exercises: [Exercise]?
    public var id: String { key }
}

public struct ParsedReport: Codable, Sendable {
    public struct Metadata: Codable, Sendable { public var date: String?; public var weightKg: Double?; public var goal: String? }
    public var parserVersion: String
    public var metadata: Metadata
    public var entries: [ParsedEntry]
    public var reportedTotals: NutrientValues
    public var reportedTargets: NutrientValues
    public var activity: ActivityStoredLite?
    public var workouts: [ParsedWorkout]
    public var energyBalanceText: String?
    public var notes: [String]
    public var uncertainties: [String]
    public var issues: [ImportIssue]
    public var format: String?
    public var reportType: String?
    public var totalsScope: String?
    public var details: AnyJSON?
}

public struct ActivityStoredLite: Codable, Hashable, Sendable {
    public var moveCalories: Double?
    public var moveGoal: Double?
    public var exerciseMinutes: Double?
    public var exerciseGoal: Double?
    public var standHours: Double?
    public var standGoal: Double?
    public var steps: Double?
    public var distanceKm: Double?
}

public struct TotalComparison: Codable, Hashable, Sendable, Identifiable {
    public var key: Nutrient
    public var calculated: Double?
    public var reported: Double?
    public var difference: Double?
    public var status: String
    public var entriesMissing: Int
    public var id: String { key.rawValue }
}

public struct ImportValidation: Codable, Sendable {
    public var calculatedTotals: NutrientValues
    public var comparisons: [TotalComparison]
    public var hasDiscrepancy: Bool
    public var errors: [ImportIssue]
    public var warnings: [ImportIssue]
    public var infos: [ImportIssue]
    public var canImport: Bool
    public var includedEntries: Int
}

public struct ImportPreview: Codable, Sendable {
    public struct Duplicates: Codable, Sendable {
        public struct Previous: Codable, Sendable { public var id: String; public var createdAt: String?; public var calories: Double?; public var mode: String? }
        public var identical: Bool
        public var sameContent: Bool
        public var sameDate: [Previous]
        public var existingFoodCount: Int
        public var existingManualFoodCount: Int
    }
    public var session: String
    public var report: ParsedReport
    public var validation: ImportValidation
    public var duplicates: Duplicates?
    public var mode: String?
    public var needsChoice: Bool
    public var planStatus: [String: String]
    public var extras: [String]
    public var recordWeightDefault: Bool
    public var weightHint: String?
    public var canImport: Bool
}

public struct ImportResult: Codable, Sendable {
    public struct Added: Codable, Sendable { public var food: Int; public var workouts: Int; public var activity: Bool; public var weight: Bool }
    public struct Updated: Codable, Sendable { public var food: Int; public var activity: Bool; public var weight: Bool }
    public struct Skipped: Codable, Sendable { public var food: Int; public var workouts: Int; public var activityFields: [String]; public var correctedFood: Int }
    public var importId: String
    public var date: String
    public var added: Added
    public var updated: Updated
    public var skipped: Skipped
    public var extras: [String]
    public var replacedImports: Int
    public var removedFood: Int
}

public struct FrequentFood: Codable, Sendable, Identifiable {
    public var key: String
    public var name: String
    public var count: Int
    public var lastDate: String
    public var avgCalories: Double?
    public var avgProtein: Double?
    public var id: String { key }
}

public struct UsageInfo: Codable, Sendable {
    public var counts: [String: Int]?
    public var raw_report_bytes: Double?
    public var database_bytes: Double?
}
