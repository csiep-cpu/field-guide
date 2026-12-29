/* field guide — one place for every spot you've read about.
   Everything lives in this browser (localStorage). Back up from the ··· menu. */
"use strict";

/* ───────────────────────── vocabulary ───────────────────────── */
const CATS = {
  food:     { label: "food",     color: "#b02a2a" },
  coffee:   { label: "coffee",   color: "#9a7444" },
  drinks:   { label: "drinks",   color: "#7a62c8" },
  shop:     { label: "shop",     color: "#2f8a6c" },
  outdoors: { label: "outdoors", color: "#7d9a3c" },
  sights:   { label: "see & do", color: "#d0682e" },
  photo:    { label: "photo",    color: "#c8a036" },
};
// trust tiers, roughly highest → lowest (from the taste profile)
const SOURCES = {
  chef:        "chef rec",
  michelin:    "michelin",
  reddit:      "reddit",
  eater:       "eater",
  infatuation: "infatuation",
  beli:        "beli",
  press:       "local press",
  friend:      "friend",
  google:      "google maps",
  me:          "my find",
  other:       "other",
};
const TAGS = ["local haunt", "hole in the wall", "chef rec", "bib gourmand", "reddit approved", "vibey", "splurge",
  "breakfast / am", "lunch only", "late night", "counter only", "solo bar seat", "toddler ok", "outdoor seating",
  "walk-in only", "cash only", "date night", "skip if with family"];
const PRICES = ["", "$", "$$", "$$$", "$$$$"];
const MODEL = "claude-opus-5-5";

/* ───────────────────────── storage ───────────────────────── */
const KEY = "fieldguide.v1";
let db = load();
function load() {
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && Array.isArray(d.places)) return d; } catch (e) {}
  return { places: [], settings: {} };
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast("couldn't save — browser storage is full or blocked. back up from the ··· menu."); }
}
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const setting = k => (db.settings || {})[k] || "";
function apiKey() { try { return localStorage.getItem("fieldguide.key") || ""; } catch (e) { return ""; } }

/* ───────────────────────── helpers ───────────────────────── */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, "and")
  .replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
function miles(a, b) {
  const R = 3958.8, toR = x => x * Math.PI / 180;
  const dLat = toR(b.lat - a.lat), dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtMi = m => m < 0.1 ? "here" : m < 10 ? m.toFixed(1) + " mi" : Math.round(m) + " mi";
const monthYr = iso => { const d = new Date(iso); return d.toLocaleString("en", { month: "short" }).toLowerCase() + " '" + String(d.getFullYear()).slice(2); };
let toastT;
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 3200); }
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function sourceKind(text) {
  const t = text.toLowerCase();
  if (/reddit\.com|\bu\/|\br\/[a-z]/.test(t)) return "reddit";
  if (/eater\.com/.test(t)) return "eater";
  if (/theinfatuation\.com/.test(t)) return "infatuation";
  if (/beliapp|\bbeli\b/.test(t)) return "beli";
  if (/guide\.michelin|michelin/.test(t)) return "michelin";
  if (/instagram\.com/.test(t)) return "chef";
  return "";
}
function gmapsUrl(p) {
  if (p.gmaps) return p.gmaps;
  const q = [p.name, p.address || p.hood, p.city].filter(Boolean).join(", ");
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
}

/* ───────────────────────── geocoding (Photon / OpenStreetMap, free) ───────────────────────── */
const PHOTON = "https://photon.komoot.io/api/";
const cityCache = {};
const timed = (url, ms = 7000, opts = {}) => { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); return fetch(url, { ...opts, signal: c.signal }).finally(() => clearTimeout(t)); };
let photonDownUntil = 0, nomLast = 0;
/** Place search. Photon first (fast, typo-tolerant); if it's down, OpenStreetMap's Nominatim (max 1 request/second). */
async function photon(q, near, limit = 5) {
  if (Date.now() > photonDownUntil) {
    try { return await photonOnly(q, near, limit); }
    catch (e) { photonDownUntil = Date.now() + 5 * 60 * 1000; }
  }
  return nominatim(q, near, limit);
}
async function nominatim(q, near, limit) {
  const wait = nomLast + 1100 - Date.now(); nomLast = Math.max(Date.now(), nomLast + 1100);
  if (wait > 0) await sleep(wait);
  const u = new URL("https://nominatim.openstreetmap.org/search");
  u.searchParams.set("q", q); u.searchParams.set("format", "jsonv2"); u.searchParams.set("addressdetails", "1"); u.searchParams.set("limit", limit);
  if (near) u.searchParams.set("viewbox", [near.lng - .6, near.lat + .45, near.lng + .6, near.lat - .45].join(","));
  const r = await timed(u, 9000);
  if (!r.ok) throw new Error("place lookup failed (" + r.status + ")");
  return (await r.json()).map(x => {
    const a = x.address || {};
    return { name: x.name || "", lat: +x.lat, lng: +x.lon, address: [a.house_number, a.road].filter(Boolean).join(" "),
      hood: a.neighbourhood || a.suburb || a.quarter || "", city: a.city || a.town || a.village || a.county || "",
      country: a.country || "", kind: x.type || "", key: x.category || "" };
  });
}
async function photonOnly(q, near, limit) {
  const u = new URL(PHOTON);
  u.searchParams.set("q", q); u.searchParams.set("limit", limit); u.searchParams.set("lang", "en");
  if (near) { u.searchParams.set("lat", near.lat); u.searchParams.set("lon", near.lng); }
  const r = await timed(u);
  if (!r.ok) throw new Error("place lookup failed (" + r.status + ")");
  return (await r.json()).features.map(f => {
    const p = f.properties;
    return {
      name: p.name || "", lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0],
      address: [p.housenumber, p.street].filter(Boolean).join(" "),
      hood: p.district || p.locality || "", city: p.city || p.town || p.village || p.county || "",
      country: p.country || "", kind: p.osm_value || "", key: p.osm_key || "",
    };
  });
}
async function cityCenter(name) {
  if (!name) return null;
  const k = norm(name);
  if (cityCache[k] !== undefined) return cityCache[k];
  try {
    const r = await photon(name, null, 5);
    const hit = r.find(x => ["city", "town", "village", "municipality", "borough", "suburb"].includes(x.kind)) || r[0];
    cityCache[k] = hit ? { lat: hit.lat, lng: hit.lng, name: hit.name } : null;
  } catch (e) { cityCache[k] = null; }
  return cityCache[k];
}
function catFromOsm(kind, key) {
  if (/restaurant|fast_food|food_court|bakery|ice_cream|deli|butcher|confectionery/.test(kind)) return "food";
  if (/cafe|coffee|tea/.test(kind)) return "coffee";
  if (/bar|pub|biergarten|nightclub|wine|brewery|alcohol/.test(kind)) return "drinks";
  if (key === "shop" || /marketplace|mall/.test(kind)) return "shop";
  if (/park|garden|nature_reserve|peak|beach|trail|forest|wood|track|playground|viewpoint/.test(kind)) return kind === "viewpoint" ? "photo" : "outdoors";
  if (key === "tourism" || /museum|gallery|attraction|theatre|cinema|arts_centre|monument|memorial|castle|zoo/.test(kind)) return "sights";
  return "";
}
function nameMatch(want, got) {
  const a = norm(want), b = norm(got);
  if (!a || !b) return false;
  if (a === b || b.includes(a) || a.includes(b)) return true;
  const wa = a.split(" ").filter(w => w.length > 2), wb = new Set(b.split(" "));
  return wa.length > 0 && wa.filter(w => wb.has(w)).length / wa.length >= 0.5;
}
/** Find a real map point for a place name. Returns {lat,lng,address,hood,city,kind,key} or null. */
async function locate(place, center) {
  const tries = [];
  const city = place.city || center?.name || "";
  // a street address (when the source gives one) decides between branches of the same name
  const street = norm(place.address).replace(/^\d+\s*/, "").split(" ").filter(w => w.length > 2 && !/^(ave|avenue|st|street|rd|road|blvd|dr|drive|ln|lane|north|south|east|west)$/.test(w));
  const onStreet = r => street.length && street.some(w => norm(r.address).includes(w));
  if (place.address) tries.push([place.name, place.address, city].filter(Boolean).join(", "));
  tries.push([place.name, city].filter(Boolean).join(" "));
  if (place.neighborhood) tries.push([place.name, place.neighborhood, city].filter(Boolean).join(" "));
  let fallback = null;
  for (const q of tries) {
    const res = await photon(q, center, 8).catch(() => []);
    const ok = res.filter(r => nameMatch(place.name, r.name) && (!center || miles(center, r) < 60));
    const best = ok.find(onStreet) || (!street.length && ok[0]);
    if (best) return best;
    fallback = fallback || ok[0];
    await sleep(150);
  }
  if (fallback && !place.address) return fallback;
  if (place.address) { // fall back to the street address itself
    const res = await photon([place.address, city].filter(Boolean).join(", "), center, 3).catch(() => []);
    const hit = res.find(r => !center || miles(center, r) < 60);
    if (hit) return { ...hit, name: place.name, approx: true };
  }
  return fallback;
}
function findDupe(name, pt) {
  const n = norm(name);
  return db.places.find(p => (norm(p.name) === n || nameMatch(name, p.name) && nameMatch(p.name, name)) && (!pt || miles(p, pt) < 0.4));
}

