// Builds the site against a fake live endpoint and checks it in Chromium and WebKit.
//   npm test            (needs: npx playwright install chromium webkit)
import { execSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium, webkit } from "playwright";

const PORT = 4179;
const BASE = `http://localhost:${PORT}/`;
const LIVE = `${BASE}__live`;
const SNAPSHOT = { senior: 41, freshman: 14, sophomore: 4, junior: 0 };

execSync("npx tsc --noEmit && npx vite build --logLevel warn", {
  stdio: "inherit",
  env: { ...process.env, VITE_DONATIONS_URL: LIVE },
});
const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 1500));
mkdirSync("screenshots", { recursive: true });

let failures = 0;
const check = (name, cond, detail = "") => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${name}${cond ? "" : "  " + detail}`);
  if (!cond) failures++;
};

async function state(page) {
  return page.evaluate(() => {
    const cols = [...document.querySelectorAll(".column")].map((c) => ({
      grade: c.querySelector(".grade").textContent,
      count: c.querySelector(".count").textContent,
      gifts: c.querySelectorAll(".gift").length,
      x: c.getBoundingClientRect().left,
      countW: c.querySelector(".count").getBoundingClientRect().width,
      colW: c.getBoundingClientRect().width,
    }));
    cols.sort((a, b) => a.x - b.x);
    const total = document.querySelector("#total").getBoundingClientRect();
    return {
      order: cols.map((c) => c.grade).join(","),
      counts: Object.fromEntries(cols.map((c) => [c.grade, c.count])),
      gifts: Object.fromEntries(cols.map((c) => [c.grade, c.gifts])),
      fits: cols.every((c) => c.countW <= c.colW + 40),
      total: document.querySelector("#total").textContent,
      totalInside: total.right <= innerWidth + 1 && total.left >= 0,
      source: document.documentElement.dataset.source,
      scroll: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
    };
  });
}

/** responses: list of (body | status number), served in order, last one repeats */
async function open(browser, responses, { size = [1920, 1080], seed } = {}) {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: "no-preference" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("    pageerror:", e.message));
  let i = 0;
  await page.route(/__live/, (route) => {
    const r = responses[Math.min(i++, responses.length - 1)];
    if (typeof r === "number") return route.fulfill({ status: r, body: "error" });
    if (typeof r === "string") return route.fulfill({ status: 200, contentType: "application/json", body: r });
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(r) });
  });
  if (seed) await ctx.addInitScript((s) => localStorage.setItem("nshs-toys-for-tots:v1", JSON.stringify(s)), seed);
  await page.goto(BASE + "?poll=2000");
  await page.waitForTimeout(1800);
  page.hits = () => i;
  return { page, ctx };
}

// polls run every 2–7 s with ?poll=2000; allow time for the drop animations too
const nextPoll = (page) => page.waitForTimeout(13_000);

for (const [name, type] of [["chromium", chromium], ["webkit", webkit]]) {
  console.log(`\n${name}`);
  const browser = await type.launch();

  // live data, rankings, zero donations
  let { page, ctx } = await open(browser, [SNAPSHOT]);
  let s = await state(page);
  check("live totals shown", s.counts.Seniors === "41" && s.counts.Freshmen === "14" && s.counts.Sophomores === "4" && s.counts.Juniors === "0", JSON.stringify(s.counts));
  check("school total 59", s.total === "59", s.total);
  check("ranking order", s.order === "Seniors,Freshmen,Sophomores,Juniors", s.order);
  check("zero donations → empty plinth", s.gifts.Juniors === 0, JSON.stringify(s.gifts));
  check("source marked live", s.source === "live", s.source);
  check("no scrollbars at 1080p", !s.scroll);
  await page.screenshot({ path: `screenshots/check-${name}-1080.png` });
  await ctx.close();

  // a new donation arrives on the next poll, and the order changes
  ({ page, ctx } = await open(browser, [SNAPSHOT, { ...SNAPSHOT, junior: 50 }]));
  await nextPoll(page);
  s = await state(page);
  check("second poll happened", page.hits() >= 2, String(page.hits()));
  check("donation change applied", s.counts.Juniors === "50" && s.total === "109", JSON.stringify(s.counts) + " " + s.total);
  check("juniors move to first", s.order.startsWith("Juniors"), s.order);
  check("juniors now have gifts", s.gifts.Juniors > 0, JSON.stringify(s.gifts));
  await ctx.close();

  // failures after good data keep the last good totals
  for (const [label, bad] of [["HTTP 500", 500], ["invalid JSON", "{not json"], ["missing grade", { senior: 1, freshman: 1, sophomore: 1 }], ["negative value", { ...SNAPSHOT, junior: -3 }], ["string values", { senior: "41", freshman: 14, sophomore: 4, junior: 0 }]]) {
    ({ page, ctx } = await open(browser, [SNAPSHOT, bad]));
    await nextPoll(page);
    s = await state(page);
    check(`${label}: second poll happened`, page.hits() >= 2, String(page.hits()));
    check(`${label} keeps last good totals`, s.counts.Seniors === "41" && s.total === "59" && s.source === "live", JSON.stringify(s.counts) + " " + s.total + " " + s.source);
    await ctx.close();
  }

  // live never works: cached totals first, else the snapshot (marked as such)
  ({ page, ctx } = await open(browser, [503], { seed: { totals: { senior: 50, freshman: 20, sophomore: 9, junior: 7 }, at: Date.now() + 60_000, live: true } }));
  s = await state(page);
  check("cached totals used when live fails", s.counts.Juniors === "7" && s.total === "86", JSON.stringify(s.counts));
  await ctx.close();
  ({ page, ctx } = await open(browser, [503]));
  s = await state(page);
  check("snapshot used when live fails and no cache", s.total === "59" && s.source === "snapshot", s.total + " " + s.source);
  await ctx.close();

  // large totals at 720p
  ({ page, ctx } = await open(browser, [{ senior: 1250, freshman: 980, junior: 430, sophomore: 12 }], { size: [1280, 720] }));
  s = await state(page);
  check("large totals fit", s.fits && s.totalInside && s.total === "2,672", JSON.stringify(s));
  check("no scrollbars at 720p", !s.scroll);
  await page.screenshot({ path: `screenshots/check-${name}-720-large.png` });
  await ctx.close();

  await browser.close();
}

server.kill();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
