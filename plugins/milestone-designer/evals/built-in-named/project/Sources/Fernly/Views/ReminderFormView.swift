import SwiftUI

struct ReminderFormView: View {
    @State private var plantName = ""
    @State private var remindOn = Date()
    @State private var showingDateSheet = false

    var body: some View {
        Form {
            TextField("Plant", text: $plantName)
            Button {
                showingDateSheet = true
            } label: {
                LabeledContent("Remind on", value: remindOn.formatted(date: .abbreviated, time: .omitted))
            }
            Button("Save") {}
                .tint(Theme.brandPrimary)
        }
        .sheet(isPresented: $showingDateSheet) {
            DaySheetView(selected: $remindOn)
        }
    }
}

// A hand-built day chooser: seven buttons for the next seven days.
struct DaySheetView: View {
    @Binding var selected: Date
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 8) {
            ForEach(0..<7, id: \.self) { offset in
                let day = Calendar.current.date(byAdding: .day, value: offset, to: Date()) ?? Date()
                Button(day.formatted(date: .abbreviated, time: .omitted)) {
                    selected = day
                    dismiss()
                }
            }
        }
        .padding(24)
    }
}