/* ───────────────────────── Claude: pull places out of a link or pasted text ───────────────────────── */
const SCHEMA = {
  type: "object", additionalProperties: false, required: ["source_title", "problem", "places"],
  properties: {
    source_title: { type: "string", description: "short title of what was read, e.g. 'Eater: 38 essential Chicago restaurants'" },
    problem: { type: "string", description: "empty unless the page couldn't be read or had no places" },
    places: {
      type: "array",
      items: {
        type: "object", additionalProperties: false,
        required: ["name", "category", "subtype", "neighborhood", "city", "address", "price", "tags", "why", "recommended_by"],
        properties: {
          name: { type: "string" },
          category: { type: "string", enum: Object.keys(CATS) },
          subtype: { type: "string", description: "cuisine or kind, 2-3 words, e.g. 'regional mexican', 'record shop', 'running trail'" },
          neighborhood: { type: "string" }, city: { type: "string" },
          address: { type: "string", description: "street address if the source gives one, else empty" },
          price: { type: "string", enum: PRICES },
          tags: { type: "array", items: { type: "string", enum: TAGS } },
          why: { type: "string", description: "why it's recommended or what to order, paraphrased in your own words, max 20 words" },
          recommended_by: { type: "string", description: "the specific person/account recommending it, if named; else empty" },
        },
      },
    },
  },
};
const SYSTEM = `You extract real, visitable places from travel and food content (articles, guides, Reddit threads, Instagram captions, lists, messages) for a personal map app.

Rules:
- Only include specific named places someone could visit: restaurants, cafes, bars, shops, parks, trails, viewpoints, museums, etc. Skip chains unless clearly recommended, and skip places only mentioned negatively.
- In a Reddit thread, include places that are recommended by more than one person or strongly praised; skip one-off joke answers.
- Keep names exactly as written by the venue (no "Restaurant" suffix added).
- "why": paraphrase briefly in your own words; do not copy sentences from the source.
- Only use tags that clearly apply from the evidence. "chef rec" when a chef/industry person recommends it; "bib gourmand" only if stated; "reddit approved" for well-upvoted Reddit picks.
- If a city hint is given, assume places are there unless the content says otherwise.
- If a URL can't be fetched or has no places, return an empty list and explain in "problem".`;

