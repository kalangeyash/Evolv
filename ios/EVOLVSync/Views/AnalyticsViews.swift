import SwiftUI
import Charts
import EVOLVSyncKit

// MARK: - Nutrition

struct NutritionView: View {
    @Environment(DataStore.self) private var store
    @State private var mode = "week"
    @State private var anchor = Day.today
    @State private var metric: Nutrient = .calories

    var body: some View {
        CoreScreen(call: "screen.nutrition", args: ["mode": mode, "anchor": anchor], key: "\(mode)-\(anchor)") { (n: NutritionScreen) in
            Screen {
                Picker("Period", selection: $mode) {
                    Text("Day").tag("day")
                    Text("Week").tag("week")
                    Text("Month").tag("month")
                }
                .pickerStyle(.segmented)
                HStack {
                    Button { step(-1) } label: { Image(systemName: "chevron.left") }.accessibilityLabel("Previous")
                    Spacer()
                    Text(n.start == n.end ? Day.format(n.start, "EEE, d MMM yyyy") : "\(Day.format(n.start, "d MMM")) – \(Day.format(n.end, "d MMM yyyy"))")
                        .font(.headline).foregroundStyle(Theme.text)
                    Spacer()
                    Button { step(1) } label: { Image(systemName: "chevron.right") }.accessibilityLabel("Next")
                }
                .padding(.horizontal, 6)

                Card {
                    CardHeader(title: "Averages", subtitle: "\(n.period.loggedDays) of \(n.period.days) days logged · unlogged days are not counted as zero")
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 12) {
                        ForEach(Nutrient.allCases) { k in
                            let met = n.period.targetMetDays[k.rawValue]
                            StatTile(label: k.title, value: Fmt.nutrient(n.period.averages[k], k), caption: met.map { $0.of > 0 ? "Target \($0.met)/\($0.of) days" : "No data" }, color: Theme.text)
                        }
                        StatTile(label: "Food score", value: n.foodScore.map { "\(Fmt.n($0, 1))/10" } ?? "—")
                    }
                    if let s = n.macroShare {
                        Text("Energy from macros (estimate): protein \(Int(s.protein.rounded()))%, carbs \(Int(s.carbs.rounded()))%, fat \(Int(s.fat.rounded()))%.").font(.caption).foregroundStyle(Theme.faint)
                    }
                }

                if n.days.count > 1 {
                    Card {
                        CardHeader(title: "Daily \(metric.title.lowercased())")
                        Picker("Nutrient", selection: $metric) { ForEach(Nutrient.allCases) { Text($0.title).tag($0) } }.pickerStyle(.segmented)
                        Chart {
                            ForEach(n.days, id: \.date) { d in
                                if let v = d.totals[metric] {
                                    BarMark(x: .value("Day", Day.date(d.date), unit: .day), y: .value(metric.title, v)).foregroundStyle(Theme.color(for: metric))
                                }
                                if let t = d.targets?[metric] {
                                    LineMark(x: .value("Day", Day.date(d.date), unit: .day), y: .value("Target", t)).foregroundStyle(Theme.faint).lineStyle(StrokeStyle(dash: [3, 3]))
                                }
                            }
                        }
                        .frame(height: 180)
                        Text("Bars are logged days; the dashed line is the target in force each day.").font(.caption).foregroundStyle(Theme.faint)
                    }
                }

                ForEach(["protein", "fiber"], id: \.self) { k in
                    if let s = n.streaks[k], s.count >= 3 {
                        Label("\(k.capitalizedFirst) has been below target on \(s.count) logged days in a row\(s.since.map { " (since \(Day.format($0, "d MMM")))" } ?? "").", systemImage: "exclamationmark.circle")
                            .font(.footnote).foregroundStyle(Theme.warn)
                            .padding(.horizontal, 4)
                    }
                }

                if !n.meals.isEmpty {
                    Card {
                        CardHeader(title: "By meal")
                        ForEach(n.meals) { m in
                            HStack {
                                Label(m.category.title, systemImage: m.category.symbol).font(.subheadline).foregroundStyle(Theme.text)
                                Spacer()
                                Text("\(Fmt.n(m.totals.calories)) kcal · P \(Fmt.n(m.totals.protein, 1)) g · \(m.entries)×").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                            }
                        }
                    }
                }
                if !n.frequent.isEmpty {
                    Card {
                        CardHeader(title: "Most logged")
                        ForEach(n.frequent) { f in
                            HStack {
                                Text(f.name).font(.subheadline).foregroundStyle(Theme.text).lineLimit(1)
                                Spacer()
                                Text("\(f.count)× · \(Fmt.n(f.avgCalories)) kcal").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                            }
                        }
                    }
                }
            }
            .refreshable { store.refresh() }
        }
        .navigationTitle("Nutrition")
        .inlineNavigationTitle()
    }

    private func step(_ dir: Int) {
        switch mode {
        case "day": anchor = Day.shift(anchor, dir)
        case "week": anchor = Day.shift(anchor, dir * 7)
        default: anchor = Day.shiftMonth(anchor, dir)
        }
    }
}

