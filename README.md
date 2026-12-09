# Total Health

Installable PWA for the Lipid Reset Plan. Today timeline, Diet plan with office-day canteen picks, daily rules, Cooking planner with recipes and fridge tracker, Groceries (weekly fresh, monthly dry), Move (badminton pre and post routines with timers, home or gym strength log), Health (habit tracker with streaks, body log with weight chart, lab reports read from PDF on the phone), exports (CSV per section, JSON backup and restore), calendar reminders file, offline support. Themes: pick one in Settings (Cloud Dancer is the default; Classic teal keeps the original look with dark mode).

All recorded data stays on the phone (IndexedDB). No server, no tracking. Lab PDFs are read on the phone with pdf.js (vendor/pdfjs, Apache 2.0). Red Hat fonts are bundled in vendor/fonts (SIL Open Font License).

## Put it online with GitHub Pages

1. On github.com, create a new **public** repository named `total-health` (no README).
2. On the empty repo page, click **uploading an existing file**, then drag in everything inside this folder (index.html, manifest.webmanifest, sw.js, and the css, js, data and icons folders). Click **Commit changes**.
3. Open **Settings > Pages**. Under Source pick **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**.
4. After a minute the app is live at `https://<your-username>.github.io/total-health/`.

## Install on your phone

- Android (Chrome): open the link, then menu > **Install app**.
- iPhone (Safari): open the link, tap Share > **Add to Home Screen**.

## Updating

When files change, bump `VERSION` in `sw.js` so phones fetch the new version.

## Files

- `data/plan.json`: the meal plan, office-day picks, rules, activities and nightly prep, taken from the Lipid Reset Plan md file.
- `js/move.js`: badminton and strength. `js/health.js`: habits and body log. `js/reports.js`: lab report reading and results. `js/exporter.js`: CSV, backup and restore. `js/kitchen.js`: cooking and groceries. `js/ui.js`: shared helpers and the timer.
- `js/theme.js` and `css/themes.css`: theme list, switching and the Plain tools look.
- `js/app.js`: views and events. `js/plan.js`: date and menu helpers. `js/db.js`: on-device storage. `js/ics.js`: calendar reminders file.
