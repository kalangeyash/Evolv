import SwiftUI
import Charts
import EVOLVSyncKit

/// The Overview: the selected day at a glance, with quick ways to log.
struct TodayView: View {
    var openTab: (MainTab) -> Void
    @Environment(DataStore.self) private var store
    @Environment(AppModel.self) private var model
    @State private var sheet: TodaySheet?

    enum TodaySheet: Identifiable {
        case food(FoodEditorTarget), weight, workout, activity(String)
        var id: String {
            switch self {
            case .food(let t): return "food-\(t.id)"
            case .weight: return "weight"
            case .workout: return "workout"
            case .activity(let d): return "activity-\(d)"
            }
        }
    }

    var body: some View {
        @Bindable var store = store
        CoreScreen(call: "screen.day", args: ["date": store.selectedDate], key: store.selectedDate) { (day: DayScreen) in
            Screen {
                DateSwitcher(date: $store.selectedDate)
                CaloriesCard(day: day)
                QuickActions(sheet: $sheet, openImport: { openTab(.importReport) }, date: day.date)
                if !day.intake.isEmpty, let g = day.goals { IntakeCard(points: day.intake, target: g.calories, untimed: day.untimedEntries) }
                MealsCard(day: day, open: { sheet = .food(.edit($0)) }, openJournal: { openTab(.journal) })
                ActivityCard(activity: day.activity, goals: day.activityGoals, edit: { sheet = .activity(day.date) })
                WeightCard(weight: day.weight, logWeight: { sheet = .weight })
                if !day.sessions.isEmpty { TrainingTodayCard(sessions: day.sessions) }
                if !day.observations.isEmpty { ObservationsCard(observations: day.observations) }
                if !model.healthConnected { AppleHealthPrompt() }
            }
            .refreshable { store.refresh() }
        }
        .navigationTitle("Today")
        .background(Theme.bg.ignoresSafeArea())
        .sheet(item: $sheet) { s in
            switch s {
            case .food(let t): FoodEditorView(target: t)
            case .weight: WeightEditorView(target: .new(date: store.selectedDate))
            case .workout: WorkoutEditorView(session: nil, date: store.selectedDate)
            case .activity(let d): ActivityEditorView(date: d)
            }
        }
    }
}

struct CaloriesCard: View {
    let day: DayScreen

    var body: some View {
        Card {
            let cal = day.nutrition.progress?.first { $0.key == .calories }
            HStack(alignment: .center, spacing: 18) {
                ValueRing(
                    ratio: cal?.ratio,
                    color: Theme.accent,
                    value: Fmt.n(cal?.remaining.map { abs($0) } ?? day.goals?.calories),
                    caption: (cal?.remaining ?? 0) < 0 ? "kcal over" : day.nutrition.logged ? "kcal left" : "kcal target"
                )
                VStack(alignment: .leading, spacing: 10) {
                    StatTile(label: "Eaten", value: Fmt.n(day.nutrition.totals.calories, unit: "kcal"))
                    StatTile(label: "Target", value: Fmt.n(day.goals?.calories, unit: "kcal"), caption: day.nutrition.source == "reported" ? "Using the report's totals" : day.nutrition.entryCount > 0 ? "\(day.nutrition.entryCount) entr\(day.nutrition.entryCount == 1 ? "y" : "ies")" : nil)
                }
            }
            Divider().overlay(Theme.line)
            ForEach((day.nutrition.progress ?? []).filter { $0.key != .calories }) { NutrientRow(progress: $0) }
            if let share = day.nutrition.macroShare {
                Text("Energy from macros (estimate): protein \(Int(share.protein.rounded()))%, carbs \(Int(share.carbs.rounded()))%, fat \(Int(share.fat.rounded()))%.")
                    .font(.caption).foregroundStyle(Theme.faint)
            }
        }
    }
}

