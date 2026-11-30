#if canImport(HealthKit)
import Foundation
import HealthKit

/// HealthDataSource backed by HealthKit (read only; EVOLV Sync never writes to Apple Health).
public final class HealthKitDataSource: HealthDataSource, @unchecked Sendable {
    public let healthStore: HKHealthStore

    public init(healthStore: HKHealthStore = HKHealthStore()) {
        self.healthStore = healthStore
    }

    public var isAvailable: Bool { HKHealthStore.isHealthDataAvailable() }

    // MARK: Types and units

    public static func sampleType(for t: SyncTypeID) -> HKSampleType? {
        func q(_ id: HKQuantityTypeIdentifier) -> HKSampleType { HKQuantityType(id) }
        switch t {
        case .stepCount: return q(.stepCount)
        case .distanceWalkingRunning: return q(.distanceWalkingRunning)
        case .distanceCycling: return q(.distanceCycling)
        case .distanceSwimming: return q(.distanceSwimming)
        case .activeEnergy: return q(.activeEnergyBurned)
        case .basalEnergy: return q(.basalEnergyBurned)
        case .flightsClimbed: return q(.flightsClimbed)
        case .exerciseTime: return q(.appleExerciseTime)
        case .standHour: return HKCategoryType(.appleStandHour)
        case .walkingSpeed: return q(.walkingSpeed)
        case .walkingSteadiness: return q(.appleWalkingSteadiness)
        case .runningSpeed: return q(.runningSpeed)
        case .runningPower: return q(.runningPower)
        case .runningStrideLength: return q(.runningStrideLength)
        case .runningVerticalOscillation: return q(.runningVerticalOscillation)
        case .runningGroundContactTime: return q(.runningGroundContactTime)
        case .heartRate: return q(.heartRate)
        case .restingHeartRate: return q(.restingHeartRate)
        case .walkingHeartRateAverage: return q(.walkingHeartRateAverage)
        case .hrvSDNN: return q(.heartRateVariabilitySDNN)
        case .vo2Max: return q(.vo2Max)
        case .respiratoryRate: return q(.respiratoryRate)
        case .oxygenSaturation: return q(.oxygenSaturation)
        case .bloodPressureSystolic: return q(.bloodPressureSystolic)
        case .bloodPressureDiastolic: return q(.bloodPressureDiastolic)
        case .heartRateRecovery: return q(.heartRateRecoveryOneMinute)
        case .sleepAnalysis: return HKCategoryType(.sleepAnalysis)
        case .bodyMass: return q(.bodyMass)
        case .height: return q(.height)
        case .bmi: return q(.bodyMassIndex)
        case .bodyFatPercentage: return q(.bodyFatPercentage)
        case .leanBodyMass: return q(.leanBodyMass)
        case .waistCircumference: return q(.waistCircumference)
        case .workouts: return HKObjectType.workoutType()
        case .dietaryEnergy: return q(.dietaryEnergyConsumed)
        case .dietaryProtein: return q(.dietaryProtein)
        case .dietaryCarbs: return q(.dietaryCarbohydrates)
        case .dietaryFat: return q(.dietaryFatTotal)
        case .dietaryFiber: return q(.dietaryFiber)
        case .dietarySugar: return q(.dietarySugar)
        case .dietarySodium: return q(.dietarySodium)
        case .water: return q(.dietaryWater)
        case .mindfulSession: return HKCategoryType(.mindfulSession)
        case .environmentalAudio: return q(.environmentalAudioExposure)
        }
    }

    static let bpm = HKUnit.count().unitDivided(by: .minute())
    static let kmh = HKUnit.meterUnit(with: .kilo).unitDivided(by: .hour())

    /// The unit values are read in (matches the units in HealthCatalog / catalog.ts).
    public static func unit(for t: SyncTypeID) -> HKUnit? {
        switch t {
        case .stepCount, .flightsClimbed, .bmi: return .count()
        case .distanceWalkingRunning, .distanceCycling: return .meterUnit(with: .kilo)
        case .distanceSwimming, .runningStrideLength: return .meter()
        case .activeEnergy, .basalEnergy, .dietaryEnergy: return .kilocalorie()
        case .exerciseTime: return .minute()
        case .walkingSpeed, .runningSpeed: return kmh
        case .runningPower: return .watt()
        case .runningVerticalOscillation, .height, .waistCircumference: return .meterUnit(with: .centi)
        case .runningGroundContactTime, .hrvSDNN: return .secondUnit(with: .milli)
        case .heartRate, .restingHeartRate, .walkingHeartRateAverage, .heartRateRecovery, .respiratoryRate: return bpm
        case .vo2Max: return HKUnit(from: "ml/kg*min")
        case .oxygenSaturation, .bodyFatPercentage, .walkingSteadiness: return .percent()
        case .bloodPressureSystolic, .bloodPressureDiastolic: return .millimeterOfMercury()
        case .bodyMass, .leanBodyMass: return .gramUnit(with: .kilo)
        case .dietaryProtein, .dietaryCarbs, .dietaryFat, .dietaryFiber, .dietarySugar: return .gram()
        case .dietarySodium: return .gramUnit(with: .milli)
        case .water: return .literUnit(with: .milli)
        case .environmentalAudio: return .decibelAWeightedSoundPressureLevel()
        case .standHour, .sleepAnalysis, .mindfulSession, .workouts: return nil
        }
    }