async function claude(body) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey(),
      "anthropic-version": "2026-10-21",
      "anthropic-dangerous-direct-browser-access": "true",
      ...(body.fallbacks ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = data?.error?.message || ("HTTP " + r.status);
    const err = new Error(r.status === 401 ? "the Claude key was rejected — check it in settings" :
      r.status === 429 ? "Claude is rate-limiting this key — wait a minute and try again" :
      r.status === 400 && /credit/i.test(msg) ? "the Claude account is out of credit" : msg);
    err.status = r.status; throw err;
  }
  return data;
}
async function extractPlaces(input, cityHint) {
  const urls = input.match(/https?:\/\/[^\s<>"']+/g) || [];
  const textPart = input.replace(/https?:\/\/[^\s<>"']+/g, "").trim();
  const userText = [
    cityHint ? `City hint: ${cityHint}` : "",
    urls.length ? `Read these link(s) with web_fetch and extract the places:\n${urls.join("\n")}` : "",
    textPart ? `Content:\n"""\n${textPart.slice(0, 120000)}\n"""` : "",
  ].filter(Boolean).join("\n\n");
  const base = {
    model: MODEL, max_tokens: 16000, system: SYSTEM,
    fallbacks: "default", // re-runs on a fallback model if a safety classifier declines
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    ...(urls.length ? { tools: [{ type: "web_fetch_20260209", name: "web_fetch", max_uses: Math.min(5, urls.length + 2) }] } : {}),
  };
  let messages = [{ role: "user", content: userText }], res, body = base;
  for (let turn = 0; turn < 5; turn++) {
    try { res = await claude({ ...body, messages }); }
    catch (e) {
      if (e.status === 400 && body.fallbacks) { body = { ...body }; delete body.fallbacks; turn--; continue; } // account without the beta
      throw e;
    }
    if (res.stop_reason === "pause_turn") { messages = [messages[0], { role: "assistant", content: res.content }]; continue; }
    break;
  }
  if (res.stop_reason === "refusal") throw new Error("Claude declined to read this one");
  if (res.stop_reason === "max_tokens") throw new Error("that was too long to finish — try pasting a smaller part");
  const text = res.content.filter(b => b.type === "text").map(b => b.text).join("").trim();
  try { return JSON.parse(text); }
  catch (e) { const m = text.match(/\{[\s\S]*\}/); if (m) return JSON.parse(m[0]); throw new Error("couldn't read Claude's answer — try again"); }
}

/* ───────────────────────── state & filters ───────────────────────── */
const ui = { city: "", mode: "city", cats: new Set(), srcs: new Set(), with: "any", q: "", sel: null, me: null };
function cities() {
  const c = {};
  db.places.forEach(p => { const k = p.city || "elsewhere"; c[k] = (c[k] || 0) + 1; });
  return Object.entries(c).sort((a, b) => b[1] - a[1]);
}
function passes(p) {
  if (ui.mode === "city" && ui.city && (p.city || "elsewhere") !== ui.city) return false;
  if (ui.mode === "todo" && p.visited) return false;
  if (ui.cats.size && !ui.cats.has(p.cat)) return false;
  if (ui.srcs.size && !p.sources.some(s => ui.srcs.has(s.type))) return false;
  if (ui.with === "family" && p.tags.includes("skip if with family")) return false;
  if (ui.q) {
    const hay = norm([p.name, p.sub, p.hood, p.city, p.note, p.tags.join(" "), p.sources.map(s => s.label + " " + (s.who || "") + " " + (s.why || "")).join(" ")].join(" "));
    if (!norm(ui.q).split(" ").every(w => hay.includes(w))) return false;
  }
  return true;
}
const BOOST = { solo: ["solo bar seat", "counter only", "late night"], family: ["toddler ok", "outdoor seating", "breakfast / am"], friends: ["vibey", "splurge", "date night", "late night"] };
const TRUST = Object.keys(SOURCES);
function score(p) {
  let s = 0;
  (BOOST[ui.with] || []).forEach(t => { if (p.tags.includes(t)) s -= 10; });
  s += Math.min(...p.sources.map(x => TRUST.indexOf(x.type)).concat(99)) / 10 - p.sources.length; // more + better sources first
  return s;
}
function visible() {
  const list = db.places.filter(passes);
  if (ui.mode === "near" && ui.me) list.sort((a, b) => miles(ui.me, a) - miles(ui.me, b));
  else list.sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
  return list;
}

/* ───────────────────────── sidebar ───────────────────────── */
function renderCity() {
  const cs = cities();
  if (ui.city && !cs.some(([c]) => c === ui.city)) ui.city = "";
  $("city").innerHTML = `<option value="">everywhere</option>` + cs.map(([c, n]) => `<option value="${esc(c)}" ${c === ui.city ? "selected" : ""}>${esc(c)} (${n})</option>`).join("");
  const here = db.places.filter(p => !ui.city || (p.city || "elsewhere") === ui.city);
  const unv = here.filter(p => !p.visited).length;
  $("meta").textContent = here.length ? `${here.length} saves · ${unv} not yet visited` : "";
}
function renderFilters() {
  const usedSrc = new Set(db.places.flatMap(p => p.sources.map(s => s.type)));
  $("filters").innerHTML =
    Object.entries(CATS).map(([k, c]) => `<button class="chip ${ui.cats.has(k) ? "on" : ""}" data-cat="${k}"><i style="background:${c.color}"></i>${c.label}</button>`).join("") +
    [...usedSrc].sort((a, b) => TRUST.indexOf(a) - TRUST.indexOf(b)).map(k => `<button class="chip ${ui.srcs.has(k) ? "on" : ""}" data-src="${k}">${SOURCES[k] || k}</button>`).join("") +
    `<select class="with" id="with" title="who you're with">
      ${[["any", "with anyone"], ["solo", "solo / work"], ["family", "with family"], ["friends", "friends / date"]].map(([v, l]) => `<option value="${v}" ${ui.with === v ? "selected" : ""}>${l}</option>`).join("")}
    </select>`;
}
function srcBadges(p, max = 3) {
  const seen = new Set();
  return p.sources.filter(s => !seen.has(s.type) && seen.add(s.type)).slice(0, max)
    .map(s => `<span class="src s-${s.type}">${esc(SOURCES[s.type] || s.type)}</span>`).join("");
}
function renderList() {
  const items = visible();
  const box = $("list");
  if (!db.places.length) {
    box.innerHTML = `<div class="empty"><b>nothing saved yet</b>Tap <b style="display:inline;font:inherit;color:var(--cream)">import</b> and paste an Eater or Infatuation link, a Reddit thread or an Instagram caption. Or bring in your Google Maps lists from the ··· menu.</div>`;
    return;
  }
  if (!items.length) { box.innerHTML = `<div class="empty">nothing matches these filters.</div>`; return; }
  let html = "", lastSec = "";
  const sec = p => {
    if (ui.mode !== "near" || !ui.me) return "";
    const d = miles(ui.me, p);
    return d < 0.5 ? "within a short walk" : d < 2 ? "under 2 miles" : d < 10 ? "under 10 miles" : "further afield";
  };
  for (const p of items) {
    const s = sec(p);
    if (s && s !== lastSec) { html += `<div class="sec">${s}</div>`; lastSec = s; }
    html += `<div class="row ${p.id === ui.sel ? "on" : ""} ${p.visited ? "been" : ""}" data-id="${p.id}">
      <div class="dot" style="background:${CATS[p.cat]?.color || "#888"}"></div>
      <div class="info"><div class="n">${esc(p.name)}</div>
        <div class="s">${esc([p.sub, p.price, ui.mode === "city" && ui.city ? p.hood : (p.hood || p.city)].filter(Boolean).join(" · "))} ${srcBadges(p, 2)}</div></div>
      ${ui.me ? `<div class="km">${fmtMi(miles(ui.me, p))}</div>` : ""}
    </div>`;
  }
  box.innerHTML = html;
}
function render() { renderCity(); renderFilters(); renderList(); refreshMap(); if (ui.sel) renderDetail(); }

/* ───────────────────────── detail panel ───────────────────────── */
function select(id, fly = true) {
  ui.sel = id;
  const p = db.places.find(x => x.id === id);
  $("shell").classList.toggle("nodetail", !p);
  if (!p) { refreshMap(); renderList(); return; }
  renderDetail(); renderList(); refreshMap();
  if (fly) map.easeTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 14), duration: 600, padding: phone() ? { bottom: innerHeight * .45 } : 0 });
  setTimeout(() => map.resize(), 30);
}
const phone = () => matchMedia("(max-width: 860px)").matches;
function renderDetail() {
  const p = db.places.find(x => x.id === ui.sel);
  if (!p) return;
  const near = db.places.filter(x => x.id !== p.id).map(x => [x, miles(p, x)]).filter(([, d]) => d < 1.5).sort((a, b) => a[1] - b[1]).slice(0, 3);
  $("detail").innerHTML = `
    <div class="d-hero" id="dHero"><div class="mark"></div><div class="gphotos" id="gPhotos"></div><button class="x" id="dClose" aria-label="close">×</button>
      <div class="badge"><span class="tagbox" style="color:${CATS[p.cat]?.color}">${esc(CATS[p.cat]?.label || p.cat)}${p.sub ? " · " + esc(p.sub) : ""}${p.price ? " · " + esc(p.price) : ""}</span>
      ${p.visited ? `<span class="tagbox been">visited ${monthYr(p.visited)}</span>` : ""}</div></div>
    <div class="d-body">
      <div class="d-name">${esc(p.name)}</div>
      <div class="d-where">${esc([p.address, p.hood, p.city].filter(Boolean).join(" · "))}${ui.me ? " · " + fmtMi(miles(ui.me, p)) : ""}${p.approx ? ` <span class="warn">· pin is approximate</span>` : ""}</div>
      <div class="ginfo" id="gInfo"></div>
      <div class="tags" id="dTags">${TAGS.map(t => `<span class="tg ${p.tags.includes(t) ? "on" : ""}" data-tag="${esc(t)}">${esc(t)}</span>`).join("")}</div>
      <button class="linkish" id="editTags">edit tags</button>
      <textarea class="note" id="dNote" placeholder="your note — what to order, when to go…">${esc(p.note || "")}</textarea>
      <div id="gReviews"></div>
      <div class="h">why it's on the list</div>
      ${p.sources.map(s => `<div class="srcrow"><span class="src s-${s.type}">${esc(SOURCES[s.type] || s.type)}</span>
        <span class="who">${esc([s.who, s.label].filter(Boolean).join(" · "))}</span>
        ${s.url ? ` <a class="linkish" href="${esc(s.url)}" target="_blank" rel="noopener">open ↗</a>` : ""}
        ${s.why ? `<div class="why">${esc(s.why)}</div>` : ""}</div>`).join("")}
      ${near.length ? `<div class="h">nearby saves</div><div class="near">${near.map(([x, d]) => `<button data-go="${x.id}"><div class="dot" style="background:${CATS[x.cat]?.color};margin:0 0 4px"></div><div class="n">${esc(x.name)}</div><div class="t">${esc(CATS[x.cat]?.label)} · ${fmtMi(d)}</div></button>`).join("")}</div>` : ""}
      <div class="h">details</div>
      <div class="edits">
        <select id="dCat">${Object.entries(CATS).map(([k, c]) => `<option value="${k}" ${p.cat === k ? "selected" : ""}>${c.label}</option>`).join("")}</select>
        <select id="dPrice">${PRICES.map(v => `<option value="${v}" ${p.price === v ? "selected" : ""}>${v || "price ?"}</option>`).join("")}</select>
      </div>
      <p style="margin-top:14px"><button class="linkish" id="dDelete">remove from my field guide</button></p>
    </div>
    <div class="d-actions">
      <a class="btn green" href="${esc(gmapsUrl(p))}" target="_blank" rel="noopener" style="text-decoration:none">open in google maps →</a>
      ${p.beli ? `<div class="two"><a class="btn beli" href="${esc(p.beli)}" target="_blank" rel="noopener">open in beli ↗</a><button class="btn" id="dBeli">change beli link</button></div>`
        : `<button class="btn" id="dBeli">+ add beli link</button>`}
      <div class="two"><button class="btn" id="dVisited">${p.visited ? "not visited" : "mark visited"}</button><button class="btn" id="dSearch">search the web</button></div>
    </div>`;
  const D = $("detail");
  $("dClose").onclick = () => select(null);
  $("editTags").onclick = () => { $("dTags").classList.toggle("edit"); $("editTags").textContent = $("dTags").classList.contains("edit") ? "done" : "edit tags"; };
  $("dTags").onclick = e => {
    const t = e.target.dataset.tag; if (!t || !$("dTags").classList.contains("edit")) return;
    p.tags = p.tags.includes(t) ? p.tags.filter(x => x !== t) : [...p.tags, t];
    e.target.classList.toggle("on"); save(); renderList();
  };
  $("dNote").oninput = e => { p.note = e.target.value; save(); };
  $("dCat").onchange = e => { p.cat = e.target.value; save(); render(); };
  $("dPrice").onchange = e => { p.price = e.target.value; save(); renderList(); };
  $("dVisited").onclick = () => { p.visited = p.visited ? null : new Date().toISOString(); save(); render(); toast(p.visited ? "stamped as visited" : "marked as not visited"); };
  $("dSearch").onclick = () => open("https://www.google.com/search?q=" + encodeURIComponent([p.name, p.city].filter(Boolean).join(" ")), "_blank", "noopener");
  $("dDelete").onclick = () => { if (confirm(`Remove ${p.name}? This can't be undone (unless you have a backup).`)) { db.places = db.places.filter(x => x.id !== p.id); save(); select(null); render(); } };
  D.querySelectorAll("[data-go]").forEach(b => b.onclick = () => select(b.dataset.go));
  $("dBeli").onclick = () => {
    const v = prompt("Paste the Beli link for " + p.name + " (in Beli: open the restaurant → share → copy link).", p.beli || "");
    if (v === null) return;
    const u = v.trim();
    if (u && !/^https:\/\/[^\s]*beli[^\s]*$/i.test(u)) { toast("that doesn't look like a Beli link"); return; }
    p.beli = u; save(); renderDetail(); toast(u ? "beli link saved" : "beli link removed");
  };
  loadGoogle(p);
}

/* ───────────────────────── google photos, rating & hours (Places API, user's own key) ───────────────────────── */
const gKey = () => { try { return localStorage.getItem("fieldguide.gkey") || ""; } catch (e) { return ""; } };
const gCache = {};
async function gFetch(url, opts, mask) {
  const r = await timed(url, 9000, { ...opts, headers: { "Content-Type": "application/json", "X-Goog-Api-Key": gKey(), "X-Goog-FieldMask": mask, ...(opts.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = d?.error?.message || ("HTTP " + r.status);
    throw new Error(r.status === 403 || r.status === 400 && /key/i.test(m) ? "Google key not accepted — check Places API (New) is enabled and the key allows this site" : m);
  }
  return d;
}
async function googleDetails(p) {
  if (gCache[p.id]) return gCache[p.id];
  if (!p.gid) { // find Google's id for this place once (the cheapest lookup), then remember it
    const d = await gFetch("https://places.googleapis.com/v1/places:searchText", { method: "POST", body: JSON.stringify({
      textQuery: [p.name, p.address, p.city].filter(Boolean).join(", "), pageSize: 1, languageCode: "en",
      locationBias: { circle: { center: { latitude: p.lat, longitude: p.lng }, radius: 500 } } }) }, "places.id");
    if (!d.places?.length) return null;
    p.gid = d.places[0].id; save();
  }
  const d = await gFetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(p.gid)}?languageCode=en`, {},
    "photos,reviews,rating,userRatingCount,currentOpeningHours.openNow,regularOpeningHours.weekdayDescriptions,websiteUri,googleMapsUri");
  return (gCache[p.id] = d);
}
async function loadGoogle(p) {
  const box = $("gInfo"); if (!box) return;
  if (!gKey()) { box.innerHTML = `<button class="linkish" id="gSetup">show google photos, rating &amp; hours →</button>`; $("gSetup").onclick = openSettings; return; }
  box.innerHTML = `<span class="spin"></span><span class="lab">google</span>`;
  let d;
  try { d = await googleDetails(p); }
  catch (e) { if (ui.sel === p.id && $("gInfo")) $("gInfo").innerHTML = `<span class="warn">${esc(e.message)}</span>`; return; }
  if (ui.sel !== p.id || !$("gInfo")) return;
  if (!d) { $("gInfo").innerHTML = `<span class="lab">not found on google maps</span>`; return; }
  const open = d.currentOpeningHours?.openNow;
  const hours = d.regularOpeningHours?.weekdayDescriptions || [];
  $("gInfo").innerHTML = [
    d.rating ? `<span class="star">★ ${d.rating.toFixed(1)}</span> <span class="lab">(${(d.userRatingCount || 0).toLocaleString()})</span>` : "",
    open === true ? `<span class="ok">open now</span>` : open === false ? `<span class="bad">closed now</span>` : "",
    hours.length ? `<button class="linkish" id="gHours">hours</button>` : "",
    d.websiteUri ? `<a class="linkish" href="${esc(d.websiteUri)}" target="_blank" rel="noopener">website ↗</a>` : "",
  ].filter(Boolean).join(" · ") + (hours.length ? `<div class="hours" id="gHoursList" hidden>${hours.map(esc).join("<br>")}</div>` : "");
  if ($("gHours")) $("gHours").onclick = () => $("gHoursList").hidden = !$("gHoursList").hidden;
  if (d.googleMapsUri && !p.gmaps) { p.gmaps = d.googleMapsUri; save(); }
  // photos: 3 at first (each one shown is billed), 3 more per tap, up to 9
  const all = d.photos || [];
  let shown = 0;
  const fig = x => {
    const a = (x.authorAttributions || [])[0] || {};
    return `<figure><img alt="" src="https://places.googleapis.com/v1/${esc(x.name)}/media?maxHeightPx=420&maxWidthPx=640&key=${encodeURIComponent(gKey())}">
      <figcaption>${a.uri ? `<a href="${esc(a.uri)}" target="_blank" rel="noopener">${esc(a.displayName || "")}</a>` : esc(a.displayName || "")} · Google Maps</figcaption></figure>`;
  };
  const more = () => {
    const next = all.slice(shown, Math.min(shown + 3, 9)); shown += next.length;
    $("gPhotos").querySelector(".morephotos")?.remove();
    $("gPhotos").insertAdjacentHTML("beforeend", next.map(fig).join("") +
      (shown < Math.min(all.length, 9) ? `<button class="morephotos">more<br>photos →</button>` : ""));
    const b = $("gPhotos").querySelector(".morephotos"); if (b) b.onclick = more;
  };
  if (all.length) { $("dHero").classList.add("has-photos"); more(); }
  // reviews (Google returns up to 5)
  const rv = (d.reviews || []).filter(r => r.text?.text || r.originalText?.text);
  if (rv.length && $("gReviews")) {
    $("gReviews").innerHTML = `<div class="h">google reviews</div>` + rv.map((r, i) => {
      const a = r.authorAttribution || {}, t = (r.text || r.originalText).text;
      return `<div class="review"><div class="rh"><span class="star">${"★".repeat(Math.round(r.rating || 0))}<span class="dim">${"★".repeat(5 - Math.round(r.rating || 0))}</span></span>
        ${a.uri ? `<a href="${esc(a.uri)}" target="_blank" rel="noopener">${esc(a.displayName || "")}</a>` : esc(a.displayName || "")}
        <span class="lab">${esc(r.relativePublishTimeDescription || "")}</span></div>
        <div class="rt ${t.length > 260 ? "clip" : ""}" data-i="${i}">${esc(t)}</div></div>`;
    }).join("") + `<a class="linkish" href="${esc(d.googleMapsUri || gmapsUrl(p))}" target="_blank" rel="noopener">all reviews on Google Maps ↗</a>`;
    $("gReviews").querySelectorAll(".rt.clip").forEach(el => el.onclick = () => el.classList.remove("clip"));
  }
}

/* ───────────────────────── map ───────────────────────── */
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
const STYLES = {
  satellite: {
    version: 8, glyphs: GLYPHS,
    sources: {
      sat: { type: "raster", tileSize: 256, maxzoom: 19, tiles: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`], attribution: "Imagery © Esri, Maxar, Earthstar Geographics" },
      roads: { type: "raster", tileSize: 256, maxzoom: 19, tiles: [`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`] },
      names: { type: "raster", tileSize: 256, maxzoom: 19, tiles: [`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`] },
    },
    layers: [
      { id: "sat", type: "raster", source: "sat" },
      { id: "roads", type: "raster", source: "roads", minzoom: 10, paint: { "raster-opacity": 0.7 } },
      { id: "names", type: "raster", source: "names" },
    ],
  },
  streets: "https://tiles.openfreemap.org/styles/liberty",
};
let basemap = "satellite";
try { basemap = localStorage.getItem("fieldguide.basemap") || "satellite"; } catch (e) {}
if (!STYLES[basemap]) basemap = "satellite";
const map = new maplibregl.Map({
  container: "map", style: STYLES[basemap],
  center: [-98, 39], zoom: 3, attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
const geoCtl = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, fitBoundsOptions: { maxZoom: 14 } });
map.addControl(geoCtl, "top-right");
geoCtl.on("geolocate", e => { ui.me = { lat: e.coords.latitude, lng: e.coords.longitude }; renderList(); if (ui.sel) renderDetail(); });

