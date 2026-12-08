// Records a donation sequence in dev mode: node scripts/video.mjs <url> <steps-json> <out.webm>
import { chromium } from "playwright";
import { renameSync } from "node:fs";
const [url, stepsJson, out] = process.argv.slice(2);
const steps = JSON.parse(stepsJson);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: "screenshots/video", size: { width: 1280, height: 720 } } });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("pageerror:", e.message));
page.on("console", (m) => m.type() !== "debug" && console.log("console:", m.type(), m.text()));
await page.goto(url);
await page.waitForTimeout(2500);
for (const s of steps) {
  await page.evaluate((t) => window.__show(t), s.t);
  await page.waitForTimeout(s.wait ?? 4000);
}
const v = page.video();
await ctx.close();
renameSync(await v.path(), out);
await browser.close();
