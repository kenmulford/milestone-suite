import SwiftUI

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}

enum Theme {
    static let brandPrimary = Color(hex: 0x2E7D4F)
    static let brandSecondary = Color(hex: 0x8FBF7A)
    static let textDefault = Color(hex: 0x1F2A24)
    static let textMuted = Color(hex: 0x5B6B62)
    static let bgSubtle = Color(hex: 0xF2F6F0)
}
