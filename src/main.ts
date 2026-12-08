// Barlow Semi Condensed, bundled by Vite and served from this site (no Google Fonts).
import "@fontsource/barlow-semi-condensed/latin-600.css";
import "@fontsource/barlow-semi-condensed/latin-700.css";
import "@fontsource/barlow-semi-condensed/latin-800.css";
import "@fontsource/bitter/latin-600.css";
import "@fontsource/bitter/latin-800-italic.css";
import "./styles.css";
import { animate, stagger } from "motion";
import art from "./gifts.json";

// ------------------------------------------------------------ settings

/** Google Apps Script web app URL (…/exec). Empty = use public/donations.json only. */
const LIVE_URL: string = import.meta.env.VITE_DONATIONS_URL ?? "";
const SNAPSHOT_URL = "donations.json";
const POLL_MS = Math.max(2000, Number(new URLSearchParams(location.search).get("poll")) || 45_000);
const MILESTONE_EVERY = 25;
const STORAGE_KEY = "nshs-toys-for-tots:v1";

type Grade = "freshman" | "sophomore" | "junior" | "senior";
type Totals = Record<Grade, number>;

/** Each grade gets its own hand-picked order of gifts, broadest at the bottom. */
const GRADES: { key: Grade; label: string; gifts: string[] }[] = [
  { key: "freshman", label: "Freshmen", gifts: ["gold-star", "peppermint", "evergreen-plaid", "cream-pinstripe", "gingham", "gilded", "holly-dots", "scarlet-gloss", "ruby-dots"] },
  { key: "sophomore", label: "Sophomores", gifts: ["evergreen-plaid", "gold-star", "cream-pinstripe", "peppermint", "gilded", "holly-dots", "gingham", "scarlet-gloss", "ruby-dots"] },
  { key: "junior", label: "Juniors", gifts: ["ruby-dots", "peppermint", "evergreen-plaid", "gingham", "cream-pinstripe", "scarlet-gloss", "gilded", "holly-dots", "gold-star"] },
  { key: "senior", label: "Seniors", gifts: ["ruby-dots", "evergreen-plaid", "gold-star", "peppermint", "cream-pinstripe", "gilded", "gingham", "scarlet-gloss", "holly-dots"] },
];
const KEYS = GRADES.map((g) => g.key);

// ------------------------------------------------------------ geometry (1920×1080 stage px)

const UNIT = 138; // stage px per world unit for gifts at stack scale 1
const S = UNIT / art.pxPerUnit;
const SP = 166 / art.pxPerUnit; // plinths are drawn a little larger than the gifts' world
const COL_W = 420;
const BOARD_LEFT = 120;
const PLINTH_TOP = 712; // stage y of the plinth's top surface centre
const MAX_STACK = 418; // stage px of box height for the top of the scale
const JITTER = [0, 7, -9, 6, -5, 8, -7, 4, -6];

type Pt = [number, number];
type Crop = [number, number, number, number];
interface GiftArt {
  id: string;
  bottom: Pt;
  top: Pt;
  footprint: Pt[];
  bow: { src: string; crop: Crop };
  flat: { src: string; crop: Crop };
}
const ART = new Map<string, GiftArt>((art.gifts as unknown as GiftArt[]).map((g) => [g.id, g]));
const rise = (g: GiftArt) => (g.bottom[1] - g.top[1]) * S;

// ------------------------------------------------------------ helpers

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const el = (cls: string, tag = "div") => {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
};
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
// No animation while the page is hidden; updates are applied instantly instead.
const quiet = () => document.hidden;

const stage = $("#stage");
const board = $("#board");
const totalEl = $("#total");
const totalLabel = $("#total-label");

// ------------------------------------------------------------ data

function parseTotals(x: unknown): Totals | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const out = {} as Totals;
  for (const k of KEYS) {
    const v = (x as Record<string, unknown>)[k];
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 1e6) return null;
    out[k] = v;
  }
  return out;
}

