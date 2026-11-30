import Foundation

/// A calendar day ("yyyy-MM-dd") in the user's EVOLV timezone.
///
/// EVOLV stores days as local calendar days in the profile's timezone
/// (Asia/Kolkata by default), and instants in UTC. A weigh-in at 01:30 IST on
/// 30 Nov belongs to 30 Nov even though it is 29 Nov in UTC.
public struct LocalDay: Hashable, Comparable, Codable, Sendable, CustomStringConvertible {
    public let year: Int
    public let month: Int
    public let day: Int

    public init(year: Int, month: Int, day: Int) {
        self.year = year
        self.month = month
        self.day = day
    }

    /// Parses "yyyy-MM-dd".
    public init?(_ string: String) {
        let parts = string.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3, (1...12).contains(parts[1]), (1...31).contains(parts[2]) else { return nil }
        self.init(year: parts[0], month: parts[1], day: parts[2])
    }

    public var description: String {
        String(format: "%04d-%02d-%02d", year, month, day)
    }

    public static func < (a: LocalDay, b: LocalDay) -> Bool {
        (a.year, a.month, a.day) < (b.year, b.month, b.day)
    }

    public init(from decoder: Decoder) throws {
        let s = try decoder.singleValueContainer().decode(String.self)
        guard let d = LocalDay(s) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Invalid day \(s)"))
        }
        self = d
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        try c.encode(description)
    }
}

/// Day arithmetic in one IANA timezone, independent of the device's own zone.
public struct DayCalendar: Sendable {
    public let timeZone: TimeZone
    public let calendar: Calendar

    public init(timeZone: TimeZone) {
        self.timeZone = timeZone
        var c = Calendar(identifier: .gregorian)
        c.timeZone = timeZone
        c.locale = Locale(identifier: "en_US_POSIX")
        self.calendar = c
    }

    public init(identifier: String?) {
        self.init(timeZone: identifier.flatMap(TimeZone.init(identifier:)) ?? TimeZone(identifier: "Asia/Kolkata")!)
    }

    public func day(for date: Date) -> LocalDay {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return LocalDay(year: c.year!, month: c.month!, day: c.day!)
    }

    /// The instant the day starts (local midnight).
    public func start(of day: LocalDay) -> Date {
        calendar.date(from: DateComponents(year: day.year, month: day.month, day: day.day))!
    }

    /// The instant the next day starts.
    public func end(of day: LocalDay) -> Date {
        calendar.date(byAdding: .day, value: 1, to: start(of: day))!
    }

    public func adding(_ days: Int, to day: LocalDay) -> LocalDay {
        self.day(for: calendar.date(byAdding: .day, value: days, to: start(of: day))!)
    }

    /// Every day from `from` to `to`, inclusive.
    public func days(from: LocalDay, through to: LocalDay) -> [LocalDay] {
        guard from <= to else { return [] }
        var out: [LocalDay] = []
        var d = from
        while d <= to {
            out.append(d)
            d = adding(1, to: d)
        }
        return out
    }

    /// Every local day an interval touches (a sample from 23:00 to 01:00 touches two days).
    public func days(touching start: Date, _ end: Date) -> [LocalDay] {
        let a = day(for: start)
        let b = day(for: max(start, end.addingTimeInterval(end > start ? -0.001 : 0)))
        return days(from: a, through: b)
    }

    /// "HH:mm" local time.
    public func time(of date: Date) -> String {
        let c = calendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", c.hour!, c.minute!)
    }

    /// Splits sorted days into contiguous runs, so each run can be one statistics query.
    public func contiguousRuns(_ days: [LocalDay]) -> [ClosedRange<LocalDay>] {
        let sorted = Array(Set(days)).sorted()
        guard var lo = sorted.first else { return [] }
        var hi = lo
        var runs: [ClosedRange<LocalDay>] = []
        for d in sorted.dropFirst() {
            if d == adding(1, to: hi) {
                hi = d
            } else {
                runs.append(lo...hi)
                lo = d
                hi = d
            }
        }
        runs.append(lo...hi)
        return runs
    }
}
