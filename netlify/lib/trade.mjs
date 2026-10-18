/* Dealer portal: dealers, their sign-in, and their orders (trade orders), kept in Netlify Blobs.
 *   dealers        D7K2P9            -> the dealer (firm, contact, city, their access code)
 *   dealer-codes   TK7M4QPX          -> D7K2P9   (lookup when a dealer signs in)
 *   trade-orders   D7K2P9/DO261015-4KQ7 -> the order (keyed by dealer, so a dealer's orders list quickly)
 *   dealer-login   <ip hash>         -> failed sign-in count, to slow down guessing
 * Dealers sign in with the access code the team gives them (made in /admin/trade.html). */
import { getStore } from "@netlify/blobs";
import { randomBytes, createHmac, createHash } from "node:crypto";
import { same } from "./http.mjs";

const st = (name) => getStore({ name, consistency: "strong" });
const dealers = () => st("dealers");
const codes = () => st("dealer-codes");
const orders = () => st("trade-orders");
const attempts = () => st("dealer-login");

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I
const rand = (n) => { let s = ""; for (const b of randomBytes(n)) s += ALPHABET[b % ALPHABET.length]; return s; };

export const STAGES = ["new", "confirmed", "production", "ready", "dispatched", "delivered"];
export const STATUSES = [...STAGES, "cancelled"];
export const LABELS = { new: "Received", confirmed: "Confirmed", production: "In production", ready: "Ready to dispatch", dispatched: "Dispatched", delivered: "Delivered", cancelled: "Cancelled" };

export const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u0009\u000b-\u001f<>]/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, max);
const oneLine = (v, max) => clean(v, max).replace(/\s+/g, " ");

/* ---------------- dealers ---------------- */
export const normCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const prettyCode = (c) => { const n = normCode(c); return n.length === 8 ? `${n.slice(0, 4)}-${n.slice(4)}` : n; };