    /// HealthKit stores percentages as fractions (0.224); EVOLV shows 22.4 %.
    static func scale(for t: SyncTypeID) -> Double {
        switch t {
        case .oxygenSaturation, .bodyFatPercentage, .walkingSteadiness: return 100
        default: return 1
        }
    }

    /// Everything EVOLV may read for these types (read only, nothing is shared back).
    public static func readTypes(for types: [SyncTypeID]) -> Set<HKObjectType> {
        var out = Set<HKObjectType>(types.compactMap { sampleType(for: $0) })
        if types.contains(where: { $0.outputs.contains { $0.statistic == .activitySummary } }) {
            out.insert(HKObjectType.activitySummaryType())
        }
        return out
    }

    // MARK: Authorization

    public func requestAuthorization(for types: [SyncTypeID]) async throws {
        guard isAvailable else { throw HealthSourceError.unavailable }
        try await healthStore.requestAuthorization(toShare: [], read: Self.readTypes(for: types))
    }

    // MARK: Changes

    public func changes(for type: SyncTypeID, anchor: Data?, start: Date?, end: Date?, limit: Int, calendar: DayCalendar) async throws -> ChangePage {
        guard isAvailable else { throw HealthSourceError.unavailable }
        guard let sampleType = Self.sampleType(for: type) else { throw HealthSourceError.unsupportedType }
        var hkAnchor: HKQueryAnchor?
        if let anchor {
            guard let a = try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: anchor) else { throw HealthSourceError.invalidAnchor }
            hkAnchor = a
        }
        let predicate: NSPredicate? = (start != nil || end != nil) ? HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate) : nil
        let hadAnchor = hkAnchor != nil
        let (samples, deleted, newAnchor): ([HKSample], [HKDeletedObject], HKQueryAnchor?) = try await withCheckedThrowingContinuation { cont in
            let query = HKAnchoredObjectQuery(type: sampleType, predicate: predicate, anchor: hkAnchor, limit: limit) { _, samples, deleted, newAnchor, error in
                if let error {
                    cont.resume(throwing: Self.map(error, hadAnchor: hadAnchor))
                } else {
                    cont.resume(returning: (samples ?? [], deleted ?? [], newAnchor))
                }
            }
            healthStore.execute(query)
        }
        let anchorData = try newAnchor.map { try NSKeyedArchiver.archivedData(withRootObject: $0, requiringSecureCoding: true) }
        var page = ChangePage(deletedIDs: deleted.map { $0.uuid.uuidString }, anchor: anchorData, hasMore: samples.count + deleted.count >= limit)
        switch type.kind {
        case .samples:
            page.samples = samples.compactMap { Self.sampleRecord($0, type: type, calendar: calendar) }
        case .workouts:
            page.workouts = samples.compactMap { ($0 as? HKWorkout).map { Self.workoutRecord($0, calendar: calendar) } }
        case .dailyStatistics:
            page.touchedDays = Set(samples.flatMap { calendar.days(touching: $0.startDate, $0.endDate) })
        }
        return page
    }

    static func map(_ error: Error, hadAnchor: Bool) -> HealthSourceError {
        if let hk = error as? HKError {
            switch hk.code {
            case .errorDatabaseInaccessible: return .databaseLocked
            case .errorHealthDataUnavailable, .errorHealthDataRestricted: return .unavailable
            case .errorInvalidArgument where hadAnchor: return .invalidAnchor
            default: break
            }
        }
        return .failed(error.localizedDescription)
    }

    // MARK: Normalization

    static func round4(_ v: Double) -> Double { (v * 10_000).rounded() / 10_000 }

    static func sleepStage(_ value: Int) -> String? {
        guard let v = HKCategoryValueSleepAnalysis(rawValue: value) else { return nil }
        switch v {
        case .inBed: return "in_bed"
        case .asleepUnspecified: return "asleep_unspecified"
        case .awake: return "awake"
        case .asleepCore: return "asleep_core"
        case .asleepDeep: return "asleep_deep"
        case .asleepREM: return "asleep_rem"
        @unknown default: return nil
        }
    }

    static func sampleRecord(_ s: HKSample, type: SyncTypeID, calendar: DayCalendar) -> SampleRecord? {
        var value: Double?
        var category: String?
        if let q = s as? HKQuantitySample, let unit = unit(for: type) {
            guard q.quantity.is(compatibleWith: unit) else { return nil }
            value = round4(q.quantity.doubleValue(for: unit) * scale(for: type))
        } else if let c = s as? HKCategorySample {
            switch type {
            case .sleepAnalysis:
                guard let stage = sleepStage(c.value) else { return nil }
                category = stage
            case .mindfulSession:
                category = "mindful"
            default:
                return nil
            }
            value = round4(s.endDate.timeIntervalSince(s.startDate) / 60)
        } else {
            return nil
        }
        return SampleRecord(
            externalID: s.uuid.uuidString,
            sampleType: type.sampleType,
            date: calendar.day(for: s.startDate),
            startAt: s.startDate,
            endAt: s.endDate,
            value: value,
            unit: type.sampleUnit,
            categoryValue: category,
            sourceName: s.sourceRevision.source.name,
            sourceBundleID: s.sourceRevision.source.bundleIdentifier,
            device: deviceInfo(s),
            metadata: safeMetadata(s.metadata)
        )
    }

    /// Device and app version that recorded the sample (provenance only).
    static func deviceInfo(_ s: HKSample) -> [String: String]? {
        var d: [String: String] = [:]
        if let dev = s.device {
            d["name"] = dev.name
            d["model"] = dev.model
            d["manufacturer"] = dev.manufacturer
            d["hardware_version"] = dev.hardwareVersion
            d["software_version"] = dev.softwareVersion
        }
        d["product_type"] = s.sourceRevision.productType
        d["app_version"] = s.sourceRevision.version
        d = d.filter { !$0.value.isEmpty }
        return d.isEmpty ? nil : d
    }

    /// Only a small allow-list of metadata is kept; everything else stays on the iPhone.
    static func safeMetadata(_ m: [String: Any]?) -> [String: JSONValue]? {
        guard let m else { return nil }
        var out: [String: JSONValue] = [:]
        if let v = m[HKMetadataKeyWasUserEntered] as? Bool { out["was_user_entered"] = .bool(v) }
        if let v = m[HKMetadataKeyTimeZone] as? String { out["time_zone"] = .string(v) }
        if let v = m[HKMetadataKeyIndoorWorkout] as? Bool { out["indoor"] = .bool(v) }
        if let v = m[HKMetadataKeyElevationAscended] as? HKQuantity, v.is(compatibleWith: .meter()) { out["elevation_ascended_m"] = .number(round4(v.doubleValue(for: .meter()))) }
        return out.isEmpty ? nil : out
    }

    static func workoutRecord(_ w: HKWorkout, calendar: DayCalendar) -> WorkoutRecord {
        func sum(_ id: HKQuantityTypeIdentifier, _ unit: HKUnit) -> Double? {
            w.statistics(for: HKQuantityType(id))?.sumQuantity().map { round4($0.doubleValue(for: unit)) }
        }
        let hr = w.statistics(for: HKQuantityType(.heartRate))
        let distance = [HKQuantityTypeIdentifier.distanceWalkingRunning, .distanceCycling, .distanceSwimming, .distanceWheelchair, .distanceDownhillSnowSports]
            .lazy.compactMap { sum($0, .meterUnit(with: .kilo)) }.first
        let indoor = w.metadata?[HKMetadataKeyIndoorWorkout] as? Bool
        let d = describe(w.workoutActivityType, indoor: indoor)
        return WorkoutRecord(
            externalID: w.uuid.uuidString,
            activityType: d.key,
            workoutType: d.evolvType,
            name: d.title,
            date: calendar.day(for: w.startDate),
            startAt: w.startDate,
            endAt: w.endDate,
            durationSec: round4(w.duration),
            activeEnergyKcal: sum(.activeEnergyBurned, .kilocalorie()),
            basalEnergyKcal: sum(.basalEnergyBurned, .kilocalorie()),
            distanceKm: distance,
            avgHeartRate: hr?.averageQuantity().map { round4($0.doubleValue(for: bpm)) },
            maxHeartRate: hr?.maximumQuantity().map { round4($0.doubleValue(for: bpm)) },
            indoor: indoor,
            sourceName: w.sourceRevision.source.name,
            sourceBundleID: w.sourceRevision.source.bundleIdentifier,
            device: deviceInfo(w),
            metadata: safeMetadata(w.metadata)
        )
    }

    /// HealthKit activity type → stored key, EVOLV workout type and a display name.
    static func describe(_ t: HKWorkoutActivityType, indoor: Bool?) -> (key: String, evolvType: String, title: String) {
        let place = indoor == true ? "Indoor" : indoor == false ? "Outdoor" : nil
        func named(_ base: String) -> String { place.map { "\($0) \(base)" } ?? base.capitalized }
        switch t {
        case .walking: return ("walking", "walking", named("Walk"))
        case .hiking: return ("hiking", "walking", "Hike")
        case .running: return ("running", "running", named("Run"))
        case .cycling: return ("cycling", "cycling", named("Cycle"))
        case .handCycling: return ("hand_cycling", "cycling", "Hand Cycling")
        case .swimming: return ("swimming", "swimming", indoor == false ? "Open Water Swim" : "Pool Swim")
        case .traditionalStrengthTraining: return ("traditional_strength_training", "strength", "Traditional Strength Training")
        case .functionalStrengthTraining: return ("functional_strength_training", "strength", "Functional Strength Training")
        case .coreTraining: return ("core_training", "strength", "Core Training")
        case .highIntensityIntervalTraining: return ("high_intensity_interval_training", "cardio", "HIIT")
        case .elliptical: return ("elliptical", "cardio", "Elliptical")
        case .rowing: return ("rowing", "cardio", "Rowing")
        case .stairClimbing: return ("stair_climbing", "cardio", "Stair Climbing")
        case .stairs: return ("stairs", "cardio", "Stairs")
        case .stepTraining: return ("step_training", "cardio", "Step Training")
        case .crossTraining: return ("cross_training", "cardio", "Cross Training")
        case .mixedCardio: return ("mixed_cardio", "cardio", "Mixed Cardio")
        case .jumpRope: return ("jump_rope", "cardio", "Jump Rope")
        case .cardioDance, .socialDance, .dance: return ("dance", "cardio", "Dance")
        case .kickboxing: return ("kickboxing", "cardio", "Kickboxing")
        case .boxing: return ("boxing", "cardio", "Boxing")
        case .martialArts: return ("martial_arts", "sports", "Martial Arts")
        case .soccer: return ("soccer", "sports", "Football")
        case .basketball: return ("basketball", "sports", "Basketball")
        case .tennis: return ("tennis", "sports", "Tennis")
        case .tableTennis: return ("table_tennis", "sports", "Table Tennis")
        case .badminton: return ("badminton", "sports", "Badminton")
        case .cricket: return ("cricket", "sports", "Cricket")
        case .volleyball: return ("volleyball", "sports", "Volleyball")
        case .squash: return ("squash", "sports", "Squash")
        case .golf: return ("golf", "sports", "Golf")
        case .pickleball: return ("pickleball", "sports", "Pickleball")
        case .climbing: return ("climbing", "sports", "Climbing")
        case .yoga: return ("yoga", "other", "Yoga")
        case .pilates: return ("pilates", "other", "Pilates")
        case .flexibility: return ("flexibility", "other", "Flexibility")
        case .mindAndBody: return ("mind_and_body", "other", "Mind and Body")
        case .cooldown: return ("cooldown", "other", "Cooldown")
        case .preparationAndRecovery: return ("preparation_and_recovery", "other", "Preparation and Recovery")
        default: return ("other_\(t.rawValue)", "other", "Workout")
        }
    }

    // MARK: Daily statistics

    public func dailyMetrics(for type: SyncTypeID, days: [LocalDay], calendar: DayCalendar) async throws -> [DailyMetricRecord] {
        guard isAvailable else { throw HealthSourceError.unavailable }
        var out: [DailyMetricRecord] = []
        let quantityOutputs = type.outputs.filter { $0.statistic != .activitySummary }
        let summaryOutputs = type.outputs.filter { $0.statistic == .activitySummary }
        for run in calendar.contiguousRuns(days) {
            if !quantityOutputs.isEmpty {
                out += try await statistics(type: type, outputs: quantityOutputs, run: run, calendar: calendar)
            }
            if !summaryOutputs.isEmpty {
                out += try await summaries(outputs: summaryOutputs, run: run, calendar: calendar)
            }
        }
        return out
    }

    private func statistics(type: SyncTypeID, outputs: [MetricOutput], run: ClosedRange<LocalDay>, calendar: DayCalendar) async throws -> [DailyMetricRecord] {
        guard let qt = Self.sampleType(for: type) as? HKQuantityType, let unit = Self.unit(for: type) else { throw HealthSourceError.unsupportedType }
        var options: HKStatisticsOptions = [.separateBySource]
        for o in outputs {
            switch o.statistic {
            case .sum: options.insert(.cumulativeSum)
            case .average: options.insert(.discreteAverage)
            case .minimum: options.insert(.discreteMin)
            case .maximum: options.insert(.discreteMax)
            case .activitySummary: break
            }
        }
        let start = calendar.start(of: run.lowerBound)
        let end = calendar.end(of: run.upperBound)
        let scale = Self.scale(for: type)
        return try await withCheckedThrowingContinuation { cont in
            // One bucket per local day, anchored at local midnight in EVOLV's timezone.
            // For cumulative types HealthKit merges overlapping sources by the
            // user's data-source priority, so iPhone + Watch steps are not doubled.
            let query = HKStatisticsCollectionQuery(
                quantityType: qt,
                quantitySamplePredicate: HKQuery.predicateForSamples(withStart: start, end: end, options: []),
                options: options,
                anchorDate: start,
                intervalComponents: DateComponents(day: 1)
            )
            query.initialResultsHandler = { _, collection, error in
                if let error {
                    cont.resume(throwing: Self.map(error, hadAnchor: false))
                    return
                }
                var records: [DailyMetricRecord] = []
                collection?.enumerateStatistics(from: start, to: end) { stats, _ in
                    let day = calendar.day(for: stats.startDate)
                    guard run.contains(day) else { return }
                    let sources = Array(Set((stats.sources ?? []).map(\.name))).sorted()
                    for o in outputs {
                        let q: HKQuantity?
                        switch o.statistic {
                        case .sum: q = stats.sumQuantity()
                        case .average: q = stats.averageQuantity()
                        case .minimum: q = stats.minimumQuantity()
                        case .maximum: q = stats.maximumQuantity()
                        case .activitySummary: q = nil
                        }
                        if let q, q.is(compatibleWith: unit) {
                            records.append(DailyMetricRecord(date: day, metric: o.metric, value: Self.round4(q.doubleValue(for: unit) * scale), unit: o.unit, sources: sources))
                        }
                    }
                }
                cont.resume(returning: records)
            }
            healthStore.execute(query)
        }
    }

    private func summaries(outputs: [MetricOutput], run: ClosedRange<LocalDay>, calendar: DayCalendar) async throws -> [DailyMetricRecord] {
        func components(_ d: LocalDay) -> DateComponents {
            var c = DateComponents(era: 1, year: d.year, month: d.month, day: d.day)
            c.calendar = calendar.calendar
            return c
        }
        let predicate = HKQuery.predicate(forActivitySummariesBetweenStart: components(run.lowerBound), end: components(run.upperBound))
        let list: [HKActivitySummary] = try await withCheckedThrowingContinuation { cont in
            let q = HKActivitySummaryQuery(predicate: predicate) { _, summaries, error in
                if let error { cont.resume(throwing: Self.map(error, hadAnchor: false)) } else { cont.resume(returning: summaries ?? []) }
            }
            healthStore.execute(q)
        }
        var out: [DailyMetricRecord] = []
        for s in list {
            let c = s.dateComponents(for: calendar.calendar)
            guard let y = c.year, let m = c.month, let d = c.day else { continue }
            let day = LocalDay(year: y, month: m, day: d)
            guard run.contains(day) else { continue }
            for o in outputs {
                let v: Double?
                switch o.metric {
                case "move_goal_kcal": v = s.activeEnergyBurnedGoal.doubleValue(for: .kilocalorie())
                case "exercise_goal_min": v = s.exerciseTimeGoal?.doubleValue(for: .minute())
                case "stand_hours": v = s.appleStandHours.doubleValue(for: .count())
                case "stand_goal_hours": v = s.standHoursGoal?.doubleValue(for: .count())
                default: v = nil
                }
                // A goal of 0 means "no goal set" (e.g. Move time instead of Move calories).
                if let v, v > 0 || o.metric == "stand_hours" {
                    out.append(DailyMetricRecord(date: day, metric: o.metric, value: Self.round4(v), unit: o.unit, sources: ["Apple Watch"]))
                }
            }
        }
        return out
    }
}
#endif
