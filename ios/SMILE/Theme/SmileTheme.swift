import SwiftUI
import UIKit

enum SmileThemeMode: String, CaseIterable, Identifiable {
    case system = "system"
    case light = "light"
    case dark = "dark"

    static let storageKey = "smile_theme_mode"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .system: return "System"
        case .light: return "Hell"
        case .dark: return "Dunkel"
        }
    }

    /// Returns `nil` for `.system` so SwiftUI follows the OS appearance automatically.
    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    static func fromStorageValue(_ value: String?) -> SmileThemeMode {
        guard let value, let mode = SmileThemeMode(rawValue: value) else {
            return .system
        }
        return mode
    }

    /// Quick-toggle switches directly to the opposite explicit appearance of what is currently rendered.
    static func quickToggle(from activeColorScheme: ColorScheme) -> SmileThemeMode {
        activeColorScheme == .dark ? .light : .dark
    }
}

/// Adaptive design tokens mirroring SMILE Web (`client/src/index.css`) and Android `SmileExtendedColors`.
/// All colors resolve dynamically via `UITraitCollection.userInterfaceStyle`, automatically tracking both
/// OS appearance and SwiftUI `.preferredColorScheme(...)`.
enum SmileColors {
    private static func uiColor(hex: UInt32, alpha: CGFloat = 1.0) -> UIColor {
        let r = CGFloat((hex >> 16) & 0xFF) / 255.0
        let g = CGFloat((hex >> 8) & 0xFF) / 255.0
        let b = CGFloat(hex & 0xFF) / 255.0
        return UIColor(red: r, green: g, blue: b, alpha: alpha)
    }

    private static func adaptive(
        light: UInt32,
        dark: UInt32,
        lightAlpha: CGFloat = 1.0,
        darkAlpha: CGFloat = 1.0
    ) -> Color {
        Color(uiColor: UIColor { traits in
            if traits.userInterfaceStyle == .dark {
                return uiColor(hex: dark, alpha: darkAlpha)
            }
            return uiColor(hex: light, alpha: lightAlpha)
        })
    }

    // Surfaces
    static let background = adaptive(light: 0xF4F7FB, dark: 0x070B13)
    static let surfaceCard = adaptive(light: 0xFFFFFF, dark: 0x0D1220)
    static let surfaceRow = adaptive(light: 0xFFFFFF, dark: 0x10141F)
    static let surfaceSubtle = adaptive(light: 0xEEF2F7, dark: 0x141A29)
    static let loginCard = adaptive(light: 0xFFFFFF, dark: 0x121726)
    static let sheetSurface = adaptive(light: 0xFFFFFF, dark: 0x152031)
    static let sheetCard = adaptive(light: 0xF8FAFC, dark: 0x1F2A3C)

    // Borders & Overlays
    static let hairline = adaptive(light: 0xE2E8F0, dark: 0xFFFFFF, lightAlpha: 1.0, darkAlpha: 0.08)
    static let hairlineStrong = adaptive(light: 0xCBD5E1, dark: 0xFFFFFF, lightAlpha: 1.0, darkAlpha: 0.14)
    static let overlaySubtle = adaptive(light: 0x0F172A, dark: 0xFFFFFF, lightAlpha: 0.05, darkAlpha: 0.06)
    static let overlayMedium = adaptive(light: 0x0F172A, dark: 0xFFFFFF, lightAlpha: 0.09, darkAlpha: 0.10)

    // Typography
    static let textPrimary = adaptive(light: 0x0F172A, dark: 0xFFFFFF)
    static let textSecondary = adaptive(light: 0x475569, dark: 0x94A3B8)
    static let textMuted = adaptive(light: 0x5E6E84, dark: 0x8B949E)
    static let textDisabled = adaptive(light: 0x94A3B8, dark: 0x64748B)

    // Semantic Accents (WCAG AA in light mode)
    static let green = adaptive(light: 0x047857, dark: 0x22C55E)
    static let yellow = adaptive(light: 0xB45309, dark: 0xEAB308)
    static let red = adaptive(light: 0xBE123C, dark: 0xEF4444)
    static let orange = adaptive(light: 0xC2410C, dark: 0xF97316)
    static let cyan = adaptive(light: 0x0369A1, dark: 0x38BDF8)
    static let blue = adaptive(light: 0x1D4ED8, dark: 0x3B82F6)
    static let amber = adaptive(light: 0xB45309, dark: 0xF59E0B)
    static let rose = adaptive(light: 0xBE123C, dark: 0xF43F5E)
    static let slate = adaptive(light: 0x475569, dark: 0x64748B)

    // Ranks
    static let rankMeister = adaptive(light: 0xB45309, dark: 0xF59E0B)
    static let rankGeselle = adaptive(light: 0x1D4ED8, dark: 0x3B82F6)
    static let rankLehrling = adaptive(light: 0xBE123C, dark: 0xF43F5E)
    static let rankAusstehend = adaptive(light: 0x475569, dark: 0x738094)

    // Live-Sync Alert Banner
    static let alertNoShowBg = adaptive(light: 0xFEE2E2, dark: 0x94000A)
    static let alertNoShowText = adaptive(light: 0x7F1D1D, dark: 0xFFD9D6)
    static let alertNoShowBorder = adaptive(light: 0xFCA5A5, dark: 0xFFB5AB, lightAlpha: 0.85, darkAlpha: 0.35)

    static let alertResolvedBg = adaptive(light: 0xDCFCE7, dark: 0x055E45)
    static let alertResolvedText = adaptive(light: 0x14532D, dark: 0xD1FAE5)
    static let alertResolvedBorder = adaptive(light: 0x86EFAC, dark: 0x6EE7B7, lightAlpha: 0.85, darkAlpha: 0.35)

    static let alertOverdueBg = adaptive(light: 0xFEF3C7, dark: 0x78350F)
    static let alertOverdueText = adaptive(light: 0x78350F, dark: 0xFEF3C7)
    static let alertOverdueBorder = adaptive(light: 0xFCD34D, dark: 0xFCD34D, lightAlpha: 0.85, darkAlpha: 0.35)
}