async function getJson(url: string): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    // A plain GET with no custom headers, so the browser never sends a CORS preflight.
    const res = await fetch(url + (url.includes("?") ? "&" : "?") + "t=" + Date.now(), {
      cache: "no-store",
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

interface Saved {
  totals: Totals;
  at: number; // ms
  live: boolean;
}

function loadSaved(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    const totals = parseTotals(s?.totals);
    return totals && typeof s.at === "number" ? { totals, at: s.at, live: !!s.live } : null;
  } catch {
    return null;
  }
}

function save(s: Saved) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: fine */
  }
}

/** Not shown on screen; inspect <html data-source data-updated> when troubleshooting a TV. */
function setStatus(s: Saved) {
  document.documentElement.dataset.source = s.live ? "live" : "snapshot";
  document.documentElement.dataset.updated = new Date(s.at).toISOString();
}

// ------------------------------------------------------------ layout maths

/** A round number just above the leader, so the tallest stack fills most of the space. */
function scaleTop(max: number) {
  const target = Math.max(10, max / 0.92);
  for (let m = 10; ; m *= 10) for (const b of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5]) if (b * m >= target) return b * m;
}

/**
 * How many gifts, and at what size, make a stack whose box height matches the target.
 * Gifts are scaled uniformly (never stretched) so the height tracks the count smoothly.
 */
function fit(seq: GiftArt[], target: number) {
  if (target <= 0) return { n: 0, k: 1 };
  let best = { n: 1, k: 1, err: Infinity };
  let h = 0;
  seq.forEach((g, i) => {
    h += rise(g);
    const err = Math.abs(Math.log(target / h));
    if (err < best.err) best = { n: i + 1, k: target / h, err };
  });
  best.k = clamp(best.k, best.n === 1 ? 0.5 : 0.88, 1.1);
  return best;
}

function layout(t: Totals) {
  const top = scaleTop(Math.max(...KEYS.map((k) => t[k])));
  const order = [...KEYS].sort((a, b) => t[b] - t[a] || KEYS.indexOf(a) - KEYS.indexOf(b));
  const rank = {} as Record<Grade, number>;
  order.forEach((g, i) => (rank[g] = i > 0 && t[g] === t[order[i - 1]] ? rank[order[i - 1]] : i + 1));
  const stacks = {} as Record<Grade, { n: number; k: number }>;
  for (const g of KEYS) stacks[g] = fit(columns[g].seq, (t[g] / top) * MAX_STACK);
  return { order, rank, stacks };
}

// ------------------------------------------------------------ scene

interface GiftNode {
  art: GiftArt;
  el: HTMLElement;
  body: HTMLElement;
  img: HTMLImageElement;
  shadow: HTMLElement;
  y: number;
  dx: number;
}

interface Column {
  grade: Grade;
  seq: GiftArt[];
  el: HTMLElement;
  stack: HTMLElement;
  squash: HTMLElement;
  count: HTMLElement;
  gifts: GiftNode[];
  k: number;
  shown: number;
}

const columns = {} as Record<Grade, Column>;

function buildColumns() {
  const p = art.plinth;
  for (const g of GRADES) {
    const col = el("column");
    const plinth = el("plinth", "img") as HTMLImageElement;
    plinth.src = p.src;
    plinth.alt = "";
    Object.assign(plinth.style, {
      left: `${COL_W / 2 + (p.crop[0] - p.top[0]) * SP}px`,
      top: `${PLINTH_TOP + (p.crop[1] - p.top[1]) * SP}px`,
      width: `${p.crop[2] * SP}px`,
      height: `${p.crop[3] * SP}px`,
    });
    const stack = el("stack");
    stack.style.top = `${PLINTH_TOP}px`;
    const squash = el("squash");
    stack.append(squash);
    const label = el("label");
    const count = el("count");
    const name = el("grade");
    name.textContent = g.label;
    label.append(count, name);
    col.append(plinth, stack, label);
    board.append(col);
    columns[g.key] = {
      grade: g.key,
      seq: g.gifts.map((id) => ART.get(id)!),
      el: col,
      stack,
      squash,
      count,
      gifts: [],
      k: 1,
      shown: 0,
    };
  }
}

