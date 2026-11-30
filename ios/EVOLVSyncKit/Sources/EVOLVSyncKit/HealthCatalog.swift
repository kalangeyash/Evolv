import Foundation

/// Every HealthKit data type EVOLV Sync reads, and how each reaches EVOLV.
///
/// The keys (raw values, sample types and metric names) are the contract with
/// the website: src/lib/health/catalog.ts reads them. Change both together.
///
/// Three kinds of data:
/// - `.samples`: individual measurements uploaded one by one (weigh-ins,
///   resting heart rate, sleep stages). Low volume, each meaningful alone.
/// - `.dailyStatistics`: one value per day computed by HealthKit's statistics
///   queries. For cumulative quantities HealthKit merges overlapping sources
///   (iPhone and Apple Watch both count steps) by the user's source priority,
///   so nothing is double-counted. Raw samples of these types are never
///   uploaded (heart rate alone can be thousands of samples a day).
/// - `.workouts`: HKWorkout objects with their statistics.
public enum SyncTypeID: String, CaseIterable, Codable, CodingKeyRepresentable, Sendable, Comparable {
    // Activity
    case stepCount = "step_count"
    case distanceWalkingRunning = "distance_walking_running"
    case distanceCycling = "distance_cycling"
    case distanceSwimming = "distance_swimming"
    case activeEnergy = "active_energy"
    case basalEnergy = "basal_energy"
    case flightsClimbed = "flights_climbed"
    case exerciseTime = "exercise_time"
    case standHour = "stand_hour"
    case walkingSpeed = "walking_speed"
    case walkingSteadiness = "walking_steadiness"
    case runningSpeed = "running_speed"
    case runningPower = "running_power"
    case runningStrideLength = "running_stride_length"
    case runningVerticalOscillation = "running_vertical_oscillation"
    case runningGroundContactTime = "running_ground_contact_time"
    // Heart and vitals
    case heartRate = "heart_rate"
    case restingHeartRate = "resting_heart_rate"
    case walkingHeartRateAverage = "walking_heart_rate_avg"
    case hrvSDNN = "hrv_sdnn"
    case vo2Max = "vo2_max"
    case respiratoryRate = "respiratory_rate"
    case oxygenSaturation = "oxygen_saturation"
    case bloodPressureSystolic = "blood_pressure_systolic"
    case bloodPressureDiastolic = "blood_pressure_diastolic"
    case heartRateRecovery = "heart_rate_recovery"
    // Sleep
    case sleepAnalysis = "sleep_analysis"
    // Body
    case bodyMass = "body_mass"
    case height = "height"
    case bmi = "bmi"
    case bodyFatPercentage = "body_fat_pct"
    case leanBodyMass = "lean_body_mass"
    case waistCircumference = "waist_circumference"
    // Workouts
    case workouts = "workouts"
    // Nutrition and water
    case dietaryEnergy = "dietary_energy"
    case dietaryProtein = "dietary_protein"
    case dietaryCarbs = "dietary_carbs"
    case dietaryFat = "dietary_fat"
    case dietaryFiber = "dietary_fiber"
    case dietarySugar = "dietary_sugar"
    case dietarySodium = "dietary_sodium"
    case water = "water"
    // Other
    case mindfulSession = "mindful_session"
    case environmentalAudio = "environmental_audio"

    public static func < (a: SyncTypeID, b: SyncTypeID) -> Bool {
        let order = SyncTypeID.allCases
        return order.firstIndex(of: a)! < order.firstIndex(of: b)!
    }
}

public enum SyncKind: Sendable, Equatable {
    case samples
    case dailyStatistics
    case workouts
}

public enum HealthCategory: String, CaseIterable, Codable, Sendable, Identifiable {
    case activity, heart, sleep, body, workouts, nutrition, mindfulness, environment

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .activity: return "Activity"
        case .heart: return "Heart and vitals"
        case .sleep: return "Sleep"
        case .body: return "Body measurements"
        case .workouts: return "Workouts"
        case .nutrition: return "Nutrition and water"
        case .mindfulness: return "Mindfulness"
        case .environment: return "Hearing"
        }
    }

    /// Why EVOLV reads this category (shown before Apple's permission sheet).
    public var purpose: String {
        switch self {
        case .activity: return "Steps, distance, active and resting energy, exercise minutes, stand hours and your ring goals fill EVOLV's Activity page and daily rings."
        case .heart: return "Resting heart rate, heart rate variability, VO2 max and other vitals appear in Sleep & Recovery and show long-term trends."
        case .sleep: return "Sleep sessions and stages (core, deep, REM, awake) build your sleep history and consistency."
        case .body: return "Weigh-ins, body fat, lean mass and waist from a smart scale or other apps join your Body Analytics trends."
        case .workouts: return "Workouts recorded by Apple Watch or other apps appear in Training next to the sessions you log in EVOLV."
        case .nutrition: return "Dietary totals and water logged in other apps are shown for reference. They are never added to the meals you log in EVOLV."
        case .mindfulness: return "Mindful minutes, shown alongside sleep and recovery."
        case .environment: return "Average environmental sound levels, shown with your daily activity."
        }
    }

    public var symbol: String {
        switch self {
        case .activity: return "flame"
        case .heart: return "heart"
        case .sleep: return "bed.double"
        case .body: return "scalemass"
        case .workouts: return "figure.run"
        case .nutrition: return "fork.knife"
        case .mindfulness: return "brain.head.profile"
        case .environment: return "ear"
        }
    }

    public var types: [SyncTypeID] { SyncTypeID.allCases.filter { $0.category == self } }
}

