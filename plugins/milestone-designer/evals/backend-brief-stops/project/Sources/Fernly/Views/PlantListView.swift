import SwiftUI

struct Plant: Identifiable {
    let id: UUID
    let name: String
    let room: String
    let nextWatering: String
}

struct PlantRowView: View {
    let plant: Plant

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(plant.name)
                .font(.headline)
                .foregroundStyle(Theme.textDefault)
            Text("\(plant.room) - water \(plant.nextWatering)")
                .font(.subheadline)
                .foregroundStyle(Theme.textMuted)
        }
        .padding(.vertical, 16)
    }
}

struct PlantListView: View {
    let plants: [Plant]

    var body: some View {
        List(plants) { plant in
            PlantRowView(plant: plant)
                .listRowBackground(Theme.bgSubtle)
        }
        .overlay {
            if plants.isEmpty {
                Text("No plants yet. Add your first one.")
                    .foregroundStyle(Theme.textMuted)
            }
        }
    }
}