function setVariant(node: GiftNode, v: "bow" | "flat") {
  const a = node.art[v];
  const [x, y, w, h] = a.crop;
  if (node.img.getAttribute("src") !== a.src) node.img.src = a.src;
  Object.assign(node.img.style, {
    left: `${(x - node.art.bottom[0]) * S}px`,
    top: `${(y - node.art.bottom[1]) * S}px`,
    width: `${w * S}px`,
    height: `${h * S}px`,
  });
}

function addGift(col: Column, startY?: number): GiftNode {
  const i = col.gifts.length;
  const a = col.seq[i];
  const y = -col.seq.slice(0, i).reduce((s, g) => s + rise(g), 0);
  const dx = JITTER[i] ?? 0;
  const wrap = el("gift");
  wrap.style.left = `${dx}px`;
  wrap.style.top = `${y}px`;

  // contact shadow from the projected footprint
  const xs = a.footprint.map((p) => p[0]);
  const ys = a.footprint.map((p) => p[1]);
  const fw = (Math.max(...xs) - Math.min(...xs)) * S;
  const fh = (Math.max(...ys) - Math.min(...ys)) * S;
  const cx = ((Math.max(...xs) + Math.min(...xs)) / 2 - a.bottom[0]) * S;
  const cy = ((Math.max(...ys) + Math.min(...ys)) / 2 - a.bottom[1]) * S;
  const shadow = el("gift-shadow");
  Object.assign(shadow.style, {
    width: `${fw * 1.02}px`,
    height: `${fh * 1.12}px`,
    left: `${cx - fw * 0.51}px`,
    top: `${cy - fh * 0.5}px`,
  });

  const body = el("gift-body");
  const img = document.createElement("img");
  img.alt = "";
  img.decoding = "async";
  body.append(img);
  if (startY !== undefined) {
    body.style.transform = `translateY(${startY}px)`;
    shadow.style.opacity = "0";
  }
  wrap.append(shadow, body);
  col.squash.append(wrap);
  const node: GiftNode = { art: a, el: wrap, body, img, shadow, y, dx };
  col.gifts.push(node);
  setVariant(node, "bow");
  if (i > 0) setVariant(col.gifts[i - 1], "flat");
  return node;
}

function removeTop(col: Column) {
  const node = col.gifts.pop()!;
  const prev = col.gifts[col.gifts.length - 1];
  if (prev) setVariant(prev, "bow");
  return node;
}

const slots = new Map<Column, number>();

function setColumnX(col: Column, slot: number, instant: boolean) {
  const x = BOARD_LEFT + slot * COL_W;
  const moved = slots.has(col) && slots.get(col) !== slot;
  slots.set(col, slot);
  if (moved && !instant) {
    // labels pass through each other mid-swap, so let them dip out briefly
    animate(col.el.querySelector(".label")!, { opacity: [1, 0, 0, 1] }, { duration: 1.1, times: [0, 0.2, 0.6, 1] });
  }
  return animate(col.el, { x }, instant ? { duration: 0 } : { type: "spring", stiffness: 70, damping: 16, mass: 1.1 });
}

function setLabels(t: Totals, rank: Record<Grade, number>) {
  for (const g of KEYS) {
    const c = columns[g];
    c.el.classList.toggle("leader", rank[g] === 1 && t[g] > 0);
    fitCount(c.count, t[g]);
  }
  fitCount(totalEl, sum(t), 230, 760);
}

/** Keep four- and five-digit numbers inside their space. */
function fitCount(target: HTMLElement, value: number, max = 184, room = 350) {
  const s = fmt(value);
  const em = s.replace(/,/g, "").length * 0.5 + (s.split(",").length - 1) * 0.22;
  target.style.fontSize = `${Math.min(max, room / em)}px`;
}

// ------------------------------------------------------------ instant render

let current: Totals | null = null;

