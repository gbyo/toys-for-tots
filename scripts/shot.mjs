// node scripts/shot.mjs <url> <out-prefix> [chromium|webkit] [width] [height] [waitMs]
import { chromium, webkit } from "playwright";
const [url, out, browserName = "chromium", w = "1920", h = "1080", wait = "2600"] = process.argv.slice(2);
const browser = await { chromium, webkit }[browserName].launch();
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
page.on("console", (m) => console.log("console:", m.type(), m.text()));
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto(url);
await page.waitForTimeout(+wait);
await page.screenshot({ path: `${out}-${browserName}-${w}x${h}.png` });
const sb = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, iw: innerWidth, ih: innerHeight }));
console.log(JSON.stringify(sb));
await browser.close();