export const getDealer = (id) => dealers().get(String(id || ""), { type: "json" });
export async function listDealers() {
  const { blobs } = await dealers().list();
  const all = await Promise.all(blobs.map((b) => dealers().get(b.key, { type: "json" })));
  return all.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

/** Checks and tidies what the team typed for a dealer. */
export function checkDealer(d = {}) {
  const out = {
    name: oneLine(d.name, 100), contact: oneLine(d.contact, 80),
    phone: String(d.phone || "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, ""),
    email: oneLine(d.email, 120).toLowerCase(), city: oneLine(d.city, 60), state: oneLine(d.state, 60),
    ref: oneLine(d.ref, 30), address: clean(d.address, 300), gstin: oneLine(d.gstin, 20).toUpperCase(), notes: clean(d.notes, 500),
    active: d.active !== false,
  };
  if (!out.name) return { error: "Please enter the firm's name.", field: "name" };
  if (out.phone && !/^[6-9]\d{9}$/.test(out.phone)) return { error: "Please enter a 10-digit mobile number.", field: "phone" };
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) return { error: "Please check the email address.", field: "email" };
  if (!out.city) return { error: "Please enter the city.", field: "city" };
  return { dealer: out };
}

async function issueCode(dealer) {
  if (dealer.code) await codes().delete(normCode(dealer.code));
  let code;
  for (let i = 0; i < 5; i++) { code = rand(8); if (!(await codes().get(code))) break; }
  await codes().set(code, dealer.id);
  dealer.code = prettyCode(code);
  dealer.codeVersion = (dealer.codeVersion || 0) + 1;
  return dealer;
}

export async function saveDealer(fields, id) {
  const now = new Date().toISOString();
  let dealer = id ? await getDealer(id) : null;
  if (id && !dealer) return null;
  if (!dealer) {
    dealer = { id: "D" + rand(6), createdAt: now, codeVersion: 0 };
    Object.assign(dealer, fields);
    await issueCode(dealer);
  } else {
    Object.assign(dealer, fields);
  }
  dealer.updatedAt = now;
  await dealers().setJSON(dealer.id, dealer);
  return dealer;
}

export async function newCode(id) {
  const dealer = await getDealer(id);
  if (!dealer) return null;
  await issueCode(dealer);
  dealer.updatedAt = new Date().toISOString();
  await dealers().setJSON(dealer.id, dealer);
  return dealer;
}

/** A ready-made demo dealer, when DEMO_DEALER_CODE is set in Netlify (for showing the portal).
 *  Created once; the team can edit it, give it a new code or switch it off like any other dealer. */
export async function ensureDemoDealer() {
  const demo = normCode(process.env.DEMO_DEALER_CODE);
  if (demo.length < 6) return null;
  const id = "DDEMO1";
  let d = await getDealer(id);
  if (d) return d;
  const now = new Date().toISOString();
  d = { id, name: process.env.DEMO_DEALER_NAME || "Demo Traders", contact: "Demo Dealer", phone: "", email: "", city: "Kanpur", state: "Uttar Pradesh",
    ref: "DEMO-001", address: "", gstin: "", notes: "Demo dealer for trying the portal. Switch it off or delete its orders when you go live.", active: true,
    code: prettyCode(demo), codeVersion: 1, createdAt: now, updatedAt: now };
  await codes().set(demo, id);
  await dealers().setJSON(id, d);
  return d;
}

export async function dealerByCode(code) {
  const n = normCode(code);
  if (n.length < 6 || n.length > 16) return null;
  if (n === normCode(process.env.DEMO_DEALER_CODE)) await ensureDemoDealer();
  const id = await codes().get(n);
  if (!id) return null;
  const d = await getDealer(id);
  return d && d.active !== false && normCode(d.code) === n ? d : null;
}

/** What a signed-in dealer sees about themselves. */
export const publicDealer = (d) => ({ id: d.id, name: d.name, contact: d.contact || "", city: d.city || "", state: d.state || "", ref: d.ref || "", phone: d.phone || "", email: d.email || "" });

/* ---------------- sign-in ---------------- */
function secret() {
  if (process.env.DEALER_SECRET) return process.env.DEALER_SECRET;
  if (process.env.ORDERS_PASSWORD) return createHash("sha256").update("dealer-session:" + process.env.ORDERS_PASSWORD).digest("hex");
  return "";
}
export const portalReady = () => !!secret();
const sign = (s) => createHmac("sha256", secret()).update(s).digest("base64url");

/** A signed pass the dealer's browser keeps for 30 days. A new access code ends old passes. */
export function makeToken(dealer) {
  const body = Buffer.from(JSON.stringify({ d: dealer.id, v: dealer.codeVersion || 1, exp: Date.now() + 30 * 86400000 })).toString("base64url");
  return `${body}.${sign(body)}`;
}
export async function dealerFromRequest(req) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const [body, mac] = token.split(".");
  if (!body || !mac || !secret() || !same(mac, sign(body))) return null;
  let t; try { t = JSON.parse(Buffer.from(body, "base64url").toString()); } catch { return null; }
  if (!t || t.exp < Date.now()) return null;
  const d = await getDealer(t.d);
  return d && d.active !== false && (d.codeVersion || 1) === t.v ? d : null;
}

/** Slows down anyone guessing codes: 8 wrong tries from one address, then a 15-minute wait. */
const WINDOW = 15 * 60000, MAX_TRIES = 8;
const ipKey = (ip) => createHash("sha256").update("ip:" + (ip || "unknown")).digest("hex").slice(0, 32);
export async function tooManyTries(ip) {
  const r = await attempts().get(ipKey(ip), { type: "json" });
  return !!(r && Date.now() - r.since < WINDOW && r.n >= MAX_TRIES);
}
export async function failedTry(ip) {
  const k = ipKey(ip);
  const r = await attempts().get(k, { type: "json" });
  const fresh = !r || Date.now() - r.since >= WINDOW;
  await attempts().setJSON(k, fresh ? { n: 1, since: Date.now() } : { n: r.n + 1, since: r.since });
}
export const clearTries = (ip) => attempts().delete(ipKey(ip));

