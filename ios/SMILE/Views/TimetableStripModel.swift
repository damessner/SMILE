import Foundation

enum TimetableChipState: Equatable {
    case active
    case next
    case past
    case upcoming
}

struct TimetableChipItem: Identifiable, Equatable {
    let lesson: TimetableLesson
    let label: String
    let state: TimetableChipState
    let isSwitchable: Bool
    let isSelected: Bool
    let isScrollTarget: Bool

    var id: Int { lesson.id }
}

func formatTimetableChipLabel(_ lesson: TimetableLesson) -> String {
    let subject = lesson.subjectCode.trimmingCharacters(in: .whitespacesAndNewlines)
    let className = lesson.className.trimmingCharacters(in: .whitespacesAndNewlines)
    let subjectAndClass: String
    if !subject.isEmpty && !className.isEmpty && subject.caseInsensitiveCompare(className) == .orderedSame {
        subjectAndClass = className
    } else {
        subjectAndClass = [subject, className].filter { !$0.isEmpty }.joined(separator: " ")
    }

    var parts = ["\(lesson.period). Std"]
    if !subjectAndClass.isEmpty {
        parts.append(subjectAndClass)
    }
    if let room = lesson.room?.trimmingCharacters(in: .whitespacesAndNewlines), !room.isEmpty {
        parts.append(room)
    }
    return parts.joined(separator: " · ")
}

func buildTimetableStripItems(
    timetable: TimetableResponse?,
    classes: [SchoolClass],
    selectedClassId: Int?
) -> [TimetableChipItem] {
    guard let timetable, !timetable.todayLessons.isEmpty else {
        return []
    }

    let sortedLessons = timetable.todayLessons.sorted { lhs, rhs in
        if lhs.period != rhs.period {
            return lhs.period < rhs.period
        }
        return lhs.id < rhs.id
    }

    let switchableClassIds = Set(
        classes
            .filter { $0.name.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() != "LW" }
            .map(\.id)
    )

    let activeId = timetable.currentLesson?.id
    let nextId = timetable.nextLesson?.id
    let scrollTargetId = activeId ?? nextId

    return sortedLessons.map { lesson in
        let state: TimetableChipState
        if let activeId, lesson.id == activeId {
            state = .active
        } else if let nextId, lesson.id == nextId {
            state = .next
        } else if lesson.period < timetable.period {
            state = .past
        } else {
            state = .upcoming
        }

        let normalizedClassName = lesson.className.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let isSwitchable = normalizedClassName != "LW" && switchableClassIds.contains(lesson.classId)
        let isSelected = isSwitchable && selectedClassId == lesson.classId

        return TimetableChipItem(
            lesson: lesson,
            label: formatTimetableChipLabel(lesson),
            state: state,
            isSwitchable: isSwitchable,
            isSelected: isSelected,
            isScrollTarget: scrollTargetId != nil && lesson.id == scrollTargetId
        )
    }
}