/// How a daily metric is computed from HealthKit.
public enum Statistic: String, Sendable, Codable {
    case sum, average, minimum, maximum
    /// From the Apple Watch activity summary (ring goals, stand hours).
    case activitySummary
}

/// One daily value a type produces (health_daily_metrics.metric).
public struct MetricOutput: Sendable, Equatable {
    public let metric: String
    public let unit: String
    public let statistic: Statistic
}

public enum BackgroundFrequency: Sendable {
    case immediate, hourly, daily
}

public extension SyncTypeID {
    var kind: SyncKind {
        switch self {
        case .stepCount, .distanceWalkingRunning, .distanceCycling, .distanceSwimming, .activeEnergy, .basalEnergy,
             .flightsClimbed, .exerciseTime, .standHour, .walkingSpeed, .runningSpeed, .runningPower,
             .runningStrideLength, .runningVerticalOscillation, .runningGroundContactTime, .heartRate,
             .dietaryEnergy, .dietaryProtein, .dietaryCarbs, .dietaryFat, .dietaryFiber, .dietarySugar,
             .dietarySodium, .water, .environmentalAudio:
            return .dailyStatistics
        case .workouts:
            return .workouts
        default:
            return .samples
        }
    }

    var category: HealthCategory {
        switch self {
        case .stepCount, .distanceWalkingRunning, .distanceCycling, .distanceSwimming, .activeEnergy, .basalEnergy,
             .flightsClimbed, .exerciseTime, .standHour, .walkingSpeed, .walkingSteadiness, .runningSpeed,
             .runningPower, .runningStrideLength, .runningVerticalOscillation, .runningGroundContactTime:
            return .activity
        case .heartRate, .restingHeartRate, .walkingHeartRateAverage, .hrvSDNN, .vo2Max, .respiratoryRate,
             .oxygenSaturation, .bloodPressureSystolic, .bloodPressureDiastolic, .heartRateRecovery:
            return .heart
        case .sleepAnalysis: return .sleep
        case .bodyMass, .height, .bmi, .bodyFatPercentage, .leanBodyMass, .waistCircumference: return .body
        case .workouts: return .workouts
        case .dietaryEnergy, .dietaryProtein, .dietaryCarbs, .dietaryFat, .dietaryFiber, .dietarySugar, .dietarySodium, .water:
            return .nutrition
        case .mindfulSession: return .mindfulness
        case .environmentalAudio: return .environment
        }
    }

    var title: String {
        switch self {
        case .stepCount: return "Steps"
        case .distanceWalkingRunning: return "Walking + running distance"
        case .distanceCycling: return "Cycling distance"
        case .distanceSwimming: return "Swimming distance"
        case .activeEnergy: return "Active energy"
        case .basalEnergy: return "Resting energy"
        case .flightsClimbed: return "Flights climbed"
        case .exerciseTime: return "Exercise minutes"
        case .standHour: return "Stand hours and ring goals"
        case .walkingSpeed: return "Walking speed"
        case .walkingSteadiness: return "Walking steadiness"
        case .runningSpeed: return "Running speed"
        case .runningPower: return "Running power"
        case .runningStrideLength: return "Running stride length"
        case .runningVerticalOscillation: return "Vertical oscillation"
        case .runningGroundContactTime: return "Ground contact time"
        case .heartRate: return "Heart rate"
        case .restingHeartRate: return "Resting heart rate"
        case .walkingHeartRateAverage: return "Walking heart rate"
        case .hrvSDNN: return "Heart rate variability"
        case .vo2Max: return "VO2 max"
        case .respiratoryRate: return "Respiratory rate"
        case .oxygenSaturation: return "Blood oxygen"
        case .bloodPressureSystolic: return "Blood pressure (systolic)"
        case .bloodPressureDiastolic: return "Blood pressure (diastolic)"
        case .heartRateRecovery: return "Heart rate recovery"
        case .sleepAnalysis: return "Sleep"
        case .bodyMass: return "Weight"
        case .height: return "Height"
        case .bmi: return "BMI"
        case .bodyFatPercentage: return "Body fat"
        case .leanBodyMass: return "Lean body mass"
        case .waistCircumference: return "Waist circumference"
        case .workouts: return "Workouts"
        case .dietaryEnergy: return "Dietary energy"
        case .dietaryProtein: return "Protein"
        case .dietaryCarbs: return "Carbohydrates"
        case .dietaryFat: return "Fat"
        case .dietaryFiber: return "Fiber"
        case .dietarySugar: return "Sugar"
        case .dietarySodium: return "Sodium"
        case .water: return "Water"
        case .mindfulSession: return "Mindful minutes"
        case .environmentalAudio: return "Environmental sound levels"
        }
    }