struct QuickActions: View {
    @Binding var sheet: TodayView.TodaySheet?
    var openImport: () -> Void
    let date: String

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 4), spacing: 10) {
            action("Food", "fork.knife") { sheet = .food(.new(date: date)) }
            action("Import", "doc.on.clipboard", openImport)
            action("Weigh-in", "scalemass") { sheet = .weight }
            action("Workout", "dumbbell") { sheet = .workout }
        }
    }

    private func action(_ title: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            VStack(spacing: 6) {
                Image(systemName: symbol).font(.title3).foregroundStyle(Theme.accent)
                Text(title).font(.caption.weight(.semibold)).foregroundStyle(Theme.text)
            }
            .frame(maxWidth: .infinity, minHeight: 70)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.line, lineWidth: 1))
        }
        .accessibilityLabel("Log \(title.lowercased())")
    }
}

struct IntakeCard: View {
    let points: [IntakePoint]
    let target: Double
    let untimed: Int

    var body: some View {
        Card {
            CardHeader(title: "Intake through the day", subtitle: "Running calories against today's target")
            Chart {
                ForEach(Array(points.enumerated()), id: \.offset) { _, p in
                    LineMark(x: .value("Time", p.minutes / 60), y: .value("kcal", p.calories))
                        .interpolationMethod(.stepEnd)
                        .foregroundStyle(Theme.accent)
                    PointMark(x: .value("Time", p.minutes / 60), y: .value("kcal", p.calories)).foregroundStyle(Theme.accent).symbolSize(24)
                }
                RuleMark(y: .value("Target", target)).foregroundStyle(Theme.faint).lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
                    .annotation(position: .top, alignment: .leading) { Text("Target \(Fmt.n(target))").font(.caption2).foregroundStyle(Theme.faint) }
            }
            .chartXScale(domain: 0...24)
            .chartXAxis { AxisMarks(values: [0, 6, 12, 18, 24]) { v in AxisValueLabel { Text("\(v.as(Int.self) ?? 0):00").font(.caption2) } } }
            .frame(height: 150)
            if untimed > 0 { Text("\(untimed) entr\(untimed == 1 ? "y has" : "ies have") no time and \(untimed == 1 ? "is" : "are") not on the chart.").font(.caption).foregroundStyle(Theme.faint) }
            if points.last?.partial == true { Text("Some entries lack calories, so the line is a lower bound.").font(.caption).foregroundStyle(Theme.faint) }
        }
    }
}

struct MealsCard: View {
    let day: DayScreen
    var open: (FoodEntry) -> Void
    var openJournal: () -> Void

    var body: some View {
        Card {
            CardHeader(title: "Meals", subtitle: day.food.isEmpty ? nil : "\(day.food.count) entr\(day.food.count == 1 ? "y" : "ies")", trailing: AnyView(Button("Journal", action: openJournal).font(.caption.weight(.semibold))))
            if day.food.isEmpty {
                EmptyState(symbol: "fork.knife", title: "Nothing logged yet", text: "Add food, or paste Gemini's reply on the Import tab.")
            }
            ForEach(day.meals) { g in
                VStack(alignment: .leading, spacing: 8) {
                    Label(g.category.title, systemImage: g.category.symbol).font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                    ForEach(g.entries) { e in
                        Button { open(e) } label: {
                            HStack {
                                Text(e.mealName).font(.subheadline).foregroundStyle(Theme.text).lineLimit(1)
                                Spacer()
                                Text(Fmt.n(e.calories, unit: "kcal")).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted)
                            }
                        }
                    }
                }
            }
        }
    }
}

struct ActivityCard: View {
    let activity: ActivityRecord?
    let goals: ActivityGoals?
    var edit: () -> Void

    var body: some View {
        Card {
            CardHeader(title: "Activity", subtitle: activity?.healthFields?.isEmpty == false ? "Includes Apple Health" : nil, trailing: AnyView(Button(activity == nil ? "Add" : "Edit", action: edit).font(.caption.weight(.semibold))))
            if let a = activity {
                HStack(spacing: 18) {
                    ActivityRings(move: ratio(a.moveCalories, a.moveGoal ?? goals?.move), exercise: ratio(a.exerciseMinutes, a.exerciseGoal ?? goals?.exercise), stand: ratio(a.standHours, a.standGoal ?? goals?.stand))
                    VStack(alignment: .leading, spacing: 6) {
                        ringLine("Move", a.moveCalories, a.moveGoal ?? goals?.move, "kcal", Theme.move)
                        ringLine("Exercise", a.exerciseMinutes, a.exerciseGoal ?? goals?.exercise, "min", Theme.exercise)
                        ringLine("Stand", a.standHours, a.standGoal ?? goals?.stand, "h", Theme.stand)
                    }
                }
                HStack {
                    StatTile(label: "Steps", value: Fmt.n(a.steps), caption: goals?.steps.map { "Goal \(Fmt.n($0))" })
                    StatTile(label: "Distance", value: Fmt.n(a.distanceKm, 1, unit: "km"))
                }
            } else {
                EmptyState(symbol: "figure.walk", title: "No activity recorded", text: "Connect Apple Health in More, or add the day's rings by hand.")
            }
        }
    }