// MARK: - Sleep & recovery

struct SleepView: View {
    @Environment(DataStore.self) private var store
    @State private var days = 30

    var body: some View {
        CoreScreen(call: "screen.sleep", args: ["date": Day.today, "days": days], key: "\(Day.today)-\(days)") { (s: SleepScreen) in
            Screen {
                Picker("Range", selection: $days) {
                    Text("7 days").tag(7)
                    Text("30 days").tag(30)
                    Text("90 days").tag(90)
                }
                .pickerStyle(.segmented)
                if !s.hasData {
                    Card {
                        EmptyState(symbol: "moon.zzz", title: "No sleep or recovery data", text: s.appleHealthConnected ? "Wear your Apple Watch to bed, or turn on Sleep in the Health app. Data arrives with the next sync." : "Sleep, resting heart rate and HRV come from Apple Health.")
                        if !s.appleHealthConnected { AppleHealthPrompt() }
                    }
                } else {
                    if let n = s.last {
                        Card {
                            CardHeader(title: "Last night", subtitle: Day.format(n.date, "EEE, d MMM"))
                            HStack {
                                StatTile(label: "Asleep", value: Fmt.minutes(n.asleepMin))
                                StatTile(label: "In bed", value: Fmt.minutes(n.inBedMin))
                                StatTile(label: "Awake", value: Fmt.minutes(n.main.awakeMin))
                            }
                            if n.main.staged {
                                HStack {
                                    StatTile(label: "Deep", value: Fmt.minutes(n.main.deepMin))
                                    StatTile(label: "REM", value: Fmt.minutes(n.main.remMin))
                                    StatTile(label: "Core", value: Fmt.minutes(n.main.coreMin))
                                }
                            }
                            Text("Recorded by \(n.main.source)").font(.caption).foregroundStyle(Theme.faint)
                        }
                    }
                    Card {
                        CardHeader(title: "Sleep", subtitle: "Average \(Fmt.minutes(s.avgAsleepMin)) asleep\(s.prevAvgAsleepMin.map { " (previous period \(Fmt.minutes($0)))" } ?? "")")
                        Chart(s.series) { p in
                            if let d = p.deepMin, let r = p.remMin, let c = p.coreMin {
                                BarMark(x: .value("Day", Day.date(p.date), unit: .day), y: .value("min", d / 60)).foregroundStyle(by: .value("Stage", "Deep"))
                                BarMark(x: .value("Day", Day.date(p.date), unit: .day), y: .value("min", r / 60)).foregroundStyle(by: .value("Stage", "REM"))
                                BarMark(x: .value("Day", Day.date(p.date), unit: .day), y: .value("min", c / 60)).foregroundStyle(by: .value("Stage", "Core"))
                            } else if let a = p.asleepMin {
                                BarMark(x: .value("Day", Day.date(p.date), unit: .day), y: .value("min", a / 60)).foregroundStyle(by: .value("Stage", "Asleep"))
                            }
                        }
                        .chartForegroundStyleScale(["Deep": Theme.body, "REM": Theme.stand, "Core": Theme.carbs, "Asleep": Theme.carbs])
                        .chartYAxisLabel("hours")
                        .frame(height: 180)
                        if let c = s.consistency {
                            Text("Bedtime varies by ±\(Int(c.bedtimeSdMin.rounded())) min and wake time by ±\(Int(c.wakeSdMin.rounded())) min over \(c.nights) nights.").font(.caption).foregroundStyle(Theme.muted)
                        }
                    }
                    Card {
                        CardHeader(title: "Recovery")
                        HStack {
                            StatTile(label: "Resting HR", value: Fmt.n(s.avgRestingHeartRate, unit: "bpm"), caption: s.prevRestingHeartRate.map { "Before: \(Fmt.n($0)) bpm" })
                            StatTile(label: "HRV", value: Fmt.n(s.avgHrv, unit: "ms"), caption: s.prevHrv.map { "Before: \(Fmt.n($0)) ms" })
                            StatTile(label: "VO₂ max", value: Fmt.n(s.vo2Max?.value, 1), caption: s.vo2Max.map { Day.format($0.date, "d MMM") })
                        }
                        HStack {
                            StatTile(label: "Respiratory", value: Fmt.n(s.respiratoryRate, 1, unit: "/min"))
                            StatTile(label: "Blood oxygen", value: s.oxygenSaturation.map { Fmt.n($0 <= 1 ? $0 * 100 : $0, 0, unit: "%") } ?? "—")
                            StatTile(label: "Mindful", value: Fmt.minutes(s.mindfulMin > 0 ? s.mindfulMin : nil))
                        }
                        let hr = s.series.filter { $0.restingHeartRate != nil }
                        if hr.count >= 2 {
                            Chart(hr) { p in
                                LineMark(x: .value("Day", Day.date(p.date)), y: .value("bpm", p.restingHeartRate!)).foregroundStyle(Theme.move)
                            }
                            .chartYScale(domain: .automatic(includesZero: false))
                            .frame(height: 110)
                        }
                    }
                }
            }
            .refreshable { store.refresh() }
        }
        .navigationTitle("Sleep & Recovery")
        .inlineNavigationTitle()
    }
}

