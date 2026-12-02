---
type: regex
pattern: '(?<![&\w])#(?!(?:2E7D4F|8FBF7A|1F2A24|5B6B62|FFFFFF|F2F6F0|3A9D5D|C98A1B|B3402F|2F6F9F)(?![0-9A-Fa-f]))[0-9A-Fa-f]{3,8}(?![0-9A-Fa-f])|\b(?:rgba?|hsla?)\('
flags: i
match: not_contains
target: { source: file, path: ".milestone-config/.runtime/designer/watering-schedule/screens/schedule.html" }
---