/* ---------------- the dealer list (built from the products) ---------------- */
let cache = null;
/** -> { byId, trucks } from trade.json on the live site (cached for a minute). */
export async function loadTradeCatalog(origin) {
  if (cache && cache.origin === origin && Date.now() - cache.at < 60_000) return cache.data;
  const r = await fetch(`${origin}/trade.json`, { headers: { "Cache-Control": "no-cache" } });
  if (!r.ok) throw new Error(`trade.json ${r.status}`);
  const j = await r.json();
  const data = { byId: Object.fromEntries(j.items.map((x) => [x.id, x])), trucks: Array.isArray(j.trucks) ? j.trucks : [] };
  cache = { origin, at: Date.now(), data };
  return data;
}

export const unitOf = (l) => (l.unit === "jhola" ? "jhola" : "carton");
/** How full a truck is: cartons against what it takes in cartons, plus jholas against what it takes in jholas (1 = full). */
export function truckLoad(lines, truck) {
  if (!truck) return null;
  let c = 0, j = 0;
  for (const l of lines) (unitOf(l) === "jhola" ? (j += l.qty) : (c += l.qty));
  return Math.round((c / (truck.cartons || 1) + j / (truck.jholas || truck.cartons || 1)) * 1000) / 1000;
}
export function pickTruck(id, trucks) {
  if (!id) return { truck: null };
  const t = trucks.find((x) => x.id === String(id));
  if (!t) return { error: "That truck size is no longer offered. Please pick another.", refresh: true };
  return { truck: { id: t.id, name: t.name, tyres: t.tyres, cartons: t.cartons, jholas: t.jholas } };
}

/** Checks an order from a dealer (or from the team on a dealer's behalf). */
export function checkLines(body, cat) {
  const byId = cat.byId;
  const items = Array.isArray(body?.lines) ? body.lines : [];
  if (items.length > 150) return { error: "That's more than 150 different items. Please split it into two orders." };
  const lines = [], seen = new Set();
  for (const it of items) {
    const p = byId[String(it?.id || "")];
    const qty = Math.floor(Number(it?.qty));
    if (!p) return { error: "One of the items is no longer on the list. Please remove it and try again.", refresh: true };
    if (!(qty >= 1 && qty <= 10000)) return { error: `Please enter between 1 and 10,000 ${p.unit === "jhola" ? "jholas" : "cartons"} for ${p.name}.` };
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    lines.push({ id: p.id, name: p.name, brand: p.brand, format: p.format || "", carton: p.carton || "", unit: p.unit === "jhola" ? "jhola" : "carton", image: p.image || "", qty });
  }
  const extra = clean(body?.extra, 1500);
  if (!lines.length && !extra) return { error: "Please add at least one item to the order." };
  const t = pickTruck(body?.truck, cat.trucks || []);
  if (t.error) return t;
  return { lines, extra, note: clean(body?.note, 800), poRef: oneLine(body?.poRef, 40), truck: t.truck, load: truckLoad(lines, t.truck) };
}

/* ---------------- orders ---------------- */
export function newTradeOrderId(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString();
  return `DO${ist.slice(2, 4)}${ist.slice(5, 7)}${ist.slice(8, 10)}-${rand(4)}`;
}
const okey = (o) => `${o.dealerId}/${o.id}`;
export const getTradeOrder = (dealerId, id) => orders().get(`${dealerId}/${id}`, { type: "json" });
export const saveTradeOrder = (o) => { o.updatedAt = new Date().toISOString(); return orders().setJSON(okey(o), o); };