    private func ratio(_ v: Double?, _ g: Double?) -> Double? {
        guard let v, let g, g > 0 else { return nil }
        return v / g
    }

    private func ringLine(_ label: String, _ v: Double?, _ g: Double?, _ unit: String, _ color: Color) -> some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(label).font(.caption).foregroundStyle(Theme.muted).frame(width: 58, alignment: .leading)
            Text("\(Fmt.n(v)) / \(Fmt.n(g)) \(unit)").font(.caption.monospacedDigit()).foregroundStyle(Theme.text)
        }
    }
}

struct WeightCard: View {
    let weight: DayScreen.Weight
    var logWeight: () -> Void

    var body: some View {
        Card {
            CardHeader(title: "Weight", trailing: AnyView(Button("Weigh in", action: logWeight).font(.caption.weight(.semibold))))
            if let latest = weight.latest {
                HStack {
                    StatTile(label: "Latest (\(Day.relative(latest.date)))", value: Fmt.n(latest.weightKg, 1, unit: "kg"))
                    StatTile(label: "7-day average", value: Fmt.n(weight.movingAverage?.average, 1, unit: "kg"))
                    StatTile(label: "Trend", value: weight.trend.map { Fmt.n($0.kgPerWeek, 2, unit: "kg/wk", signed: true) } ?? "—", caption: weight.trend == nil ? "Needs 4+ weigh-ins over 10 days" : nil)
                }
                if weight.recent.count >= 2 {
                    Chart(weight.recent, id: \.date) { p in
                        LineMark(x: .value("Day", Day.date(p.date)), y: .value("kg", p.weightKg)).foregroundStyle(Theme.body)
                        PointMark(x: .value("Day", Day.date(p.date)), y: .value("kg", p.weightKg)).foregroundStyle(Theme.body).symbolSize(16)
                    }
                    .chartYScale(domain: .automatic(includesZero: false))
                    .frame(height: 110)
                }
                if let c = weight.weekChange {
                    Text("Weekly average \(Fmt.n(c.change, 2, unit: "kg", signed: true)) vs the week before.").font(.caption).foregroundStyle(Theme.muted)
                }
            } else {
                EmptyState(symbol: "scalemass", title: "No weigh-ins yet")
            }
        }
    }
}

struct TrainingTodayCard: View {
    let sessions: [WorkoutSession]

    var body: some View {
        Card {
            CardHeader(title: "Training")
            ForEach(sessions) { s in
                NavigationLink { WorkoutDetailView(session: s) } label: { SessionRow(session: s) }
            }
        }
    }
}

struct ObservationsCard: View {
    let observations: [DayObservation]

    var body: some View {
        Card {
            CardHeader(title: "Observations", subtitle: "Computed from your records")
            ForEach(observations) { o in
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: o.tone == "positive" ? "checkmark.circle" : o.tone == "attention" ? "exclamationmark.circle" : "lightbulb")
                        .foregroundStyle(o.tone == "positive" ? Theme.good : o.tone == "attention" ? Theme.warn : Theme.accent)
                    Text(o.text).font(.subheadline).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }
}

struct AppleHealthPrompt: View {
    var body: some View {
        NavigationLink { AppleHealthView() } label: {
            HStack(spacing: 12) {
                Image(systemName: "heart.text.square.fill").font(.title2).foregroundStyle(Theme.move)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Connect Apple Health").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                    Text("Steps, rings, workouts, sleep and weight, automatically.").font(.caption).foregroundStyle(Theme.muted)
                }
                Spacer()
                Image(systemName: "chevron.right").foregroundStyle(Theme.faint)
            }
            .padding(16)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).stroke(Theme.line, lineWidth: 1))
        }
    }
}