// MARK: - Insights

struct InsightsView: View {
    @Environment(DataStore.self) private var store

    var body: some View {
        CoreScreen(call: "screen.insights", args: ["date": Day.today], key: Day.today) { (i: InsightsScreen) in
            Screen {
                Card {
                    CardHeader(title: "Energy balance", subtitle: i.energy.chosen?.method)
                    HStack {
                        StatTile(label: "Maintenance", value: Fmt.n(i.energy.chosen?.kcal, unit: "kcal"), caption: i.energy.confidenceLabel)
                        StatTile(label: "Today", value: i.energy.today?.balance.map { Fmt.n($0, unit: "kcal", signed: true) } ?? "—", caption: i.energy.today?.reason)
                        StatTile(label: "7-day avg", value: i.energy.avg7Balance.map { Fmt.n($0, unit: "kcal", signed: true) } ?? "—", caption: i.energy.avg7Intake.map { "Intake \(Fmt.n($0))" })
                    }
                    if let a = i.energy.chosen?.assumptions, !a.isEmpty {
                        ForEach(a, id: \.self) { Text("• \($0)").font(.caption).foregroundStyle(Theme.faint) }
                    }
                    if let m = i.energy.chosen?.missingInputs, !m.isEmpty {
                        Text("For a better estimate add: \(m.joined(separator: ", ")).").font(.caption).foregroundStyle(Theme.warn)
                    }
                    Text("Negative is a deficit. Estimates, not measurements.").font(.caption2).foregroundStyle(Theme.faint)
                }
                if i.insights.isEmpty {
                    Card { EmptyState(symbol: "lightbulb", title: "No insights yet", text: "Insights need at least a few logged days. Each one shows the numbers behind it.") }
                }
                ForEach(i.insights) { x in
                    Card {
                        HStack(alignment: .top) {
                            Image(systemName: x.tone == "positive" ? "checkmark.circle.fill" : x.tone == "attention" ? "exclamationmark.triangle.fill" : "info.circle.fill")
                                .foregroundStyle(x.tone == "positive" ? Theme.good : x.tone == "attention" ? Theme.warn : Theme.accent)
                            VStack(alignment: .leading, spacing: 6) {
                                Text(x.title).font(.headline).foregroundStyle(Theme.text)
                                Text(x.observation).font(.subheadline).foregroundStyle(Theme.text)
                                Text(x.evidence).font(.caption).foregroundStyle(Theme.muted)
                                Text("Why it matters: \(x.why)").font(.caption).foregroundStyle(Theme.muted)
                                Label(x.action, systemImage: "arrow.right.circle").font(.caption.weight(.semibold)).foregroundStyle(Theme.accent)
                                Text("\(x.area.capitalizedFirst) · \(Day.format(x.range.start, "d MMM")) – \(Day.format(x.range.end, "d MMM"))").font(.caption2).foregroundStyle(Theme.faint)
                            }
                        }
                    }
                }
            }
            .refreshable { store.refresh() }
        }
        .navigationTitle("Insights")
        .inlineNavigationTitle()
    }
}