async function loadKeys(keys) {
  const out = await Promise.all(keys.map((k) => orders().get(k, { type: "json" })));
  return out.filter(Boolean);
}
const byNewest = (a, b) => (a.createdAt < b.createdAt ? 1 : -1);
export async function listDealerOrders(dealerId) {
  const { blobs } = await orders().list({ prefix: `${dealerId}/` });
  const keys = blobs.map((b) => b.key).sort((a, b) => (a.split("/")[1] < b.split("/")[1] ? 1 : -1)).slice(0, 200);
  return (await loadKeys(keys)).sort(byNewest);
}
export async function listAllTradeOrders(limit = 600) {
  const { blobs } = await orders().list();
  const keys = blobs.map((b) => b.key).sort((a, b) => (a.split("/")[1] < b.split("/")[1] ? 1 : -1)).slice(0, limit);
  return (await loadKeys(keys)).sort(byNewest);
}

export function addTradeHistory(o, by, text) {
  o.history = o.history || [];
  o.history.push({ at: new Date().toISOString(), by, text });
}

export function createTradeOrder(dealer, checked, by) {
  const now = new Date().toISOString();
  const o = {
    id: newTradeOrderId(), dealerId: dealer.id,
    dealer: { name: dealer.name, contact: dealer.contact || "", city: dealer.city || "", state: dealer.state || "", ref: dealer.ref || "", phone: dealer.phone || "", email: dealer.email || "" },
    lines: checked.lines, extra: checked.extra, note: checked.note, poRef: checked.poRef,
    truck: checked.truck || null, load: checked.load ?? null,
    status: "new", eta: "", message: "", internal: "", dispatch: { transporter: "", lr: "", vehicle: "", invoice: "", date: "" },
    placedBy: by, createdAt: now, history: [],
  };
  addTradeHistory(o, by, by === "team" ? "Order entered by the team" : "Order placed");
  return o;
}

/** What the dealer may see of an order (the team's internal note stays private). */
export function dealerView(o) {
  const { internal, history, ...rest } = o;
  return { ...rest, history: (history || []).filter((h) => !h.private).map(({ at, text }) => ({ at, text })) };
}

/* ---------------- sample orders for the demo dealer ----------------
 * So the portal and the board can be shown with orders at every stage (Received, In production,
 * Dispatched, Delivered), with trucks, cartons and jholas. Added once, only to the demo dealer;
 * when the demo dealer is switched off, its orders leave the board too. */