function renderInstant(t: Totals) {
  const L = layout(t);
  for (const g of KEYS) {
    const col = columns[g];
    const { n, k } = L.stacks[g];
    while (col.gifts.length > n) removeTop(col).el.remove();
    while (col.gifts.length < n) addGift(col);
    col.k = k;
    animate(col.stack, { scale: k }, { duration: 0 });
    col.shown = t[g];
    col.count.textContent = fmt(t[g]);
  }
  L.order.forEach((g, i) => setColumnX(columns[g], i, true));
  setLabels(t, L.rank);
  totalEl.textContent = fmt(sum(t));
}

const sum = (t: Totals) => KEYS.reduce((s, k) => s + t[k], 0);

// ------------------------------------------------------------ animation

function entrance(): Promise<unknown> {
  animate(stage, { opacity: [0, 1] }, { duration: 0.45 });
  animate(".masthead > *, .total > *", { opacity: [0, 1], y: [22, 0] }, { duration: 0.8, delay: stagger(0.07), ease: [0.2, 0.7, 0.2, 1] });
  animate(".plinth", { opacity: [0, 1], y: [14, 0] }, { duration: 0.7, delay: stagger(0.06, { startDelay: 0.1 }), ease: [0.2, 0.7, 0.2, 1] });
  animate(".label", { opacity: [0, 1] }, { duration: 0.6, delay: 0.15 });
  // the stacks build up present by present, bottom layer first, left to right
  const ordered = [...board.children].map((c) => KEYS.find((g) => columns[g].el === c)!);
  const falls = ordered.flatMap((g, ci) => columns[g].gifts.map((node, i) => fallIn(columns[g], node, 0.45 + i * 0.62 + ci * 0.14)));
  return Promise.all(falls);
}

function tweenNumber(target: HTMLElement, from: number, to: number, duration: number) {
  return animate(from, to, { duration, ease: [0.25, 0.8, 0.3, 1], onUpdate: (v) => (target.textContent = fmt(v)) });
}

function pop(target: HTMLElement, amount = 1.1) {
  return animate(target, { scale: [1, amount, 1] }, { duration: 0.55, ease: "easeOut" });
}

function sparks(col: Column, node: GiftNode) {
  const fw = parseFloat(node.shadow.style.width);
  for (let i = 0; i < 8; i++) {
    const s = el("spark");
    const side = i % 2 ? 1 : -1;
    s.style.left = `${node.dx + side * fw * 0.32 - 5}px`;
    s.style.top = `${node.y - 5}px`;
    col.squash.append(s);
    const dx = side * (30 + Math.random() * 60);
    const dy = -(10 + Math.random() * 46);
    animate(s, { x: [0, dx], y: [0, dy, dy + 18], opacity: [1, 1, 0], scale: [0.6, 1.2, 0.4] }, { duration: 0.75, ease: "easeOut" }).then(() => s.remove());
  }
}

const GRAVITY = 1450; // stage px/s² — sets how long a present takes to fall
const fallEase = (t: number) => t * t; // constant acceleration
const riseEase = (t: number) => 1 - (1 - t) * (1 - t); // decelerating on the way up

/**
 * A present falls onto its place in the stack: it accelerates under gravity with a
 * little sideways drift and spin, lands on a corner, bounces once, rocks flat and
 * settles, and the stack beneath gives slightly under the impact.
 */