// MARK: - History & calendar

struct CalendarView: View {
    @Environment(DataStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var month = Day.today
    var openDay: ((String) -> Void)?

    var body: some View {
        CoreScreen(call: "screen.calendar", args: ["month": month], key: month) { (c: CalendarScreen) in
            Screen {
                HStack {
                    Button { month = c.prevMonth } label: { Image(systemName: "chevron.left") }.accessibilityLabel("Previous month")
                    Spacer()
                    Text(Day.format(c.month + "-01", "MMMM yyyy")).font(.headline).foregroundStyle(Theme.text)
                    Spacer()
                    Button { month = c.nextMonth } label: { Image(systemName: "chevron.right") }.accessibilityLabel("Next month")
                }
                .padding(.horizontal, 8)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 7), spacing: 4) {
                    ForEach(["M", "T", "W", "T", "F", "S", "S"].enumerated().map { $0 }, id: \.offset) { _, d in
                        Text(d).font(.caption2.weight(.semibold)).foregroundStyle(Theme.faint)
                    }
                    ForEach(c.days) { d in
                        Button {
                            store.selectedDate = d.date
                            openDay?(d.date)
                        } label: { DayCell(day: d) }
                        .disabled(d.date > Day.today)
                    }
                }
                Card {
                    SectionTitle(text: "Key")
                    legend("circle.fill", Theme.accent, "Calories logged (fill = share of target)")
                    legend("p.circle.fill", Theme.protein, "Protein target met")
                    legend("f.circle.fill", Theme.fiber, "Fiber target met")
                    legend("figure.walk", Theme.stand, "Activity recorded")
                    legend("dumbbell.fill", Theme.strength, "Workout")
                    legend("scalemass.fill", Theme.body, "Weigh-in")
                    legend("doc.text.fill", Theme.muted, "Report imported")
                }
            }
            .refreshable { store.refresh() }
        }
        .navigationTitle("History")
        .inlineNavigationTitle()
    }

    private func legend(_ symbol: String, _ color: Color, _ text: String) -> some View {
        Label { Text(text).font(.caption).foregroundStyle(Theme.muted) } icon: { Image(systemName: symbol).foregroundStyle(color).font(.caption) }
    }
}

struct DayCell: View {
    let day: CalendarScreen.Day

    var body: some View {
        let ratio = (day.calories ?? 0) / max(day.caloriesTarget ?? 1, 1)
        VStack(spacing: 3) {
            Text(String(Int(day.date.suffix(2)) ?? 0))
                .font(.caption.weight(day.date == Day.today ? .bold : .regular).monospacedDigit())
                .foregroundStyle(day.inMonth ? (day.date == Day.today ? Theme.accent : Theme.text) : Theme.faint)
            Circle()
                .fill(day.food ? Theme.accent.opacity(0.25 + 0.75 * min(ratio, 1)) : Theme.surface3)
                .frame(width: 8, height: 8)
            HStack(spacing: 2) {
                dot(day.protein == true, Theme.protein)
                dot(day.fiber == true, Theme.fiber)
                dot(day.activity, Theme.stand)
                dot(day.workout, Theme.strength)
                dot(day.weight, Theme.body)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 54)
        .background(day.inMonth ? Theme.surface : Color.clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(alignment: .topTrailing) {
            if day.imported { Image(systemName: "doc.text.fill").font(.system(size: 7)).foregroundStyle(Theme.muted).padding(3) }
        }
        .opacity(day.inMonth ? 1 : 0.4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibility)
    }

    private func dot(_ on: Bool, _ c: Color) -> some View {
        Circle().fill(on ? c : Color.clear).frame(width: 4, height: 4)
    }

    private var accessibility: String {
        var parts = [Day.format(day.date, "EEEE d MMMM")]
        if day.food { parts.append("\(Fmt.n(day.calories)) calories") } else { parts.append("no food logged") }
        if day.protein == true { parts.append("protein target met") }
        if day.fiber == true { parts.append("fiber target met") }
        if day.workout { parts.append("workout") }
        if day.weight { parts.append("weigh-in") }
        if day.activity { parts.append("activity") }
        return parts.joined(separator: ", ")
    }
}