function placesGeo() {
  const list = db.places.filter(passes);
  return { type: "FeatureCollection", features: list.map(p => ({
    type: "Feature", geometry: { type: "Point", coordinates: [p.lng, p.lat] },
    properties: { id: p.id, name: p.name, color: CATS[p.cat]?.color || "#888", been: p.visited ? 1 : 0, sel: p.id === ui.sel ? 1 : 0 },
  })) };
}
let mapReady = false, firstLoad = true;
function refreshMap() { if (mapReady && map.getSource("places")) map.getSource("places").setData(placesGeo()); }
// (re)draw our pins on top of whichever base map is showing
map.on("style.load", () => {
  if (basemap === "streets") for (const l of map.getStyle().layers) if (/poi/.test(l.id)) map.setLayoutProperty(l.id, "visibility", "none"); // only our pins
  map.addSource("places", { type: "geojson", data: placesGeo() });
  map.addLayer({ id: "p-halo", type: "circle", source: "places", filter: ["==", ["get", "sel"], 1],
    paint: { "circle-radius": 16, "circle-color": "rgba(255,255,255,.18)", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } });
  map.addLayer({ id: "p-dot", type: "circle", source: "places",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 4.5, 12, 7.5, 16, 10],
      "circle-color": ["get", "color"], "circle-opacity": ["case", ["==", ["get", "been"], 1], 0.6, 1],
      "circle-stroke-color": "#ffffff", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 3, 1.2, 12, 2],
    } });
  map.addLayer({ id: "p-label", type: "symbol", source: "places", minzoom: 12.5,
    layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-offset": [0, 1.25], "text-anchor": "top", "text-max-width": 9, "text-optional": true },
    paint: { "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,.85)", "text-halo-width": 1.8 } });
  mapReady = true;
  if (firstLoad) { firstLoad = false; fitAll(false); }
});
function setBasemap(b) {
  if (b === basemap) return;
  basemap = b; try { localStorage.setItem("fieldguide.basemap", b); } catch (e) {}
  mapReady = false; map.setStyle(STYLES[b], { diff: false });
  $("baseBtn").textContent = b === "satellite" ? "street map" : "satellite";
}
map.on("click", "p-dot", e => select(e.features[0].properties.id));
map.on("mouseenter", "p-dot", () => map.getCanvas().style.cursor = "pointer");
map.on("mouseleave", "p-dot", () => map.getCanvas().style.cursor = "");
function fitAll(animate = true) {
  const list = db.places.filter(passes);
  if (!list.length) return;
  if (list.length === 1) { map.jumpTo({ center: [list[0].lng, list[0].lat], zoom: 14 }); return; }
  const b = new maplibregl.LngLatBounds();
  list.forEach(p => b.extend([p.lng, p.lat]));
  map.fitBounds(b, { padding: 50, maxZoom: 15, duration: animate ? 700 : 0 });
}