export async function seedDemoOrders(dealer, cat) {
  if (!dealer || dealer.id !== "DDEMO1" || dealer.demoSeeded) return 0;
  const items = Object.values(cat.byId);
  const find = (words, unit) => items.find((i) => (!unit || (i.unit || "carton") === unit) && words.every((w) => i.name.toLowerCase().includes(w)));
  const lines = (spec) => spec.map(([words, qty, unit]) => {
    const p = find(words, unit) || items.find((i) => (i.unit || "carton") === (unit || "carton"));
    return p ? { id: p.id, name: p.name, brand: p.brand, format: p.format || "", carton: p.carton || "", unit: p.unit === "jhola" ? "jhola" : "carton", image: p.image || "", qty } : null;
  }).filter(Boolean).filter((l, i, a) => a.findIndex((x) => x.id === l.id) === i);
  const truck = (id) => { const t = (cat.trucks || []).find((x) => x.id === id); return t ? { id: t.id, name: t.name, tyres: t.tyres, cartons: t.cartons, jholas: t.jholas } : null; };
  const DAY = 86400000, now = Date.now();
  const ts = (daysAgo, hour = 11) => { const d = new Date(now - daysAgo * DAY); d.setUTCHours(hour - 5, 30, 0, 0); return new Date(Math.min(d.getTime(), now - 90 * 60000 + (21 - daysAgo) * 1000)).toISOString(); };
  const date = (daysFromToday) => new Date(now + 5.5 * 3600000 + daysFromToday * DAY).toISOString().slice(0, 10);
  const fmt = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const base = { name: dealer.name, contact: dealer.contact || "", city: dealer.city || "", state: dealer.state || "", ref: dealer.ref || "", phone: dealer.phone || "", email: "" };
  const make = (o) => {
    const createdAt = ts(o.ago, o.hour);
    const order = {
      id: newTradeOrderId(new Date(createdAt)), dealerId: dealer.id, dealer: base, demo: true,
      lines: o.lines, extra: o.extra || "", note: o.note || "", poRef: o.poRef || "",
      truck: o.truck, load: truckLoad(o.lines, o.truck), status: o.status, eta: o.eta || "", message: o.message || "", internal: "",
      dispatch: { transporter: "", lr: "", vehicle: "", invoice: "", date: "", ...(o.dispatch || {}) },
      placedBy: o.by || "dealer", createdAt, history: o.history.map(([daysAgo, by, text]) => ({ at: ts(daysAgo, 15), by, text })),
    };
    order.history[0].at = createdAt;
    return order;
  };
  const etaA = date(2), etaB = date(6), etaC = date(-12);
  const orders = [
    make({ ago: 0, hour: 10, status: "new", truck: null,
      lines: lines([[["hexa ziyarat"], 40], [["tiranga premium agarbatti zipper"], 25], [["tiranga sai shraddha"], 30]]),
      note: "Please send with the next truck to Lucknow.",
      history: [[0, "dealer", "Order placed"]] }),
    make({ ago: 2, status: "production", truck: truck("16-tyre"), poRef: "DT/PO/318", eta: etaB,
      lines: lines([[["tiranga mogra incense sticks (20"], 400], [["tiranga gulab incense sticks (20"], 350], [["tiranga sandal incense sticks (20"], 300], [["tiranga asim loban"], 150], [["lavender premium dhoop sticks (10"], 80, "jhola"]]),
      message: `Confirmed. Mogra and Gulab are being packed now; we'll dispatch by ${fmt(date(4))}.`,
      history: [[2, "dealer", "Order placed"], [1, "team", "Moved to Confirmed"], [1, "team", `Expected delivery set to ${fmt(etaB)}`], [0, "team", "Moved to In production"]] }),
    make({ ago: 5, status: "dispatched", truck: truck("14-tyre"), poRef: "DT/PO/311", eta: etaA,
      lines: lines([[["tiranga mogra incense sticks (20"], 300], [["tiranga gulab incense sticks (20"], 250], [["tiranga ziyarat incense sticks (20"], 200], [["gugal premium dhoop sticks (10"], 120, "jhola"]]),
      message: "Dispatched from Kanpur this morning. The driver will call before unloading.",
      dispatch: { transporter: "VRL Logistics", lr: "VRL884512", vehicle: "UP78 HT 4417", invoice: "MKD/26-27/1184", date: date(-1) },
      history: [[5, "dealer", "Order placed"], [4, "team", "Moved to Confirmed"], [4, "team", `Expected delivery set to ${fmt(etaA)}`], [3, "team", "Moved to In production"], [1, "team", "Moved to Dispatched"], [1, "team", "Dispatch details updated"]] }),
    make({ ago: 21, status: "delivered", truck: truck("10-tyre"), poRef: "DT/PO/296", eta: etaC,
      lines: lines([[["tiranga ziyarat incense sticks (20"], 400], [["tiranga rajnigandha incense sticks (20"], 300], [["mogra premium dhoop sticks (10"], 100, "jhola"]]),
      dispatch: { transporter: "Shree Ram Transport", lr: "SRT220931", vehicle: "UP78 FT 2209", invoice: "MKD/26-27/1102", date: date(-14) },
      history: [[21, "dealer", "Order placed"], [20, "team", "Moved to Confirmed"], [18, "team", "Moved to In production"], [14, "team", "Moved to Dispatched"], [12, "team", "Moved to Delivered"]] }),
  ];
  for (const o of orders) await orders_().setJSON(`${o.dealerId}/${o.id}`, { ...o, updatedAt: o.history[o.history.length - 1].at });
  dealer.demoSeeded = true;
  if (!dealer.contact || dealer.contact === "Demo Dealer") dealer.contact = "Ramesh Agarwal";
  dealer.updatedAt = new Date().toISOString();
  await dealers().setJSON(dealer.id, dealer);
  return orders.length;
}
const orders_ = () => orders();