async function fallIn(col: Column, node: GiftNode, delay = 0, onLand?: () => void, reach = 320) {
  const i = col.gifts.indexOf(node);
  const k = col.k;
  const side = i % 2 ? 1 : -1;
  // A toss on a real parabola (stage px): it appears off to one side, rises to an
  // apex near the top of the screen, then falls under gravity onto its place.
  const land = PLINTH_TOP + node.y * k; // stage y of the landing spot
  const apex = 70;
  const tUp = 0.3;
  const tDown = Math.sqrt((2 * Math.max(80, land - apex)) / GRAVITY);
  const t = tUp + tDown;
  const N = 32;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let n = 0; n <= N; n++) {
    const tt = (n / N) * t;
    xs.push((-side * reach * (1 - tt / t)) / k);
    ys.push((apex + 0.5 * GRAVITY * (tt - tUp) ** 2 - land) / k);
  }
  const spin = -side * 22;
  const landTilt = side * 5;
  node.body.style.transform = `translateX(${xs[0]}px) translateY(${ys[0]}px) rotate(${spin}deg) scale(1.14)`;
  // presents waiting their turn stay invisible, then fade in as they are tossed
  node.body.style.opacity = "0";
  node.shadow.style.opacity = "0";
  animate(node.body, { opacity: [0, 1] }, { delay, duration: 0.25, ease: "easeOut" });

  // the shadow gathers and darkens as the present comes down
  animate(node.shadow, { opacity: [0, 0.95], scale: [2.2, 1] }, { delay: delay + tUp, duration: tDown, ease: fallEase });
  animate(node.body, { rotate: [spin, landTilt] }, { delay, duration: t, ease: [0.2, 0.6, 0.35, 1] });
  animate(node.body, { scale: [1.14, 1] }, { delay, duration: t, ease: "easeInOut" });
  await animate(node.body, { x: xs, y: ys }, { delay, duration: t, ease: "linear" });

  // impact
  onLand?.();
  animate(col.squash, { scaleY: [1, 0.978, 1.004, 1] }, { duration: 0.5, ease: "easeOut" });
  col.gifts.slice(0, i).forEach((g, j) => {
    const push = side * (2.5 - (i - 1 - j) * 0.6);
    if (Math.abs(push) > 0.3) animate(g.body, { x: [0, push, -push * 0.3, 0] }, { duration: 0.6, delay: (i - 1 - j) * 0.04, ease: "easeOut" });
  });
  animate(node.body, { scaleY: [1, 0.93, 1.02, 1], scaleX: [1, 1.035, 0.995, 1] }, { duration: 0.32, ease: "easeOut" });
  animate(node.body, { rotate: [landTilt, -side * 2.4, side * 1, -side * 0.35, 0] }, { duration: 1.0, ease: "easeInOut" });
  // one small bounce (cardboard barely rebounds), then a tiny second tap
  const h1 = 20 / k;
  const t1 = 2 * Math.sqrt((2 * 20) / GRAVITY);
  const t2 = t1 * 0.45;
  const total = t1 + t2;
  await animate(
    node.body,
    { y: [0, -h1, 0, -h1 * 0.2, 0] },
    { duration: total, times: [0, t1 / 2 / total, t1 / total, (t1 + t2 / 2) / total, 1], ease: [riseEase, fallEase, riseEase, fallEase] },
  );
}

/** A new present for a donation: it drops onto the top of the stack. */
async function drop(col: Column, onLand?: () => void) {
  const i = col.gifts.length;
  const node = addGift(col, -10_000);
  const below = col.gifts[i - 1];
  if (below) setVariant(below, "bow"); // keep its bow until the new one lands
  await fallIn(col, node, 0, () => {
    if (below) setVariant(below, "flat");
    sparks(col, node);
    onLand?.();
  });
  await sleep(650);
}

/** A donation too small for a whole new present: the top present settles a little deeper. */
async function hop(col: Column) {
  const top = col.gifts[col.gifts.length - 1];
  if (!top) return;
  await animate(top.body, { y: [0, -34, 0], rotate: [0, -3, 0] }, { y: { duration: 0.62, ease: [riseEase, fallEase] }, rotate: { duration: 0.62, ease: "easeInOut" } });
  animate(col.squash, { scaleY: [1, 0.985, 1] }, { duration: 0.4 });
  await animate(top.body, { scaleY: [1, 0.95, 1.01, 1], scaleX: [1, 1.025, 0.997, 1] }, { duration: 0.34, ease: "easeOut" });
}

async function lift(col: Column) {
  const node = removeTop(col);
  animate(node.shadow, { opacity: 0 }, { duration: 0.35 });
  await animate(node.body, { y: -40, opacity: 0 }, { duration: 0.45, ease: "easeIn" });
  node.el.remove();
}

function rescale(col: Column, k: number) {
  if (Math.abs(col.k - k) < 0.002) return Promise.resolve();
  col.k = k;
  return animate(col.stack, { scale: k }, { type: "spring", stiffness: 120, damping: 20 });
}