    /// health_samples.sample_type for `.samples` types.
    var sampleType: String { rawValue }

    /// The daily metrics a `.dailyStatistics` type produces.
    var outputs: [MetricOutput] {
        func o(_ m: String, _ u: String, _ s: Statistic) -> MetricOutput { MetricOutput(metric: m, unit: u, statistic: s) }
        switch self {
        case .stepCount: return [o("steps", "count", .sum)]
        case .distanceWalkingRunning: return [o("walking_running_distance_km", "km", .sum)]
        case .distanceCycling: return [o("cycling_distance_km", "km", .sum)]
        case .distanceSwimming: return [o("swimming_distance_m", "m", .sum)]
        case .activeEnergy: return [o("active_energy_kcal", "kcal", .sum), o("move_goal_kcal", "kcal", .activitySummary)]
        case .basalEnergy: return [o("basal_energy_kcal", "kcal", .sum)]
        case .flightsClimbed: return [o("flights_climbed", "count", .sum)]
        case .exerciseTime: return [o("exercise_min", "min", .sum), o("exercise_goal_min", "min", .activitySummary)]
        case .standHour: return [o("stand_hours", "hr", .activitySummary), o("stand_goal_hours", "hr", .activitySummary)]
        case .walkingSpeed: return [o("walking_speed_avg_kmh", "km/h", .average)]
        case .runningSpeed: return [o("running_speed_avg_kmh", "km/h", .average)]
        case .runningPower: return [o("running_power_avg_w", "W", .average)]
        case .runningStrideLength: return [o("running_stride_length_avg_m", "m", .average)]
        case .runningVerticalOscillation: return [o("running_vertical_oscillation_avg_cm", "cm", .average)]
        case .runningGroundContactTime: return [o("running_ground_contact_avg_ms", "ms", .average)]
        case .heartRate:
            return [o("heart_rate_avg_bpm", "bpm", .average), o("heart_rate_min_bpm", "bpm", .minimum), o("heart_rate_max_bpm", "bpm", .maximum)]
        case .dietaryEnergy: return [o("dietary_energy_kcal", "kcal", .sum)]
        case .dietaryProtein: return [o("dietary_protein_g", "g", .sum)]
        case .dietaryCarbs: return [o("dietary_carbs_g", "g", .sum)]
        case .dietaryFat: return [o("dietary_fat_g", "g", .sum)]
        case .dietaryFiber: return [o("dietary_fiber_g", "g", .sum)]
        case .dietarySugar: return [o("dietary_sugar_g", "g", .sum)]
        case .dietarySodium: return [o("dietary_sodium_mg", "mg", .sum)]
        case .water: return [o("water_ml", "ml", .sum)]
        case .environmentalAudio: return [o("environmental_audio_avg_dba", "dBA", .average)]
        default: return []
        }
    }

    /// Unit label stored with samples of this type.
    var sampleUnit: String {
        switch self {
        case .restingHeartRate, .walkingHeartRateAverage, .heartRateRecovery: return "bpm"
        case .hrvSDNN: return "ms"
        case .vo2Max: return "mL/kg·min"
        case .respiratoryRate: return "breaths/min"
        case .oxygenSaturation, .bodyFatPercentage, .walkingSteadiness: return "%"
        case .bloodPressureSystolic, .bloodPressureDiastolic: return "mmHg"
        case .bodyMass, .leanBodyMass: return "kg"
        case .height, .waistCircumference: return "cm"
        case .bmi: return "count"
        case .sleepAnalysis, .mindfulSession: return "min"
        default: return ""
        }
    }

    /// How often HealthKit may wake the app for new data. iOS can deliver
    /// less often (and caps some types, such as steps, at hourly).
    var backgroundFrequency: BackgroundFrequency {
        switch kind {
        case .samples, .workouts: return .immediate
        case .dailyStatistics: return category == .nutrition ? .hourly : .hourly
        }
    }

    /// Processing order: what people look at first (workouts, body, sleep)
    /// before high-volume daily statistics.
    static var syncOrder: [SyncTypeID] {
        let rank: (SyncTypeID) -> Int = {
            switch $0.kind {
            case .workouts: return 0
            case .samples: return 1
            case .dailyStatistics: return 2
            }
        }
        return allCases.sorted { (rank($0), allCases.firstIndex(of: $0)!) < (rank($1), allCases.firstIndex(of: $1)!) }
    }
}

/// How far back the first import reaches.
public enum HistoryRange: String, CaseIterable, Codable, Sendable, Identifiable {
    case days7, days30, days90, year1, all

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .days7: return "Last 7 days"
        case .days30: return "Last 30 days"
        case .days90: return "Last 90 days"
        case .year1: return "Last year"
        case .all: return "All available history"
        }
    }

    public var days: Int? {
        switch self {
        case .days7: return 7
        case .days30: return 30
        case .days90: return 90
        case .year1: return 365
        case .all: return nil
        }
    }

    /// First day imported; nil means everything HealthKit has.
    public func startDay(today: LocalDay, calendar: DayCalendar) -> LocalDay? {
        days.map { calendar.adding(-($0 - 1), to: today) }
    }
}
