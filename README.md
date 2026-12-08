# NSHS Toys for Tots leaderboard

A full-screen leaderboard for Ninety Six High School's 2026 Toys for Tots drive. It runs on the school TVs through Tilecast's Website widget.

Live site: https://gbyo.github.io/toys-for-tots/

It is built with Vite, TypeScript and [Motion](https://motion.dev). The presents are pre-rendered Blender images, and the fonts (Bitter for the header, Barlow Semi Condensed for numbers and grade names) are bundled with the site.

## Local development

```bash
npm install
npm run dev
```

The page is designed on a 1920×1080 stage and scales to fit any 16:9 screen.

In dev mode you can try donation changes from the browser console:

```js
__show({ junior: 12 })            // drops presents onto the Juniors stack
__show({ senior: 60, freshman: 30 })
```

To check the site, run `npm test`. It builds the site against a fake data feed and tests it in Chromium and WebKit. It covers totals, rankings, donation changes, failed or invalid responses, cached data, the snapshot fallback, zero donations, large totals and scrollbars. The first time, install the test browsers with `npx playwright install chromium webkit`.

## Data

The page looks for totals in this order:

1. **Live data** from the Google Apps Script web app, if `VITE_DONATIONS_URL` is set. It checks again every 45 seconds.
2. **Last good totals** saved in the browser's localStorage. Failed, invalid or incomplete responses are ignored and never shown as zero.
3. **The manual snapshot** in `public/donations.json`, if the live feed is unavailable. Edit `asOf` and the four totals there, then push.

To see which source a TV is showing, check the `data-source` (`live` or `snapshot`) and `data-updated` attributes on the `<html>` element.

### Google Sheets setup

1. Open the donation spreadsheet and go to **Extensions → Apps Script**.
2. Paste in [`google-sheets.gs`](google-sheets.gs) and save. To preview the output, run `testTotals`.
3. Go to **Deploy → New deployment → Web app**, choose **Execute as: Me** and **Who has access: Anyone**, then deploy and copy the `/exec` URL.
4. In GitHub, add a repository variable named `DONATIONS_URL` containing that URL (**Settings → Secrets and variables → Actions → Variables**). Then re-run the deploy workflow.

The script reads only the **Grade Level** and **Number of Items Donated** columns. It returns four numbers, so student names never leave the private spreadsheet:

```json
{ "senior": 41, "freshman": 14, "sophomore": 4, "junior": 0 }
```

If you edit the script later, update the existing deployment (**Manage deployments → Edit → New version**) so the URL stays the same.

**School Google Workspace accounts:** If the sheet belongs to a school account, the domain admin may not allow **Anyone** access for web apps. In that case, only **Anyone within the district** is available, and the TVs can't read the data. You can check the URL in a private browser window: it should show the JSON without asking you to sign in.

## Deployment

Pushing to `main` runs `.github/workflows/deploy.yml`, which builds the site and publishes it to GitHub Pages. In the repository settings, set **Settings → Pages → Source** to **GitHub Actions**.

In Tilecast, add a Website widget with the URL above. The page needs no interaction and plays no audio.

## Artwork

`art/gifts.py` models and renders the nine presents (each with and without a bow) and the plinth. `art/export.py` crops them, saves them as WebP files in `public/gifts/` and writes the stacking anchors to `src/gifts.json`.

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b -P art/gifts.py
python3 art/export.py   # needs Pillow
```