/* ───────────────────────── import flow ───────────────────────── */
let found = [];
function openImport() {
  if (!apiKey()) { toast("add your Claude key first — it powers import"); openSettings(); return; }
  found = [];
  $("importBody").innerHTML = $("importBody").dataset.form || $("importBody").innerHTML;
  $("importBody").dataset.form = $("importBody").dataset.form || $("importBody").innerHTML;
  $("impSrc").innerHTML = `<option value="">detect</option>` + Object.entries(SOURCES).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
  $("impCity").value = ui.city || setting("homeCity");
  $("importMsg").textContent = "";
  $("findBtn").textContent = "find places →"; $("findBtn").disabled = false; $("findBtn").onclick = runImport;
  $("importDlg").showModal();
  $("paste").focus();
}
async function runImport() {
  const input = $("paste").value.trim();
  if (!input) { $("importMsg").textContent = "paste a link or some text first"; return; }
  const cityHint = $("impCity").value.trim(), who = $("impWho").value.trim();
  const type = $("impSrc").value || sourceKind(input + " " + who) || "other";
  const url = (input.match(/https?:\/\/[^\s<>"']+/) || [""])[0];
  $("findBtn").disabled = true;
  $("importMsg").innerHTML = `<span class="spin"></span>reading${url ? " the page" : ""} with Claude… (10–60 s)`;
  let out;
  try { out = await extractPlaces(input, cityHint); }
  catch (e) { $("importMsg").innerHTML = `<span class="bad">${esc(e.message)}</span>`; $("findBtn").disabled = false; return; }
  if (!out.places?.length) {
    $("importMsg").innerHTML = `<span class="warn">${esc(out.problem || "no places found")}${url && /reddit|instagram/.test(url) ? " — copy the text itself and paste it instead" : ""}</span>`;
    $("findBtn").disabled = false; return;
  }
  const center = await cityCenter(cityHint || out.places[0].city);
  found = out.places.map(p => ({ ...p, pick: true, status: "finding", source: { type, label: out.source_title || "", url, who: p.recommended_by || who, why: p.why, added: new Date().toISOString() } }));
  drawFound(out.source_title);
  for (let i = 0; i < found.length; i++) {
    $("importMsg").innerHTML = `<span class="spin"></span>finding ${i + 1} of ${found.length} on the map…`;
    const f = found[i];
    const c = f.city && norm(f.city) !== norm(cityHint) ? (await cityCenter(f.city)) || center : center;
    const hit = await locate(f, c);
    if (hit) {
      Object.assign(f, { lat: hit.lat, lng: hit.lng, approx: !!hit.approx, osm: hit });
      f.dupe = findDupe(f.name, hit);
      f.status = f.dupe ? "dupe" : hit.approx ? "approx" : "ok";
    } else { f.status = "missing"; f.pick = false; }
    drawFound(out.source_title);
    await sleep(120);
  }
  const ok = found.filter(f => f.status !== "missing").length;
  $("importMsg").textContent = `${ok} of ${found.length} found on the map. Untick anything you don't want.`;
  $("findBtn").disabled = false;
  $("findBtn").textContent = "save selected";
  $("findBtn").onclick = saveFound;
}
function drawFound(title) {
  const label = { finding: `<span class="spin"></span>`, ok: `<span class="ok">on the map</span>`, approx: `<span class="warn">street only</span>`,
    dupe: `<span class="ok">already saved<br><small>adds this source</small></span>`, missing: `<span class="bad">not found</span><br><button class="linkish" data-fix>find it</button>` };
  $("importBody").innerHTML = `<div class="lab" style="margin-bottom:6px">${esc(title || "found")}</div><div class="found">` + found.map((f, i) => `
    <div class="fr" data-i="${i}"><input type="checkbox" ${f.pick ? "checked" : ""} ${f.status === "missing" || f.status === "finding" ? "disabled" : ""}>
      <div><div class="n"><span class="dot" style="display:inline-block;margin:0 6px 1px 0;background:${CATS[f.category]?.color}"></span>${esc(f.name)}</div>
        <div class="s">${esc([CATS[f.category]?.label, f.subtype, f.price, f.neighborhood, f.city].filter(Boolean).join(" · "))}${f.recommended_by ? " · via " + esc(f.recommended_by) : ""}</div>
        ${f.why ? `<div class="why">${esc(f.why)}</div>` : ""}</div>
      <div class="st">${label[f.status]}</div></div>`).join("") + `</div>`;
  $("importBody").querySelectorAll(".fr").forEach(row => {
    const f = found[row.dataset.i];
    row.querySelector("input").onchange = e => f.pick = e.target.checked;
    const fix = row.querySelector("[data-fix]");
    if (fix) fix.onclick = () => openAdd(`${f.name} ${f.city || ""}`.trim(), hit => {
      Object.assign(f, { lat: hit.lat, lng: hit.lng, osm: hit, status: "ok", pick: true });
      f.dupe = findDupe(f.name, hit); if (f.dupe) f.status = "dupe";
      $("importDlg").showModal(); drawFound(title);
    });
  });
}
function saveFound() {
  let added = 0, merged = 0;
  for (const f of found.filter(f => f.pick && f.lat != null)) {
    if (f.dupe) {
      const p = f.dupe;
      if (!p.sources.some(s => s.url && s.url === f.source.url && s.label === f.source.label)) p.sources.push(f.source);
      p.tags = [...new Set([...p.tags, ...f.tags])];
      merged++;
    } else {
      db.places.push({
        id: uid(), name: f.name, cat: f.category || catFromOsm(f.osm?.kind, f.osm?.key) || "food", sub: f.subtype || "",
        lat: f.lat, lng: f.lng, approx: !!f.approx, address: f.address || f.osm?.address || "",
        hood: f.neighborhood || f.osm?.hood || "", city: f.city || f.osm?.city || "", price: f.price || "",
        tags: f.tags || [], note: "", sources: [f.source], visited: null, created: new Date().toISOString(),
      });
      added++;
    }
  }
  save(); $("importDlg").close();
  const c = found.find(f => f.pick)?.city;
  if (c && ui.mode === "city") ui.city = cities().find(([x]) => norm(x) === norm(c))?.[0] || ui.city;
  render(); fitAll();
  toast(`${added} new place${added === 1 ? "" : "s"} saved${merged ? ` · ${merged} already saved got the new source` : ""}`);
}

/* ───────────────────────── add one place ───────────────────────── */
let addCb = null, addT;
function openAdd(prefill = "", cb = null) {
  addCb = cb;
  $("addQ").value = prefill; $("addResults").innerHTML = "";
  if ($("importDlg").open) $("importDlg").close();
  $("addDlg").showModal(); $("addQ").focus();
  if (prefill) searchAdd();
}
async function searchAdd() {
  const q = $("addQ").value.trim();
  if (q.length < 3) { $("addResults").innerHTML = ""; return; }
  $("addResults").innerHTML = `<p class="hint"><span class="spin"></span>searching…</p>`;
  const near = ui.me || (map.getZoom() > 8 ? { lat: map.getCenter().lat, lng: map.getCenter().lng } : null);
  const res = await photon(q, near, 8).catch(() => []);
  $("addResults").innerHTML = res.length ? res.map((r, i) => `<button data-i="${i}">${esc(r.name || r.address)}<small>${esc([r.kind.replace(/_/g, " "), r.address, r.hood, r.city, r.country].filter(Boolean).join(" · "))}</small></button>`).join("")
    : `<p class="hint">nothing found — try adding the city or street.</p>`;
  $("addResults").querySelectorAll("button").forEach(b => b.onclick = () => {
    const r = res[b.dataset.i];
    $("addDlg").close();
    if (addCb) { const cb = addCb; addCb = null; cb(r); return; }
    const dupe = findDupe(r.name, r);
    if (dupe) { select(dupe.id); toast("already in your field guide"); return; }
    const p = { id: uid(), name: r.name || r.address, cat: catFromOsm(r.kind, r.key) || "food", sub: r.kind && r.kind !== "yes" ? r.kind.replace(/_/g, " ") : "",
      lat: r.lat, lng: r.lng, address: r.address, hood: r.hood, city: r.city, price: "", tags: [], note: "",
      sources: [{ type: "me", label: "added by hand", added: new Date().toISOString() }], visited: null, created: new Date().toISOString() };
    db.places.push(p); save(); render(); select(p.id); toast("saved — set the category and add a note");
  });
}

/* ───────────────────────── google takeout ───────────────────────── */
function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
function coordsFromUrl(u) {
  let m = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&](?:q|query)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || u.match(/\/search\/(-?\d+\.\d+),\+?(-?\d+\.\d+)/);
  return m ? { lat: +m[1], lng: +m[2] } : null;
}
async function runTakeout() {
  const files = [...$("takeoutFiles").files];
  if (!files.length) { $("takeoutMsg").textContent = "choose a file first"; return; }
  const city = $("takeoutCity").value.trim();
  const center = await cityCenter(city);
  const items = [];
  for (const f of files) {
    const text = await f.text();
    const list = f.name.replace(/\.(csv|json)$/i, "");
    if (/\.json$/i.test(f.name)) {
      let j; try { j = JSON.parse(text); } catch (e) { continue; }
      for (const ft of j.features || []) {
        const pr = ft.properties || {}, loc = pr.location || {};
        const [lng, lat] = ft.geometry?.coordinates || [0, 0];
        items.push({ name: loc.name || pr.Title || pr.name || "", address: loc.address || "", note: pr.Comment || "", url: pr.google_maps_url || pr["Google Maps URL"] || "",
          pt: lat || lng ? { lat, lng } : null, list });
      }
    } else {
      const rows = parseCSV(text); const head = (rows.shift() || []).map(h => h.trim().toLowerCase());
      const col = n => head.indexOf(n);
      for (const r of rows) {
        const name = (r[col("title")] || "").trim(); if (!name) continue;
        const url = r[col("url")] || "";
        items.push({ name, note: [r[col("note")], r[col("comment")]].filter(Boolean).join(" — "), url, pt: coordsFromUrl(url), list });
      }
    }
  }
  if (!items.length) { $("takeoutMsg").textContent = "no places found in those files"; return; }
  $("takeoutGo").disabled = true;
  await importGoogleItems(items, city, center);
  $("takeoutGo").disabled = false;
}
// a best guess from the name, for when the map data doesn't say what kind of place it is
function catFromName(name, list) {
  const n = norm(name);
  if (/\b(coffee|cafe|caffe|espresso|roaster|roasters|roastery|kissa|tea)\b/.test(n)) return "coffee";
  if (/\b(bar|brewery|brewing|tavern|pub|taproom|wine|cocktail|cocktails|lounge|saloon|distillery|cantina|izakaya bar|speakeasy)\b/.test(n)) return "drinks";
  if (/\b(park|trail|preserve|forest|beach|lake|falls|state park|national park|garden|gardens)\b/.test(n)) return "outdoors";
  if (/\b(museum|gallery|theater|theatre|cathedral|church|temple|shrine|castle|tower)\b/.test(n)) return "sights";
  if (/\b(records|books|bookstore|shop|store|market|supply|vintage|boutique|goods)\b/.test(n)) return "shop";
  return /food|eat|restaurant/i.test(list || "") ? "food" : "";
}
function cityFromAddress(a) {
  const parts = String(a || "").split(",").map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return "";
  const clean = s => (s || "").split(/\s+/).filter(w => !/\d/.test(w)).join(" ").trim();
  // US/Canada style "…, Chicago, IL 60618": city is just before the state + zip
  if (/^[A-Z]{2}(\s+[\dA-Z][\dA-Z -]{2,9})?$/.test(parts[parts.length - 1])) return clean(parts[parts.length - 2]);
  // elsewhere the last part is the country; take the part before it, skipping state abbreviations like "CDMX"
  let c = clean(parts[parts.length - 2]);
  if ((/^[A-Z]{2,5}\.?$/.test(c) || !c) && parts.length > 3) c = clean(parts[parts.length - 3]);
  return c;
}
const streetOf = a => { const p = String(a || "").split(",").map(s => s.trim()); return p.length > 2 ? p[0] : String(a || ""); };
/** items: [{name, address, note, url, pt:{lat,lng}|null, list, saved}] — from Takeout or straight from Google Maps */
async function importGoogleItems(items, city, center) {
  let added = 0, merged = 0, done = 0; const missing = [];
  const one = async it => {
    let hit = null;
    if (it.pt) { // Google already gave the exact point and address — no lookup needed
      hit = { lat: it.pt.lat, lng: it.pt.lng, name: it.name, address: streetOf(it.address), kind: "", key: "", city: cityFromAddress(it.address), hood: "" };
    } else {
      hit = await locate({ name: it.name, address: it.address, city }, center);
    }
    done++;
    $("takeoutMsg").innerHTML = `<span class="spin"></span>${done} / ${items.length}: ${esc(it.name)}`;
    if (!hit) { missing.push(it.name); return; }
    const src = { type: "google", label: "google maps list: " + it.list, url: it.url, added: it.saved || new Date().toISOString() };
    const dupe = findDupe(it.name, hit);
    if (dupe) {
      if (!dupe.sources.some(s => s.label === src.label)) dupe.sources.push(src);
      if (it.note && !(dupe.note || "").includes(it.note)) dupe.note = [dupe.note, it.note].filter(Boolean).join(" — ");
      merged++; return;
    }
    db.places.push({ id: uid(), name: it.name, cat: catFromOsm(hit.kind, hit.key) || catFromName(it.name, it.list) || "food",
      sub: hit.kind && hit.kind !== "yes" ? hit.kind.replace(/_/g, " ") : "",
      lat: hit.lat, lng: hit.lng, approx: !!hit.approx, address: hit.address || it.address || "", hood: hit.hood || "", city: hit.city || city, price: "",
      tags: [], note: it.note || "", sources: [src], visited: null, created: it.saved || new Date().toISOString(), gmaps: it.url || "" });
    added++;
    if (added % 25 === 0) save();
  };
  // three lookups at a time keeps it quick without hammering the free lookup service
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => { while (next < items.length) { const it = items[next++]; await one(it); if (!it.pt) await sleep(100); } }));
  save(); render(); fitAll();
  const fresh = db.places.slice(-added);
  if (fresh.length) fillFromCoords(fresh); // fix city + neighbourhood from the exact point, in the background
  $("takeoutMsg").textContent = `done: ${added} added, ${merged} already saved or in two lists, ${missing.length} not found`;
  $("takeoutLog").innerHTML = missing.length ? `<b>Not found</b> (add these by hand with + add): ${missing.map(esc).join(", ")}` : "";
  return { added, merged, missing };
}

