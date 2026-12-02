# Design system

Fernly is a plant-watering app for iPhone. The token values live in `.project/tokens.json`.

## Design tokens

Colors, type sizes, spacing and radius come from `tokens.json`. A screen uses a token and never a raw value, so one edit restyles the app.

- Brand: `color.brand.primary` for the one primary action on a screen, `color.brand.secondary` for selected and progress fills.
- Text: `color.text.default` for body, `color.text.muted` for captions, `color.text.inverse` on a brand fill.
- Surfaces: `color.bg.default` for a screen, `color.bg.subtle` for a grouped row.
- State: `color.state.success`, `warning`, `error` and `info` carry status only.
- Spacing: the steps of `space`, in points. A row pads with `space.4`.
- Radius: `radius.md` for cards and buttons, `radius.full` for chips.

## Component inventory

| Component | Location | Use for |
|---|---|---|
| `PlantListView` | `Sources/Fernly/Views/PlantListView.swift` | The list of plants, one `PlantRowView` per plant. |
| `PlantRowView` | `Sources/Fernly/Views/PlantListView.swift` | One plant: name, room and next watering day. |
| `Form` | SwiftUI | Every screen that edits one record. |
| `DatePicker` | SwiftUI | Every date or time field, in the compact style. |
| `Picker` | SwiftUI | A choice among a short fixed list. |

## Layout & responsive rules

One column on iPhone, with a `space.4` margin on both sides. A list row is at least 44 points tall. A screen scrolls as a whole and never nests a scroll view.

## Required states

- **Empty:** a short sentence and one action, for example "No plants yet. Add your first one."
- **Loading:** a `ProgressView` in the content area, with the navigation bar already shown.
- **Error:** the failure in one sentence under the content, with a Retry button.
- **Disabled:** the control at 40 percent opacity, and its reason in the caption below it.

## Accessibility baseline

Every control has an accessibility label. Text meets a 4.5 to 1 contrast ratio against its surface. Touch targets are at least 44 by 44 points. Text follows Dynamic Type up to the largest accessibility size.

## Voice & microcopy

Plain and warm, in the second person. A button is a verb, for example "Water now". An error says what happened and what to do next, with no blame.