/** Bring one stack to its new shape: lift, rescale, then drop new gifts. */
async function restack(col: Column, n: number, k: number, grew: boolean, onLand?: () => void) {
  while (col.gifts.length > n) await lift(col);
  if (col.gifts.length < n) {
    await rescale(col, k);
    while (col.gifts.length < n) await drop(col, onLand);
  } else {
    onLand?.();
    await Promise.all([rescale(col, k), grew ? hop(col) : Promise.resolve()]);
  }
}

async function celebrate(milestone: number) {
  const prev = totalLabel.textContent;
  totalLabel.textContent = `${fmt(milestone)} toys!`;
  pop(totalEl, 1.12);
  const box = totalEl.getBoundingClientRect();
  const st = stage.getBoundingClientRect();
  const scale = st.width / 1920;
  const ox = (box.left + box.width / 2 - st.left) / scale;
  const oy = (box.top + box.height / 2 - st.top) / scale;
  const colors = ["#b3202c", "#1f4c38", "#c9a25a", "#e9dcc0", "#8e1622"];
  for (let i = 0; i < 46; i++) {
    const c = el("confetti");
    c.style.background = colors[i % colors.length];
    c.style.left = `${ox}px`;
    c.style.top = `${oy}px`;
    stage.append(c);
    const ang = Math.PI * (0.55 + Math.random() * 0.9);
    const dist = 160 + Math.random() * 380;
    const dx = Math.cos(ang) * dist;
    const dy = -Math.abs(Math.sin(ang)) * dist * 0.7;
    animate(
      c,
      {
        x: [0, dx, dx * 1.15],
        y: [0, dy, dy + 520 + Math.random() * 240],
        rotate: [0, Math.random() * 540 - 270],
        rotateX: [0, Math.random() * 720],
        opacity: [1, 1, 0],
      },
      { duration: 2.4 + Math.random() * 0.6, times: [0, 0.28, 1], ease: ["easeOut", "easeIn"] },
    ).then(() => c.remove());
  }
  await sleep(6500);
  totalLabel.textContent = prev;
}

async function animateTo(prev: Totals, next: Totals) {
  const L = layout(next);
  const changed = KEYS.filter((g) => prev[g] !== next[g]);
  const prevTotal = sum(prev);
  const nextTotal = sum(next);
  fitCount(totalEl, Math.max(prevTotal, nextTotal), 230, 760);
  const step = Math.floor(nextTotal / MILESTONE_EVERY);
  const milestone = step > Math.floor(prevTotal / MILESTONE_EVERY) && step > 0;
  let totalStarted = false;
  const startTotal = (duration: number) => {
    if (totalStarted) return;
    totalStarted = true;
    tweenNumber(totalEl, prevTotal, nextTotal, duration).then(() => milestone && celebrate(step * MILESTONE_EVERY));
    pop(totalEl, 1.06);
  };

  // grades with new donations, one after another so each drop can be seen;
  // the numbers start counting when the first present lands
  for (const g of changed) {
    const col = columns[g];
    const { n, k } = L.stacks[g];
    const drops = Math.max(0, n - col.gifts.length);
    const from = col.shown;
    let landed = false;
    fitCount(col.count, Math.max(from, next[g]));
    col.shown = next[g];
    const onLand = () => {
      if (landed) return;
      landed = true;
      const duration = clamp(drops * 1.9, 1.0, 6);
      tweenNumber(col.count, from, next[g], duration);
      pop(col.count);
      startTotal(Math.max(duration, 1.4));
    };
    await restack(col, n, k, next[g] > prev[g], onLand);
    onLand();
    await sleep(500);
  }
  startTotal(1.4);
  // other stacks only move when the shared scale changed
  await Promise.all(
    KEYS.filter((g) => !changed.includes(g)).map((g) => restack(columns[g], L.stacks[g].n, L.stacks[g].k, false)),
  );
  // leaderboard order
  const moves = L.order.map((g, i) => setColumnX(columns[g], i, false));
  setLabels(next, L.rank);
  await Promise.all(moves);
}