/** City + neighbourhood from coordinates (OpenStreetMap reverse lookup, ~1 km cells, 1 request/second). */
async function fillFromCoords(places) {
  const cells = {};
  places.forEach(p => { const k = p.lat.toFixed(2) + "," + p.lng.toFixed(2); (cells[k] = cells[k] || []).push(p); });
  const keys = Object.keys(cells);
  let i = 0;
  for (const k of keys) {
    const [lat, lng] = k.split(",");
    try {
      const r = await timed(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=jsonv2&zoom=16&accept-language=en`, 9000);
      const a = (await r.json()).address || {};
      const city = a.city || a.town || a.village || a.municipality || a.hamlet || a.county || "";
      const hood = a.neighbourhood || a.suburb || a.quarter || a.city_district || "";
      cells[k].forEach(p => { if (city) p.city = city; if (!p.hood && hood && hood !== city) p.hood = hood; });
    } catch (e) {}
    if (++i % 25 === 0) { save(); toast(`tidying up cities & neighbourhoods… ${i} / ${keys.length}`); }
    await sleep(1100);
  }
  save(); render();
}

/* ───────────────────────── straight from Google Maps (handed over by an open Google Maps tab) ─────────────────────────
   Opened as …/field-guide/#from-google by a Google Maps page, which then postMessages the user's own saved lists.
   Only accepts data from https://www.google.com, and nothing is imported until the user presses "import". */
if (location.hash === "#from-google") {
  let got = null;
  addEventListener("message", e => {
    if (e.origin !== "https://www.google.com" || !e.data || e.data.type !== "fg-google-lists" || !Array.isArray(e.data.items)) return;
    try { e.source.postMessage({ type: "fg-ack" }, e.origin); } catch (err) {}
    if (got) return;
    got = e.data.items.filter(it => it && typeof it.name === "string" && it.name.trim()).map(it => ({
      name: String(it.name).slice(0, 200), address: String(it.address || "").slice(0, 300), note: String(it.note || "").slice(0, 2000),
      url: /^https:\/\/(www\.|maps\.)?google\.com\//.test(it.url || "") ? it.url : "", list: String(it.list || "google maps").slice(0, 80),
      pt: it.pt && isFinite(it.pt.lat) && isFinite(it.pt.lng) ? { lat: +it.pt.lat, lng: +it.pt.lng } : null,
      saved: it.saved && !isNaN(Date.parse(it.saved)) ? it.saved : null,
    }));
    const lists = {}; got.forEach(it => lists[it.list] = (lists[it.list] || 0) + 1);
    $("takeoutLog").innerHTML = `<b>${got.length} places</b> received from your Google Maps lists: ${Object.entries(lists).map(([l, n]) => `${esc(l)} (${n})`).join(", ")}.<br>Places in more than one list are merged.`;
    $("takeoutMsg").textContent = "ready";
    $("takeoutGo").onclick = async () => { $("takeoutGo").disabled = true; await importGoogleItems(got, "", null); history.replaceState(null, "", location.pathname); };
    if (!$("takeoutDlg").open) $("takeoutDlg").showModal();
  });
  setTimeout(() => { if (!got) { $("takeoutMsg").textContent = "waiting for Google Maps…"; $("takeoutDlg").showModal(); } }, 300);
}

/* ───────────────────────── backup / export ───────────────────────── */
function backup() {
  download(`field-guide-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: "field-guide", version: 1, ...db }, null, 1), "application/json");
}
async function restore(file) {
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.places)) throw 0;
    if (!confirm(`Load ${d.places.length} places from this backup? Places you already have are kept; matching ones are merged.`)) return;
    let n = 0;
    for (const p of d.places) { if (!db.places.some(x => x.id === p.id)) { db.places.push(p); n++; } }
    db.settings = { ...d.settings, ...db.settings };
    save(); render(); fitAll(); toast(`${n} places restored`);
  } catch (e) { toast("that file isn't a field-guide backup"); }
}
function kml() {
  const list = db.places.filter(passes);
  if (!list.length) { toast("nothing in this view to export"); return; }
  const x = s => esc(s).replace(/&#39;/g, "'");
  const byCat = {};
  list.forEach(p => (byCat[p.cat] = byCat[p.cat] || []).push(p));
  const body = Object.entries(byCat).map(([c, ps]) => `<Folder><name>${x(CATS[c]?.label || c)}</name>${ps.map(p => `
  <Placemark><name>${x(p.name)}</name><description>${x([p.sub, p.price, p.note, ...p.sources.map(s => (SOURCES[s.type] || s.type) + (s.why ? ": " + s.why : ""))].filter(Boolean).join(" — "))}</description>
  <Point><coordinates>${p.lng},${p.lat},0</coordinates></Point></Placemark>`).join("")}</Folder>`).join("\n");
  const name = "field guide — " + (ui.city || "everywhere");
  download(`${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.kml`, `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${x(name)}</name>${body}</Document></kml>`, "application/vnd.google-earth.kml+xml");
  toast("downloaded — import it at mymaps.google.com, then find it in Google Maps under Saved → Maps");
}

/* ───────────────────────── settings ───────────────────────── */
function openSettings() {
  $("keyInput").value = ""; $("keyInput").placeholder = apiKey() ? "key saved (••••" + apiKey().slice(-4) + ") — paste to replace" : "sk-ant-…";
  $("homeCity").value = setting("homeCity");
  $("gKeyInput").value = ""; $("gKeyInput").placeholder = gKey() ? "key saved (••••" + gKey().slice(-4) + ") — paste to replace" : "AIza…";
  $("settingsDlg").showModal();
}
$("saveSettings").onclick = () => {
  const k = $("keyInput").value.trim();
  if (k) { try { localStorage.setItem("fieldguide.key", k); } catch (e) {} }
  const g = $("gKeyInput").value.trim();
  if (g) { try { localStorage.setItem("fieldguide.gkey", g); } catch (e) {} if (ui.sel) renderDetail(); }
  db.settings = { ...db.settings, homeCity: $("homeCity").value.trim() }; save();
  $("settingsDlg").close(); toast(k ? "key saved on this device" : "saved");
};
$("clearKey").onclick = () => { try { localStorage.removeItem("fieldguide.key"); } catch (e) {} $("settingsDlg").close(); toast("key removed from this device"); };

/* ───────────────────────── wiring ───────────────────────── */
$("importBtn").onclick = openImport;
$("addBtn").onclick = () => openAdd();
$("addQ").oninput = () => { clearTimeout(addT); addT = setTimeout(searchAdd, 350); };
$("menuBtn").onclick = e => { e.stopPropagation(); $("menu").classList.toggle("open"); };
document.addEventListener("click", () => $("menu").classList.remove("open"));
document.querySelectorAll(".menu-list [data-act]").forEach(b => b.onclick = () => {
  const a = b.dataset.act;
  if (a === "takeout") { $("takeoutMsg").textContent = ""; $("takeoutLog").innerHTML = ""; $("takeoutCity").value = ui.city || setting("homeCity"); $("takeoutDlg").showModal(); }
  if (a === "kml") kml();
  if (a === "backup") backup();
  if (a === "settings") openSettings();
});
$("restoreFile").onchange = e => { if (e.target.files[0]) restore(e.target.files[0]); e.target.value = ""; };
$("takeoutGo").onclick = runTakeout;
document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => b.closest("dialog").close());
$("city").onchange = e => { ui.city = e.target.value; ui.mode = "city"; setTabs(); render(); fitAll(); };
$("q").oninput = e => { ui.q = e.target.value; renderList(); refreshMap(); };
function setTabs() { document.querySelectorAll(".tab").forEach(t => t.classList.toggle("on", t.dataset.mode === ui.mode)); }
$("tabs").onclick = e => {
  const m = e.target.dataset.mode; if (!m) return;
  ui.mode = m; setTabs();
  if (m === "near") { if (!ui.me) { toast("finding you…"); geoCtl.trigger(); } else map.easeTo({ center: [ui.me.lng, ui.me.lat], zoom: 14 }); }
  render();
};
$("filters").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.cat) ui.cats.has(b.dataset.cat) ? ui.cats.delete(b.dataset.cat) : ui.cats.add(b.dataset.cat);
  if (b.dataset.src) ui.srcs.has(b.dataset.src) ? ui.srcs.delete(b.dataset.src) : ui.srcs.add(b.dataset.src);
  render();
};
$("filters").onchange = e => { if (e.target.id === "with") { ui.with = e.target.value; render(); } };
$("list").onclick = e => { const r = e.target.closest(".row"); if (r) select(r.dataset.id); };
$("fitBtn").onclick = () => fitAll();
$("baseBtn").textContent = basemap === "satellite" ? "street map" : "satellite";
$("baseBtn").onclick = () => setBasemap(basemap === "satellite" ? "streets" : "satellite");
document.addEventListener("keydown", e => { if (e.key === "Escape" && ui.sel && !document.querySelector("dialog[open]")) select(null); });

render();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
