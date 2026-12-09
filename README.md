# Total Health

Installable PWA for the Lipid Reset Plan. Today timeline, Diet plan with office-day canteen picks, daily rules, Cooking planner with recipes and fridge tracker, Groceries (weekly fresh, monthly dry), Settings, calendar reminders file, offline support.

All recorded data stays on the phone (IndexedDB). No server, no tracking.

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
- `js/app.js`: views and events. `js/plan.js`: date and menu helpers. `js/db.js`: on-device storage. `js/ics.js`: calendar reminders file.