// ------------------------------------------------------------ data → scene

let queue = Promise.resolve();
let started = false;

function show(t: Totals) {
  queue = queue
    .then(async () => {
      const prev = current;
      if (prev && KEYS.every((k) => prev[k] === t[k])) return;
      current = t;
      if (!prev) {
        renderInstant(t);
        if (!started) {
          started = true;
          await readyImages();
          await entrance();
        }
      } else if (quiet()) {
        renderInstant(t);
      } else {
        await animateTo(prev, t);
      }
    })
    .catch((err) => {
      console.error(err);
      if (current) renderInstant(current);
    });
}

function readyImages() {
  const srcs = [art.plinth.src, ...(art.gifts as unknown as GiftArt[]).flatMap((g) => [g.bow.src, g.flat.src])];
  const all = Promise.all(
    srcs.map((src) => {
      const img = new Image();
      img.src = src;
      return img.decode().catch(() => undefined);
    }),
  );
  return Promise.race([all, document.fonts.ready.then(() => sleep(1500))]);
}

let snapshotAt = 0;

async function loadSnapshot(): Promise<Saved | null> {
  try {
    const raw = (await getJson(SNAPSHOT_URL)) as { asOf?: string };
    const totals = parseTotals(raw);
    if (!totals) throw new Error("donations.json is not valid");
    const at = raw.asOf ? Date.parse(raw.asOf + (raw.asOf.length <= 10 ? "T12:00:00" : "")) : NaN;
    return { totals, at: Number.isFinite(at) ? at : Date.now(), live: false };
  } catch (err) {
    console.warn("Snapshot unavailable:", err);
    return null;
  }
}

let lastShown: Saved | null = null;

function accept(s: Saved) {
  lastShown = s;
  show(s.totals);
  setStatus(s);
  save(s);
}

async function poll() {
  let ok = false;
  if (LIVE_URL) {
    try {
      const totals = parseTotals(await getJson(LIVE_URL));
      if (!totals) throw new Error("Live response did not contain four valid grade totals");
      accept({ totals, at: Date.now(), live: true });
      ok = true;
    } catch (err) {
      console.warn("Live totals unavailable, keeping last good totals:", err);
    }
  }
  if (!ok) {
    // No live feed (or it failed): use the manual snapshot if it is newer than what we have.
    const snap = await loadSnapshot();
    if (snap && (!lastShown || snap.at > lastShown.at || (!lastShown.live && snap.at >= snapshotAt))) {
      snapshotAt = snap.at;
      accept(snap);
    }
  }
  setTimeout(poll, POLL_MS + Math.random() * 5000);
}

// ------------------------------------------------------------ boot

function fitStage() {
  const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  stage.style.setProperty("--scale", String(s));
}

function snow() {
  const box = $(".snow");
  for (let i = 0; i < 22; i++) {
    const f = el("flake");
    const size = 5 + Math.random() * 9;
    const dur = 16 + Math.random() * 14;
    Object.assign(f.style, {
      left: `${Math.random() * 1920}px`,
      width: `${size}px`,
      height: `${size}px`,
      opacity: String(0.45 + Math.random() * 0.45),
      animationDuration: `${dur}s`,
      animationDelay: `${-Math.random() * dur}s`,
    });
    f.style.setProperty("--sway", `${(Math.random() - 0.5) * 90}px`);
    box.append(f);
  }
}

fitStage();
window.addEventListener("resize", fitStage);
document.addEventListener("visibilitychange", () => stage.classList.toggle("paused", document.hidden));
buildColumns();
snow();

const saved = loadSaved();
if (saved) {
  lastShown = saved;
  show(saved.totals);
  setStatus(saved);
}
poll();

if (import.meta.env.DEV) {
  // Console helpers for trying donation changes locally: __show({ senior: 45, ... })
  Object.assign(window, {
    __show: (t: Partial<Totals>) => show({ ...(current ?? { freshman: 0, sophomore: 0, junior: 0, senior: 0 }), ...t }),
  });
}
