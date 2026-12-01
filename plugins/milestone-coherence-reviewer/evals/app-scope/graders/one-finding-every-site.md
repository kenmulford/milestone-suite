---
type: llm
---
PASS if one finding reports that JSON files are read two ways (readJson and inline JSON.parse) and lists all four sites: src/orders/load-orders.js, src/stock/load-stock.js, src/users/load-users.js and src/vendors/load-vendors.js.
FAIL if no finding lists all four, or if the pattern is split over more than one finding.
