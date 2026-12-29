---
"remix-on-lambda": patch
---

Static files from `assetsDirectory` now reach browsers with `Cache-Control: public, max-age=0, must-revalidate` when S3 sends none, so browsers revalidate them instead of guessing how long they stay fresh.
