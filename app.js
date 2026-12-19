// The World Now — reads feed.json (rebuilt every ~5 min by a GitHub Action),
// shows the last 6 hours first and the rest behind it, and flags breaking stories.
"use strict";

const CATS = [
  ["near", "📍 Near me"], ["all", "All"], ["video", "📺 Videos"], ["top", "Top"], ["big", "🔥 Biggest"], ["world", "World"], ["mideast", "Middle East"], ["osint", "OSINT"],
  ["defense", "Defense"], ["biz", "Business"], ["tech", "Tech"], ["hazard", "Hazards"], ["science", "Science"], ["culture", "⚽ Sports & culture"],
];
const STOP = new Set(("about above after again against also among amid amidst around because been before being below between both could does doing down during each from further have having here into itself just more most much near only other over said says same should some such than that their them then there these they this those through under until very were what when where which while with would your will year years week weeks today first last back news live update updates latest video watch report reports breaking urgent according officials official people told january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday".split(" ")));

// A story is "breaking" when BREAK_MIN_SOURCES different established outlets report it within
// BREAK_BURST_MIN minutes of each other and that burst began under BREAK_FOR_H hours ago (the same rule as
// breaking.json) and its first established report is under BREAK_NEW_H hours old, or when an established
// outlet itself labels it "BREAKING:" (for an hour). Stories are
// grouped over BREAK_LOOKBACK_H hours, so a story that broke this morning isn't breaking again tonight.
const BREAK_MIN_SOURCES = 3;
const BREAK_BURST_MIN = 45;
const BREAK_FOR_H = 2;
const BREAK_NEW_H = 3;
const BREAK_LOOKBACK_H = 12;
const BREAK_MARKED_MIN = 60;
const PAGE_START = Date.now();

// What ↺ Reset returns to. Theme, alerts, sound, your location and your 👍/👎 ratings are personal
// settings and stay as they are.
const DEFAULTS = { cat: "near", cluster: true, density: "comfortable", links: true, auto: true, interval: 120, hours: 24 };

// "Near me" rings: your country → its neighbourhood → its wider region → everything else.
// The fetcher tags each headline with countries (item.geo); this table says which countries are near which.
// [neighbourhood, region, member countries]
const GEO_GROUPS = [
  ["Gulf", "Middle East", "KW SA AE QA BH OM IQ IR YE"],
  ["Levant, Turkey & Egypt", "Middle East", "JO LB SY IL PS TR EG CY"],
  ["North Africa", "Africa", "LY TN DZ MA SD SS"],
  ["West & Central Africa", "Africa", "NG GH SN CI ML BF NE CM CD AO"],
  ["East Africa", "Africa", "KE ET SO UG TZ RW ER DJ"],
  ["Southern Africa", "Africa", "ZA ZW ZM MZ MG"],
  ["Western Europe", "Europe", "GB IE FR DE NL BE CH AT"],
  ["Northern Europe", "Europe", "SE NO DK FI IS EE LV LT"],
  ["Southern Europe", "Europe", "ES PT IT GR MT RS HR BA XK AL"],
  ["Eastern Europe", "Europe", "PL CZ SK HU RO BG UA BY MD RU"],
  ["North America", "Americas", "US CA"],
  ["Latin America", "Americas", "MX GT HN SV NI CR PA CU HT DO JM BR AR CL CO PE VE EC BO PY UY"],
  ["South Asia", "Asia", "IN PK BD NP LK AF MV"],
  ["East Asia", "Asia", "CN HK TW JP KR KP MN"],
  ["Southeast Asia", "Asia", "SG MY ID PH TH VN MM KH LA"],
  ["Central Asia & Caucasus", "Asia", "KZ UZ TM KG TJ AZ GE AM"],
  ["Oceania", "Oceania", "AU NZ PG FJ"],
];
const GEO = {}; // code → { hood, region, hoodSet, regionSet }
for (const [hood, region, list] of GEO_GROUPS) {
  const hoodSet = new Set(list.split(" "));
  const regionSet = new Set(GEO_GROUPS.filter((g) => g[1] === region).flatMap((g) => g[2].split(" ")));
  for (const c of hoodSet) GEO[c] = { hood, region, hoodSet, regionSet };
}
const REGION_NAMES = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "region" }) : null;
const countryName = (c) => { try { return (REGION_NAMES && REGION_NAMES.of(c)) || c; } catch { return c; } };

// The reader's country from the device's time zone (no permission prompt), else the browser language.
const TZ_COUNTRY = {
  Kuwait: "KW", Riyadh: "SA", Dubai: "AE", Qatar: "QA", Bahrain: "BH", Muscat: "OM", Baghdad: "IQ", Tehran: "IR", Aden: "YE",
  Amman: "JO", Beirut: "LB", Damascus: "SY", Jerusalem: "IL", Tel_Aviv: "IL", Gaza: "PS", Hebron: "PS", Istanbul: "TR", Cairo: "EG", Nicosia: "CY", Famagusta: "CY",
  Tripoli: "LY", Tunis: "TN", Algiers: "DZ", Casablanca: "MA", El_Aaiun: "MA", Khartoum: "SD", Juba: "SS",
  Lagos: "NG", Accra: "GH", Dakar: "SN", Abidjan: "CI", Bamako: "ML", Ouagadougou: "BF", Niamey: "NE", Douala: "CM", Kinshasa: "CD", Lubumbashi: "CD", Luanda: "AO",
  Nairobi: "KE", Addis_Ababa: "ET", Mogadishu: "SO", Kampala: "UG", Dar_es_Salaam: "TZ", Kigali: "RW", Asmara: "ER", Djibouti: "DJ",
  Johannesburg: "ZA", Harare: "ZW", Lusaka: "ZM", Maputo: "MZ", Antananarivo: "MG",
  London: "GB", Dublin: "IE", Paris: "FR", Berlin: "DE", Busingen: "DE", Amsterdam: "NL", Brussels: "BE", Zurich: "CH", Vienna: "AT",
  Stockholm: "SE", Oslo: "NO", Copenhagen: "DK", Helsinki: "FI", Reykjavik: "IS", Tallinn: "EE", Riga: "LV", Vilnius: "LT",
  Madrid: "ES", Ceuta: "ES", Canary: "ES", Lisbon: "PT", Azores: "PT", Madeira: "PT", Rome: "IT", Athens: "GR", Malta: "MT", Belgrade: "RS", Zagreb: "HR", Sarajevo: "BA", Tirane: "AL",
  Warsaw: "PL", Prague: "CZ", Bratislava: "SK", Budapest: "HU", Bucharest: "RO", Sofia: "BG", Kyiv: "UA", Kiev: "UA", Simferopol: "UA", Minsk: "BY", Chisinau: "MD",
  Moscow: "RU", Kaliningrad: "RU", Samara: "RU", Volgograd: "RU", Yekaterinburg: "RU", Omsk: "RU", Novosibirsk: "RU", Krasnoyarsk: "RU", Irkutsk: "RU", Yakutsk: "RU", Vladivostok: "RU", Magadan: "RU", Kamchatka: "RU",
  Toronto: "CA", Vancouver: "CA", Edmonton: "CA", Winnipeg: "CA", Halifax: "CA", St_Johns: "CA", Regina: "CA", Moncton: "CA", Whitehorse: "CA", Montreal: "CA",
  Mexico_City: "MX", Cancun: "MX", Monterrey: "MX", Tijuana: "MX", Guatemala: "GT", Tegucigalpa: "HN", El_Salvador: "SV", Managua: "NI", Costa_Rica: "CR", Panama: "PA",
  Havana: "CU", "Port-au-Prince": "HT", Santo_Domingo: "DO", Jamaica: "JM", Sao_Paulo: "BR", Bahia: "BR", Fortaleza: "BR", Recife: "BR", Manaus: "BR", Belem: "BR",
  Buenos_Aires: "AR", Cordoba: "AR", Santiago: "CL", Bogota: "CO", Lima: "PE", Caracas: "VE", Guayaquil: "EC", La_Paz: "BO", Asuncion: "PY", Montevideo: "UY",
  Kolkata: "IN", Calcutta: "IN", Karachi: "PK", Dhaka: "BD", Kathmandu: "NP", Colombo: "LK", Kabul: "AF", Maldives: "MV",
  Shanghai: "CN", Urumqi: "CN", Hong_Kong: "HK", Taipei: "TW", Tokyo: "JP", Seoul: "KR", Pyongyang: "KP", Ulaanbaatar: "MN",
  Singapore: "SG", Kuala_Lumpur: "MY", Kuching: "MY", Jakarta: "ID", Makassar: "ID", Jayapura: "ID", Manila: "PH", Bangkok: "TH", Ho_Chi_Minh: "VN", Saigon: "VN", Yangon: "MM", Rangoon: "MM", Phnom_Penh: "KH", Vientiane: "LA",
  Almaty: "KZ", Tashkent: "UZ", Ashgabat: "TM", Bishkek: "KG", Dushanbe: "TJ", Baku: "AZ", Tbilisi: "GE", Yerevan: "AM",
  Sydney: "AU", Melbourne: "AU", Brisbane: "AU", Perth: "AU", Adelaide: "AU", Hobart: "AU", Darwin: "AU", Auckland: "NZ", Port_Moresby: "PG", Fiji: "FJ",
};
function detectCountry() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    if (/^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise|Juneau|Adak|Nome|Sitka|Indiana|Kentucky|North_Dakota|Menominee)|Pacific\/Honolulu|US\/)/.test(tz)) return "US";
    const c = TZ_COUNTRY[tz.split("/").pop()];
    if (c) return c;
  } catch { /* no Intl time zone */ }
  const lang = (navigator.language || "").split("-")[1];
  return lang && GEO[lang.toUpperCase()] ? lang.toUpperCase() : "";
}
const THEMES = ["", "light", "dark"], THEME_LABEL = { "": "◐ Auto", light: "☀ Light", dark: "☾ Dark" };

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem("twn-" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("twn-" + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

const state = {
  data: null,
  items: [], // what is on screen
  pending: null, // newer combined list waiting to be applied
  freshIds: new Set(),
  breaking: [],
  breakingIds: new Set(),
  alerted: new Set(store.get("alerted", [])),
  read: new Set(store.get("read", [])),
  auto: store.get("auto", DEFAULTS.auto),
  interval: store.get("interval", DEFAULTS.interval),
  sound: store.get("sound", false),
  alerts: store.get("alerts", false),
  cluster: store.get("cluster", DEFAULTS.cluster),
  density: store.get("density", DEFAULTS.density),
  links: store.get("links", DEFAULTS.links), // search links under each headline (new key, so the old "off" default is gone)
  // Near me became the default in Oct 2026: show it once to people whose browser remembers another tab.
  cat: store.get("seen-near", false) ? store.get("cat", DEFAULTS.cat) : (store.set("seen-near", true), store.set("cat", "near"), "near"),
  hours: store.get("hours", DEFAULTS.hours), // show headlines from the last N hours
  country: store.get("country", null) ?? detectCountry(), // "Near me" centre; "" = no location
  ratings: store.get("ratings", {}), // source name → 1 (👍) or -1 (👎); this browser only
  near: null, // near.json: Google News per-country searches
  ar: null, // ar.json: Arabic headlines (when the language setting includes Arabic)
  lang: store.get("lang", "en"), // headlines in "en", "ar" or "both"
  textSize: store.get("text-size", 1), // 1, 1.12 or 1.25 (⚙ View)
  ver: null, // last version.json
  lastFull: 0, // when the full files were last fetched
  loadedHours: 0, // 24 (feed-24h.json) or 48 (feed.json)
  sectionsOpen: new Set(), // "Near me" sections showing all their stories
  unfolded: new Set(), // "source|hour" floods opened with "+N more from …"
  actsOpen: null, // the row whose actions were opened with ⋯ (phones)
  editTerms: null, // the story whose search words are being chosen (✎)
  topHidden: store.get("top-hidden", false), // the Top stories strip folded away
  theme: store.get("theme", ""),
  source: null,
  query: "",
  panel: null,
  sel: -1,
  expanded: new Set(),
  view: [],
  timers: [],
  loading: false,
  markets: [], // markets.json quotes, each with a compiled .re
};
// "New since your last visit": when this browser last had the page open (updated as you leave it).
let visitMark = store.get("seen-at", 0);
let hiddenAt = 0;
const saveSeen = () => store.set("seen-at", Date.now());
window.addEventListener("pagehide", saveSeen);

// ---------- data ----------

// Data is fetched in sizes so an open page costs little:
//  · version.json (a few bytes): polled every couple of minutes; if nothing changed, nothing else is fetched.
//  · *-new.json (the last ~75 minutes): fetched when a new build is out, and merged in.
//  · *-start.json (the last 6 hours): shown first on opening, while the full files load behind it.
//  · the full files (feed-24h.json, or feed.json for 48 hours, near.json, ar.json): on opening, on Refresh
//    now, once an hour (so folded copies and removals stay in step), and when 48h or Arabic is switched on.
//    near.json (Google News country searches, only shown in Near me) loads when Near me is first opened.
// Version-tagged addresses (?v=…) are new for each build, so browsers and the CDN can cache them safely.
const FULL_EVERY = 60 * 60e3;

async function getJSON(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("HTTP " + res.status + " for " + url.split("?")[0]);
  return res.json();
}
const maybe = (p) => p.catch(() => null);
const tagArabic = (out) => { if (out) for (const i of out.items) i.lang = "ar"; return out; };

// New headlines from a *-new.json file on top of what's loaded; status and update time come from it.
function mergeDelta(base, delta) {
  const ids = new Set(base.items.map((i) => i.id));
  const since = Date.now() - (state.loadedHours || 24) * 3600e3 - 3600e3;
  const items = delta.items.filter((i) => !ids.has(i.id)).concat(base.items.filter((i) => Date.parse(i.published) >= since))
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  return { ...delta, items };
}

// Near me shows Google News country searches (near.json), loaded the first time it opens.
const nearNeeded = () => { if (state.cat === "near" && state.lang !== "ar" && !state.near && state.data) load(false); };

let loadAgain = false; // a load was asked for (e.g. Near me opened) while one was running
async function load(manual) {
  if (state.loading) { loadAgain = true; return; }
  state.loading = true;
  $("btn-fetch").textContent = "Refreshing…";
  try {
    const ver = await maybe(getJSON("version.json?t=" + Date.now()));
    const wantEn = state.lang !== "ar", wantAr = state.lang !== "en", want48 = state.hours > 24;
    const wantNear = wantEn && state.cat === "near";
    const full = manual || !ver || !state.data || !state.ver || Date.now() - state.lastFull > FULL_EVERY ||
      (want48 && state.loadedHours < 48) || (wantAr && !state.ar);
    const same = ver && state.ver && ver.feed === state.ver.feed && ver.near === state.ver.near && ver.ar === state.ver.ar;
    const tag = (k) => (ver && ver[k] ? "?v=" + encodeURIComponent(ver[k]) : "?t=" + Date.now());
    let changed = false;
    if (!state.data && ver && !want48 && !wantAr) {
      // Opening: the last 6 hours first (a few hundred KB), so headlines show at once.
      const [fs, ns] = await Promise.all([
        maybe(getJSON("feed-start.json" + tag("feed"))),
        wantNear ? maybe(getJSON("near-start.json" + tag("near"))) : null,
      ]);
      if (fs) {
        state.data = fs;
        state.near = ns;
        state.loadedHours = 6;
        state.filling = true;
        updateFreshness();
        update(false);
      }
    }
    if (full) {
      // feed-24h.json is new; before the first build that makes it, fall back to feed.json.
      let data = null, hours = 48;
      if (!want48) { data = await maybe(getJSON("feed-24h.json" + tag("feed"))); hours = 24; }
      if (!data) { data = await getJSON("feed.json" + tag("feed")); hours = 48; }
      const [near, ar, mk] = await Promise.all([
        wantNear || (wantEn && state.near) ? maybe(getJSON("near.json" + tag("near"))) : null,
        wantAr ? maybe(getJSON("ar.json" + tag("ar")).then(tagArabic)) : null,
        maybe(getJSON("markets.json?t=" + Math.floor(Date.now() / 300e3))),
      ]);
      if (mk && mk.quotes) setMarkets(mk.quotes);
      changed = !state.data || state.data.generated_at !== data.generated_at || hours !== state.loadedHours || !!ar !== !!state.ar ||
        (near && (!state.near || state.near.generated_at !== near.generated_at)) || (ar && state.ar && state.ar.generated_at !== ar.generated_at);
      state.data = data;
      state.loadedHours = hours;
      state.near = wantEn ? near || state.near : null;
      state.ar = wantAr ? ar || state.ar : null;
      state.lastFull = Date.now();
    } else if (!same) {
      const [fd, nd, ad] = await Promise.all([
        ver.feed !== state.ver.feed ? maybe(getJSON("feed-new.json" + tag("feed"))) : null,
        wantEn && state.near && ver.near !== state.ver.near ? maybe(getJSON("near-new.json" + tag("near"))) : null,
        wantAr && state.ar && ver.ar !== state.ver.ar ? maybe(getJSON("ar-new.json" + tag("ar")).then(tagArabic)) : null,
      ]);
      if (fd) { state.data = mergeDelta(state.data, fd); changed = true; }
      if (nd) { state.near = mergeDelta(state.near, nd); changed = true; }
      if (ad) { state.ar = mergeDelta(state.ar, ad); changed = true; }
    }
    let quiet = false;
    if (wantNear && !state.near) { // Near me opened for the first time
      const near = await maybe(getJSON("near.json" + tag("near")));
      if (near) { state.near = near; changed = quiet = true; }
    }
    if (ver) state.ver = ver;
    const filled = state.filling && state.loadedHours > 6;
    if (filled) { state.filling = false; quiet = true; }
    showError(null);
    updateFreshness();
    // Filling in the rest of the day, or Near me's searches when it opens, isn't "new headlines": no highlight, no beep.
    if (changed) update(manual, quiet);
  } catch (e) {
    showError("Couldn't load the latest headlines (" + e.message + "). " + (state.items.length ? "Showing the last ones loaded." : "Press Refresh to try again."));
    if (!state.items.length) $("feed").innerHTML = '<div class="empty">No headlines yet. Press Refresh to try again.</div>';
  } finally {
    state.loading = false;
    $("btn-fetch").textContent = "Refresh now";
    if (loadAgain) { loadAgain = false; load(false); }
  }
}

// "▶ video" / "🔊 audio": a small tag on the source line (or after the headline in one-line layouts), so
// headlines all start at the same edge.
function mediaIcon(item) {
  if (item.media === "video") return '<span class="media-tag" title="Has video">▶ video</span>';
  if (item.media === "audio") return '<span class="media-tag" title="Has audio">🔊 audio</span>';
  return "";
}

const normTitle = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Outlet labels in front of a headline ("India news:", "Germany news:", "Iran war live:", "Watch live:",
// "BREAKING:") go; "live" ones become the LIVE pill, "BREAKING" ones count towards Breaking (item.marked).
const PREFIX_RE = /^\s*(?!(?:good|bad|fake|big|great|the)\s+news\b)((?:[\p{L}\p{N}.'’&]+\s+){0,3}?(?:news|live(?:\s+(?:updates?|blog|coverage))?|updates?)|watch\s+live|breaking(?:\s+news)?|just\s+in|urgent|flash)\s*[:|–—]\s*/iu;
function tidyItems(items) {
  for (const i of items) {
    if (i._tidy) continue;
    i._tidy = true;
    if (i.lang === "ar") continue;
    const m = i.title.match(PREFIX_RE);
    if (!m || i.title.length - m[0].length < 15) continue;
    if (/live/i.test(m[1])) i.live = true;
    if (/^(breaking|just in|urgent|flash)/i.test(m[1])) i.marked = true;
    i.title = i.title.slice(m[0].length);
  }
  // Hashtags trailing a headline ("… Make Changes #tiktok") go too.
  for (const i of items) if (i._tidy === true && i.lang !== "ar") { i._tidy = 2; const t = i.title.replace(/(\s+#[\p{L}\p{N}_]+)+\s*$/u, ""); if (t.length >= 15) i.title = t; }
  return items;
}

function combined() {
  const base = tidyItems(state.data ? state.data.items : []);
  if (state.near) tidyItems(state.near.items);
  const ids = new Set(base.map((i) => i.id));
  const urls = new Set(base.map((i) => i.url));
  const titles = new Set(base.map((i) => normTitle(i.title)));
  const keep = (i) => {
    const t = normTitle(i.title);
    if (ids.has(i.id) || urls.has(i.url) || titles.has(t)) return false;
    ids.add(i.id); urls.add(i.url); titles.add(t);
    return true;
  };
  // Google News country items (category "local") only show in Near me; drop ones the main feed already has.
  // Arabic headlines (ar.json, tagged lang "ar") join when the language setting includes Arabic.
  const extra = [...(state.near ? state.near.items : []), ...(state.ar ? state.ar.items : [])].filter(keep);
  return extra.length ? base.concat(extra).sort((a, b) => Date.parse(b.published) - Date.parse(a.published)) : base;
}

function update(manual, quiet) {
  const next = combined();
  computeBreaking(next.filter((i) => !hiddenSource(i.source) && langOk(i))); // quality is judged inside (established outlets only)
  if (!state.items.length || quiet) { state.items = next; state.pending = null; renderStaged(0); render(); return; }
  const shown = new Set(state.items.map((i) => i.id));
  const newCount = next.filter((i) => !shown.has(i.id)).length;
  state.pending = next;
  if (!newCount) { applyPending(); return; } // only removals/reorders
  if (state.sound) beep(660);
  if (manual || (window.scrollY < 60 && state.sel < 0)) applyPending(); else renderStaged(newCount);
}

function applyPending() {
  if (!state.pending) return;
  const shown = new Set(state.items.map((i) => i.id));
  state.freshIds = new Set(state.pending.filter((i) => !shown.has(i.id)).map((i) => i.id));
  state.items = state.pending;
  state.pending = null;
  renderStaged(0);
  render();
  setTimeout(() => state.freshIds.clear(), 3000);
}

function schedule() {
  state.timers.forEach(clearInterval);
  state.timers = [];
  if (!state.auto) return;
  state.timers.push(setInterval(() => load(false), state.interval * 1000));
}

// ---------- clustering & breaking ----------

// cleanHeadline drops labels like "| WION Shorts": shared by unrelated videos, they would group them as one story.
function tokens(title) {
  return new Set(cleanHeadline(title).toLowerCase().replace(/[’']s\b/g, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w)));
}

const tokenCache = new Map(); // title → tokens, so re-renders don't re-split thousands of titles
function cachedTokens(title) {
  let t = tokenCache.get(title);
  if (!t) {
    if (tokenCache.size > 20000) tokenCache.clear();
    tokenCache.set(title, (t = [...tokens(title)]));
  }
  return t;
}

// Groups reports of the same story: a later headline joins an earlier one when they share 3+ keywords,
// or 2 that make up a third of their keywords. An index from keyword to headlines means each headline
// is only compared with the ones that share a word with it (thousands of headlines, ~50 ms).
function clusterItems(items) {
  const toks = items.map((i) => cachedTokens(i.title));
  const index = new Map();
  toks.forEach((ts, i) => { for (const t of ts) { let list = index.get(t); if (!list) index.set(t, (list = [])); list.push(i); } });
  const used = new Uint8Array(items.length);
  const shared = new Map();
  const out = [];
  for (let a = 0; a < items.length; a++) {
    if (used[a]) continue;
    used[a] = 1;
    shared.clear();
    for (const t of toks[a]) for (const b of index.get(t)) if (b > a && !used[b]) shared.set(b, (shared.get(b) || 0) + 1);
    const related = [];
    for (const b of [...shared.keys()].sort((x, y) => x - y)) {
      const n = shared.get(b);
      const union = toks[a].length + toks[b].length - n;
      if (n >= 3 || (n >= 2 && union > 0 && n / union >= 0.34)) {
        used[b] = 1;
        related.push(items[b]);
      }
    }
    out.push({ item: items[a], related });
  }
  return out;
}

// ---------- the lead headline ----------
// A story's row shows its plainest report: a news agency's or established outlet's, not a late-night joke,
// a column, an explainer, a video or a question. Only reports from the story's last 90 minutes are
// considered, so the row keeps its place in time. A 👍 source still wins (preferFavourites, after this).
const WEAK_LEAD_RE = /(\blate[- ]night\b|\bkimmel\b|\bcolbert\b|\bfallon\b|\bseth meyers\b|\bsnl\b|saturday night live|\bdaily show\b|\bopinion\b|\bcolumn\b|\beditorial\b|\banalysis\b|\bexplainer\b|\bpodcast\b|\bquiz\b|\breview\b|^\s*(watch|video|listen|explained|what (we|to|you) know|in pictures|photos?)\b|\|\s*\p{Lu}[\p{L} .]+$|\?\s*$|[.!?]\s+And,?\s|\bnewsletter\b|\bnews brief\b|\bup first\b|\brundown\b)/iu;
const LEAD_TIER = { wire: 3, est: 2.5, other: 0.5, social: 0 };
const leadScore = (i) => LEAD_TIER[tier(i)] - (WEAK_LEAD_RE.test(i.title) || i.media === "video" || feature(i) ? 2 : 0);
function bestLead(all) {
  let best = all[0], bs = leadScore(best);
  for (const i of all) { const sc = leadScore(i); if (sc > bs) { best = i; bs = sc; } }
  return best;
}
function chooseLeads(view) {
  for (const s of view) {
    if (!s.related.length) continue;
    const newest = Date.parse(s.item.published);
    let best = s.item, bs = leadScore(s.item);
    for (const r of s.related) {
      if (newest - Date.parse(r.published) > 90 * 60e3) continue;
      const sc = leadScore(r);
      if (sc > bs) { best = r; bs = sc; }
    }
    if (best !== s.item) {
      s.related = [s.item, ...s.related.filter((r) => r !== best)];
      s.newest = s.newest || s.item.published;
      s.item = best;
    }
  }
  return view;
}

// ---------- source quality ----------
// Who said it matters: a story isn't "breaking" because ten content mills found through Google News
// copied it. Each outlet gets a tier, and Breaking / Top stories count established outlets.
//   wire: the news agencies; est: our configured sources and well-known outlets that reach us through
//   Google News; other: lesser-known outlets found through Google News; social: Telegram / Bluesky posts.
const WIRES = new Set(["Reuters", "AP", "Associated Press", "AP News", "AFP", "Agence France-Presse", "Bloomberg", "Bloomberg.com"]);
// Well-known outlets that reach us through Google News: the list lives in sources.json (known_outlets) and
// comes with feed.json, so Breaking here and in breaking.json (the push alerts) count the same outlets.
// Arabic outlet names, for the العربية setting, stay here.
const KNOWN_ARABIC = "الراي|القبس|الأنباء|الجريدة|كونا|وكالة الأنباء الكويتية|الشرق الأوسط|العربية|الجزيرة نت|سكاي نيوز عربية|بي بي سي عربي|CNN بالعربية|العربي الجديد|الإمارات اليوم|الخليج|البيان|عكاظ|سبق".split("|");
let knownOutlets = new Set(KNOWN_ARABIC);
// Finance and SEO bots that Google News surfaces: hidden by default, like a 👎 you didn't have to give
// (un-hide any of them under Sources → Your ratings).
const DEFAULT_HIDDEN = new Set(["MarketBeat", "Simply Wall St", "Zacks Investment Research", "Stock Titan", "AInvest", "TipRanks", "24/7 Wall St.", "Defense World", "Benzinga", "The Motley Fool", "Motley Fool"]);
// Outlets that usually ask for a subscription (their YouTube videos don't).
const PAYWALLED = new Set(["FT", "Financial Times", "WSJ", "The Wall Street Journal", "Bloomberg", "Bloomberg.com", "The Economist", "NYT", "NYT Business", "NYT Tech",
  "The New York Times", "Washington Post", "The Washington Post", "Telegraph", "The Telegraph", "The Times", "Haaretz", "Barron's", "The Atlantic", "Foreign Policy",
  "Nikkei Asia", "Business Insider", "Le Monde", "SCMP", "South China Morning Post", "The Information"]);

// Where each outlet is based, for the flag shown before its name (outlets found through Google News that
// aren't listed here get none). Separate from a source's "country" in sources*.json, which also tags stories.
const OUTLET_COUNTRY = new Map(Object.entries({
  US: ["USA Today", "New York Post", "Page Six", "Los Angeles Times", "The Seattle Times", "Tampa Bay Times", "ABC News - Breaking News, Latest News and Videos", "CNET", "Engadget", "Gizmodo", "Yahoo", "Yahoo News", "Yahoo Finance", "Yahoo Sports", "ESPN", "CBS Sports", "NBC Sports", "Bleacher Report", "Sports Illustrated", "Variety", "The Hollywood Reporter", "Entertainment Weekly", "E! News", "TMZ", "Investor's Business Daily", "The Bulwark", "9to5Mac", "9to5Google", "Kotaku", "Polygon.com", "BGR", "PhoneArena", "The Weather Channel", "Space", "NFL.com", "NBA.com", "AP", "Associated Press", "AP News", "NYT", "The New York Times", "NYT Business", "NYT Tech", "NPR", "NBC News", "CBS News", "BNO News", "Washington Post", "The Washington Post", "ABC News", "Fox News", "LA Times", "Politico", "The Hill", "Axios", "State Dept", "The Atlantic", "Semafor", "Christian Science Monitor", "The Intercept", "Bloomberg", "Bloomberg.com", "CNBC", "CNBC World", "MarketWatch", "Federal Reserve", "gCaptain", "Ars Technica", "The Verge", "Wired", "TechCrunch", "Hacker News", "BleepingComputer", "The Record", "CISA Advisories", "Krebs on Security", "Defense One", "Foreign Policy", "The War Zone", "Breaking Defense", "Long War Journal", "Defense News", "Military Times", "Task & Purpose", "USNI News", "US DoD", "ISW", "CNN", "CNN بالعربية", "PBS NewsHour", "PBS", "WSJ", "The Wall Street Journal", "USGS Quakes M4.5+", "NASA", "ScienceDaily", "Forbes", "Fortune", "Voice of America", "Radio Free Europe/Radio Liberty", "Al-Monitor", "Business Insider", "Barron's", "The Information"],
  GB: ["The Sun", "The Register", "Phys.org", "Reuters", "BBC", "BBC News", "BBC Business", "BBC Tech", "BBC Middle East", "BBC عربي", "Guardian", "The Guardian", "Guardian Business", "Guardian Tech", "FT", "Financial Times", "The Economist", "Sky News", "The New European", "The Independent", "Telegraph", "The Telegraph", "The Times", "Middle East Monitor", "Middle East Eye", "The New Arab", "العربي الجديد", "Iran International", "UK Defence Journal", "UK MOD", "Nature", "Asharq Al-Awsat", "الشرق الأوسط"],
  QA: ["Al Jazeera", "Al Jazeera English", "الجزيرة", "الجزيرة نت", "Gulf Times", "Doha News", "The Peninsula"],
  DE: ["DW.com", "DW", "DW News", "DW عربية", "Deutsche Welle"],
  FR: ["Le Monde", "France 24", "AFP", "Agence France-Presse", "Euronews", "يورونيوز", "Naval News", "The Africa Report", "Africanews"],
  NL: ["Bellingcat", "The Moscow Times", "Moscow Times"],
  LV: ["Meduza"],
  BE: ["Crisis Group"],
  UY: ["MercoPress"],
  AU: ["ABC Australia", "ABC (Australia)", "Sydney Morning Herald", "The Sydney Morning Herald"],
  TR: ["Anadolu", "Anadolu Agency", "TRT World"],
  HK: ["SCMP", "South China Morning Post"],
  JP: ["Japan Times", "The Japan Times", "Nikkei Asia", "Kyodo News"],
  SG: ["CNA", "The Straits Times"],
  PK: ["Dawn", "The Express Tribune", "Geo News"],
  IN: ["The Hindu", "Times of India", "The Times of India", "Hindustan Times", "India Today", "NDTV", "WION"],
  AR: ["Buenos Aires Times"],
  UA: ["Kyiv Independent", "Ukrainska Pravda", "Ukrinform"],
  RU: ["RT", "RT Arabic", "Sputnik", "TASS", "Pravda"],
  KR: ["Yonhap", "Yonhap News Agency"],
  CN: ["Xinhua"],
  CA: ["The Globe and Mail", "CBC", "Toronto Star"],
  ES: ["El País English"],
  AE: ["The National", "Gulf News", "Khaleej Times", "سكاي نيوز عربية", "Sky News Arabia", "الإمارات اليوم", "Al Arabiya", "Al Arabiya English", "العربية", "الخليج", "البيان"],
  KW: ["Times Kuwait", "Kuwait Times", "Arab Times", "Arab Times Kuwait News", "KUNA", "Kuwait News Agency", "KUNA - Kuwait News Agency", "الراي", "القبس", "الأنباء", "الجريدة", "كونا", "وكالة الأنباء الكويتية"],
  SA: ["Saudi Gazette", "Arab News", "عكاظ", "سبق", "الشرق", "الشرق للأعمال"],
  OM: ["Oman Observer", "Times of Oman", "الرؤية"],
  BH: ["مرآة البحرين"],
  JO: ["Jordan News"],
  LB: ["Naharnet Lebanon"],
  EG: ["Egypt Independent", "Daily News Egypt"],
  LY: ["Libya Herald"],
  SY: ["Syria Direct", "Enab Baladi English", "The Syrian Observer"],
  PS: ["Palestine News Network", "القدس"],
  IR: ["IRNA", "Mehr News"],
  IL: ["The Times of Israel", "Haaretz", "Times of Israel", "The Jerusalem Post", "Jerusalem Post", "Ynetnews"],
  IQ: ["السومرية", "المدى"],
  MA: ["هسبريس"],
  TN: ["نواة"],
}).flatMap(([cc, names]) => names.map((n) => [n, cc])));
// "KW" -> 🇰🇼 (regional indicator letters).
const flagOf = (cc) => String.fromCodePoint(...[...cc].map((ch) => 0x1f1a5 + ch.charCodeAt(0)));

let configured = new Set(); // names of the sources in our own feeds, set when data loads
// Link-sharing sites: what people share (product pages, blog posts, papers), not news reports.
const COMMUNITY = new Set(["Hacker News"]);
function tier(item) {
  if (item.social) return "social";
  if (COMMUNITY.has(item.source)) return "other";
  if (WIRES.has(item.source)) return "wire";
  if (configured.has(item.source) || knownOutlets.has(item.source)) return "est";
  return "other";
}
const TIER_WEIGHT = { wire: 1.2, est: 1, other: 0.35, social: 0.5 };
const established = (item) => { const t = tier(item); return t === "wire" || t === "est"; };

function computeBreaking(items) {
  const now = Date.now();
  configured = new Set([...(state.data ? state.data.sources : []), ...(state.ar ? state.ar.sources : [])].filter((s) => !/^Google News/.test(s.name)).map((s) => s.name));
  knownOutlets = new Set([...KNOWN_ARABIC, ...((state.data && state.data.known) || [])]);
  const recent = items.filter((i) => now - Date.parse(i.published) < BREAK_LOOKBACK_H * 3600e3);
  const found = [];
  for (const c of clusterItems(recent)) {
    const all = [c.item, ...c.related];
    // Each established outlet's first report, oldest first (only established outlets count).
    const first = new Map();
    for (const i of all) if (established(i)) { const t = Date.parse(i.published); if (!first.has(i.source) || t < first.get(i.source)) first.set(i.source, t); }
    const times = [...first.values()].sort((a, b) => a - b);
    let burst = 0;
    for (let k = 0; k + BREAK_MIN_SOURCES - 1 < times.length; k++) if (times[k + BREAK_MIN_SOURCES - 1] - times[k] <= BREAK_BURST_MIN * 60e3) { burst = times[k]; break; }
    const marked = all.some((i) => i.marked && established(i) && now - Date.parse(i.published) < BREAK_MARKED_MIN * 60e3);
    if ((burst && now - burst < BREAK_FOR_H * 3600e3 && now - times[0] < BREAK_NEW_H * 3600e3) || marked) {
      const sources = [...first.keys()];
      const oldest = Math.min(...all.map((i) => Date.parse(i.published)));
      found.push({ lead: bestLead(all), all, sources, oldest });
    }
  }
  found.sort((a, b) => b.sources.length - a.sources.length || b.oldest - a.oldest);
  state.breaking = found.slice(0, 5);
  state.breakingIds = new Set(state.breaking.flatMap((b) => b.all.map((i) => i.id)));
  notifyBreaking();
}

function notifyBreaking() {
  const fresh = state.breaking.filter((b) => !b.all.some((i) => state.alerted.has(i.id)));
  for (const b of state.breaking) for (const i of b.all) state.alerted.add(i.id);
  store.set("alerted", [...state.alerted].slice(-3000));
  // Tell the installed app's background check (sw.js) which stories were already seen here.
  if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: "seen", ids: state.breaking.flatMap((b) => b.all.map((i) => i.id)) });
  // Don't fire for stories that were already breaking when the page opened.
  if (Date.now() - PAGE_START < 30000) return;
  if (!fresh.length) return;
  if (state.sound) beep(990, 3);
  if (state.alerts && "Notification" in window && Notification.permission === "granted") {
    for (const b of fresh.slice(0, 3)) {
      try {
        const n = new Notification("Breaking · " + b.sources.length + " sources", { body: b.lead.title + "\n" + b.sources.slice(0, 5).join(", "), tag: b.lead.id });
        n.onclick = () => { window.focus(); jumpTo(b.lead.id); };
      } catch { /* notifications unavailable */ }
    }
  }
  if (document.hidden) document.title = "● Breaking · The World Now";
}

// ---------- rendering ----------

// ---------- ratings (this browser only) ----------

// Your rating if you gave one (0 = you un-hid a default-hidden outlet), else the default.
const rating = (source) => (source in state.ratings ? state.ratings[source] : DEFAULT_HIDDEN.has(source) ? -1 : 0);
const hiddenSource = (source) => rating(source) < 0;
// The language setting: English, Arabic (ar.json, lang "ar") or both.
const langOk = (i) => state.lang === "both" || (state.lang === "ar" ? i.lang === "ar" : i.lang !== "ar");

function rate(source, value) {
  const next = rating(source) === value ? 0 : value;
  if (next === 0 && !DEFAULT_HIDDEN.has(source)) delete state.ratings[source]; else state.ratings[source] = next;
  store.set("ratings", state.ratings);
  computeBreaking(state.items.filter((i) => !hiddenSource(i.source) && langOk(i)));
  render();
  if (state.panel === "sources") renderPanel();
}

// A 👍 source's report leads its story: the row shows its headline, the others go under "+N reports".
// The row keeps its place in time (the story's newest report).
function preferFavourites(view) {
  for (const s of view) {
    if (rating(s.item.source) > 0 || !s.related.length) continue;
    const fav = s.related.find((r) => rating(r.source) > 0);
    if (fav) {
      s.related = [s.item, ...s.related.filter((r) => r !== fav)];
      s.newest = s.item.published;
      s.item = fav;
    }
  }
  return view;
}

// ---------- near me ----------

// 0 = your country, 1 = its neighbourhood, 2 = its region, 3 = elsewhere (or no country known).
function ringOf(geo) {
  const me = state.country;
  if (!me || !geo || !geo.length) return 3;
  if (geo.includes(me)) return 0;
  const g = GEO[me];
  if (!g) return 3;
  if (geo.some((c) => g.hoodSet.has(c))) return 1;
  if (geo.some((c) => g.regionSet.has(c))) return 2;
  return 3;
}

// Where a story belongs: its headline's countries; if the headline names none, where most of its
// reports point (one Kuwaiti outlet's take on a Saudi story doesn't make it Kuwaiti news).
function storyRing(s) {
  if (s.item.geo && s.item.geo.length) return ringOf(s.item.geo);
  const votes = [0, 0, 0, 0];
  for (const r of s.related) if (r.geo && r.geo.length) votes[ringOf(r.geo)]++;
  const best = Math.max(...votes);
  return best ? votes.indexOf(best) : 3;
}

function ringTitles() {
  const g = GEO[state.country];
  return [countryName(state.country), g ? g.hood : "", g ? g.region : "", "Rest of the world"];
}

const SECTION_CAP = 8; // stories shown per Near me section before "See all", so every ring fits at a glance
const OTHER_PER_SECTION = 3;

// Time-ordered views get dividers instead of an age on every row.
function timeBucket(iso) {
  const t = new Date(iso), now = new Date();
  const mins = (now - t) / 60000;
  if (mins < 60) return "Last hour";
  if (mins < 180) return "1–3 hours ago";
  if (t.toDateString() === now.toDateString()) return "Earlier today";
  const y = new Date(now); y.setDate(now.getDate() - 1);
  return t.toDateString() === y.toDateString() ? "Yesterday" : "Older";
}

// ---------- rendering ----------

function filtered() {
  const q = state.query.trim().toLowerCase();
  const since = Date.now() - (state.cat === "big" ? 24 : state.hours) * 3600e3;
  return state.items.filter((i) =>
    Date.parse(i.published) >= since &&
    !hiddenSource(i.source) && langOk(i) &&
    (state.cat === "near" ? true
      : i.category === "local" ? false
      : state.cat === "top" || state.cat === "big" ? !feature(i) && (state.cluster || i.category === "top")
      : state.cat === "all" || (state.cat === "video" ? i.media === "video" : state.cat === "culture" ? soft(i) : i.category === state.cat)) &&
    (!state.source || i.source === state.source) &&
    (!q || i.title.toLowerCase().includes(q) || i.source.toLowerCase().includes(q) || (i.summary || "").toLowerCase().includes(q)));
}

function render() {
  const list = filtered();
  let view = preferFavourites(state.cluster ? chooseLeads(clusterItems(list)) : list.map((item) => ({ item, related: [] })));
  const mark = visitMark && Date.now() - visitMark > 10 * 60e3 && Date.now() - visitMark < 48 * 3600e3 ? visitMark : 0;
  const ranked = state.cluster && (state.cat === "top" || state.cat === "big");
  if (ranked) {
    view = view.filter(keepInTop);
    view = state.cat === "big" ? biggest(view) : rankInBlocks(view, mark);
  }
  view = capFloods(view);
  let sections = null;
  if (state.cat === "near" && state.country) {
    // Split into rings; within each ring stories stay newest first.
    const rings = [[], [], [], []];
    // A lesser-known outlet (stock tickers, press-release sites) gets at most OTHER_PER_SECTION single
    // stories per section, so one busy site can't fill your country's list.
    const perOutlet = rings.map(() => new Map());
    for (const s of view) {
      const n = storyRing(s);
      if (!s.related.length && tier(s.item) === "other") {
        const c = (perOutlet[n].get(s.item.source) || 0) + 1;
        perOutlet[n].set(s.item.source, c);
        if (c > OTHER_PER_SECTION) continue;
      }
      rings[n].push(s);
    }
    const titles = ringTitles();
    view = [];
    sections = [];
    rings.forEach((r, n) => {
      if (!r.length) return;
      const open = state.sectionsOpen.has(n) || r.length <= SECTION_CAP + 2;
      const shown = open ? r : r.slice(0, SECTION_CAP);
      sections.push({ n, title: titles[n], start: view.length, count: r.length, more: r.length - shown.length });
      view.push(...shown);
    });
  }
  state.view = view;
  if (state.sel >= state.view.length) state.sel = state.view.length - 1;
  $("count").textContent = state.cluster ? list.length + " reports · " + (sections ? sections.reduce((a, s) => a + s.count, 0) : view.length) + " stories" : list.length + " headlines";

  const feed = $("feed");
  if (!state.view.length) {
    feed.innerHTML = '<div class="empty">' + (state.items.length ? 'Nothing matches these filters. <button class="chip reset" data-reset>↺ Reset</button>' : "No headlines yet. Press Refresh to try again.") + "</div>";
  } else if (state.cat === "big" && state.cluster) {
    feed.innerHTML = '<div class="tdiv"><span>Today\'s biggest</span><span class="tdiv-n">the ' + state.view.length + " most widely covered stories of the last 24 hours</span></div>" + rowsHTML(0, state.view.length);
  } else if (sections) {
    let h = "";
    for (const sec of sections) {
      h += '<h2 class="ring" data-n="' + sec.n + '"><span>' + (sec.n === 0 ? "📍 " : "") + esc(sec.title) + '</span><span class="ring-n">' + sec.count + " stor" + (sec.count === 1 ? "y" : "ies") + "</span></h2>";
      h += rowsHTML(sec.start, sec.start + sec.count - sec.more);
      if (sec.more) h += '<button class="ring-more" data-ring="' + sec.n + '">See all ' + sec.count + " from " + esc(sec.title) + " →</button>";
      else if (sec.count > SECTION_CAP + 2) h += '<button class="ring-more" data-ring-close="' + sec.n + '">Show fewer from ' + esc(sec.title) + "</button>";
    }
    feed.innerHTML = h;
  } else {
    // Time dividers, each with how many stories it holds and its biggest one; "new since your last visit"
    // where your last visit falls.
    const buckets = [];
    state.view.forEach((s, idx) => {
      const b = timeBucket(s.newest || s.item.published);
      if (!buckets.length || buckets[buckets.length - 1].name !== b) buckets.push({ name: b, start: idx, end: idx + 1 });
      else buckets[buckets.length - 1].end = idx + 1;
    });
    let markAt = -1;
    if (mark) {
      markAt = state.view.findIndex((s) => Date.parse(s.newest || s.item.published) <= mark);
      if (markAt <= 0) markAt = -1; // nothing new, or everything is
    }
    let h = "";
    for (const b of buckets) {
      let big = null, bigW = 0;
      for (let i = b.start; i < b.end; i++) {
        const s = state.view[i];
        if (!s.related.length) continue;
        const w = coverage(s.item, s.related).weighted;
        if (w > bigW) { bigW = w; big = s; }
      }
      const n = b.end - b.start;
      h += '<div class="tdiv"><span>' + b.name + '</span><span class="tdiv-n">' + n + " stor" + (n === 1 ? "y" : "ies") + "</span>" +
        (!ranked && big && bigW >= 3 && n > 3 ? '<span class="tdiv-big">Biggest: <button class="link" data-jump="' + big.item.id + '" dir="auto">' + esc(cleanHeadline(big.item.title)) + "</button></span>" : "") + "</div>";
      if (markAt > b.start && markAt < b.end) {
        h += rowsHTML(b.start, markAt) + visitLine(mark) + rowsHTML(markAt, b.end);
      } else {
        if (markAt === b.start) h += visitLine(mark);
        h += rowsHTML(b.start, b.end);
      }
    }
    feed.innerHTML = h;
  }
  renderHiddenNote(list);
  renderTrendbar();
  renderTop();
  renderRail();
  renderCatCounts();
  if (state.panel === "heat") renderPanel();
}

// One outlet can't fill the list: past FLOOD_CAP single headlines (ones no other outlet has) from the same
// outlet in the same clock hour, the rest fold into "+12 more from …" after its last shown one. Stories
// other outlets also report, news agencies, 👍 sources, one source's own list and searches aren't capped.
const FLOOD_CAP = 4;
function capFloods(view) {
  if (!state.cluster || state.source || state.query.trim() || (state.cat === "near" && state.country)) return view; // Near me caps its own
  const keyOf = (s) => !s.related.length && rating(s.item.source) <= 0 && tier(s.item) !== "wire" ? s.item.source + "|" + Math.floor(Date.parse(s.item.published) / 3600e3) : "";
  const total = new Map();
  for (const s of view) { s.fold = null; const k = keyOf(s); if (k) total.set(k, (total.get(k) || 0) + 1); }
  const shown = new Map(), out = [];
  for (const s of view) {
    const key = keyOf(s);
    // Folding a single headline saves nothing: cap only when 2+ would fold.
    if (!key || total.get(key) <= FLOOD_CAP + 1 || state.unfolded.has(key)) { out.push(s); continue; }
    const f = shown.get(key) || { n: 0, last: null, hidden: 0 };
    shown.set(key, f);
    if (f.n < FLOOD_CAP) { f.n++; f.last = s; out.push(s); continue; }
    f.hidden++;
    f.last.fold = { key, n: f.hidden, source: s.item.source };
  }
  return out;
}
const foldHTML = (f) => '<button class="fold" data-fold="' + esc(f.key) + '">+' + f.n + " more from " + esc(f.source) + " this hour</button>";

// Rows from..to, with runs of 3+ single headlines from one outlet in a row grouped under one header
// ("🇬🇧 Reuters · 5 in a row") instead of repeating its name on every row.
const RUN_MIN = 3;
function rowsHTML(from, to) {
  let h = "";
  for (let i = from; i < to; ) {
    const src = state.view[i].item.source;
    let j = i;
    if (state.density !== "compact" && state.cluster && !state.source) while (j < to && !state.view[j].related.length && state.view[j].item.source === src) j++;
    if (j - i >= RUN_MIN) {
      h += '<div class="run"><div class="run-head">' + srcHTML(state.view[i].item, "button") + '<span class="run-n">' + (j - i) + " in a row</span></div>";
      for (let k = i; k < j; k++) h += rowHTML(state.view[k], k) + (state.view[k].fold ? foldHTML(state.view[k].fold) : "");
      h += "</div>";
      i = j;
    } else {
      h += rowHTML(state.view[i], i) + (state.view[i].fold ? foldHTML(state.view[i].fold) : "");
      i++;
    }
  }
  return h;
}
function visitLine(mark) {
  return '<div class="visit-line"><span>Up to here is new since your last visit, ' + timeAgo(new Date(mark).toISOString()) + " ago</span></div>";
}

function renderHiddenNote() {
  const hidden = Object.keys(state.ratings).filter((s) => state.ratings[s] < 0);
  const el = $("hidden-note");
  el.hidden = !hidden.length;
  el.innerHTML = hidden.length ? "👎 Hiding " + hidden.length + " source" + (hidden.length > 1 ? "s" : "") + ": " + hidden.slice(0, 4).map(esc).join(", ") + (hidden.length > 4 ? "…" : "") +
    ' <button class="chip" data-manage>Manage</button>' : "";
}

// ---------- top stories ----------

// The biggest stories right now: many different sources × fresh, more for breaking, more near you.
// Only in Near me and All, and not while searching or showing one source.
const TOP_COUNT = 6;
function topStories() {
  const now = Date.now();
  const recent = state.items.filter((i) => now - Date.parse(i.published) < 6 * 3600e3 && !hiddenSource(i.source) && langOk(i) &&
    (state.cat === "near" || i.category !== "local"));
  const near = state.cat === "near" && state.country;
  const scored = [];
  for (const s of preferFavourites(clusterItems(recent))) {
    const all = [s.item, ...s.related];
    const sources = new Set(all.map((i) => i.source));
    // Weight: each outlet once, by its tier (a wire 1.2, established 1, social 0.5, lesser-known 0.35).
    const weight = new Map();
    for (const i of all) weight.set(i.source, Math.max(weight.get(i.source) || 0, TIER_WEIGHT[tier(i)]));
    const weighted = [...weight.values()].reduce((a, b) => a + b, 0);
    if (weighted < 3) continue; // about three established outlets' worth
    if (soft(s.item) && sources.size < HUGE_SOFT && state.cat !== "culture") continue; // sport / celebrity only when huge
    const newest = Math.max(...all.map((i) => Date.parse(i.published)));
    const ageH = (now - newest) / 3600e3;
    const breaking = all.some((i) => state.breakingIds.has(i.id));
    const ring = near ? storyRing(s) : 3;
    const score = weighted * Math.exp(-ageH / 4) * (breaking ? 1.5 : 1) * (near ? [1.8, 1.4, 1.15, 1][ring] : 1);
    // The headline: a 👍 source's (preferFavourites), else the plainest established report.
    const lead = rating(s.item.source) > 0 ? s.item : bestLead(all);
    scored.push({ lead, sources: [...sources], reports: all.length, newest, breaking, ring, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, TOP_COUNT);
}

function renderTop() {
  const el = $("topstories");
  const show = (state.cat === "near" || state.cat === "all") && !state.query && !state.source && state.items.length;
  el.hidden = !show;
  if (!show) return;
  if (state.topHidden) { el.innerHTML = '<button class="chip ts-show" data-top-toggle>▸ Top stories now</button>'; return; }
  const top = topStories();
  if (!top.length) { el.hidden = true; return; }
  const titles = ringTitles();
  el.innerHTML = '<div class="ts-head"><h2>Top stories now</h2><span class="ts-sub">most-reported in the last 6 hours</span><button class="chip" data-top-toggle title="Hide top stories">Hide</button></div>' +
    '<div class="ts-grid">' + top.map((t) => {
      const others = t.sources.filter((s) => s !== t.lead.source);
      const flags = coverageFlags(t.sources.map((source) => ({ source })));
      return '<article class="ts-card' + (t.breaking ? " brk" : "") + '">' +
        '<div class="ts-tags">' + (t.breaking ? '<span class="brk-tag">Breaking</span>' : "") + (state.cat === "near" && t.ring < 3 ? '<span class="ts-place">' + (t.ring === 0 ? "📍 " : "") + esc(titles[t.ring]) + "</span>" : "") + "</div>" +
        '<a class="ts-title" dir="auto" href="' + esc(t.lead.url) + '" target="_blank" rel="noopener" data-id="' + t.lead.id + '">' + esc(t.lead.title) + " " + mediaIcon(t.lead) + "</a>" +
        '<div class="ts-foot"><span title="' + esc(t.sources.join(", ")) + '">' + esc(t.lead.source) + (others.length ? " + " + others.length + " more" : "") + "</span>" + flags + ' · <span data-t="' + new Date(t.newest).toISOString() + '">' + timeAgo(new Date(t.newest).toISOString()) + "</span>" +
        '<button class="ts-all" data-jump="' + t.lead.id + '" title="Show all ' + t.reports + ' reports in the feed">' + t.reports + " reports →</button></div></article>";
    }).join("") + "</div>";
}

// ---------- side panel (wide screens) ----------

function renderRail() {
  const rail = $("rail");
  if (!window.matchMedia("(min-width: 1200px)").matches) { rail.innerHTML = ""; return; } // phones/laptops: ⚙ View has the same things
  const d = state.data;
  let h = '<section class="card rail-box"><h3>Trending · last 6h</h3>';
  const terms = trendingTerms(12);
  h += terms.length ? '<div class="rail-terms">' + terms.map(([t, n]) => '<button class="kw-chip" data-kw="' + esc(t) + '" title="Search for ' + esc(t) + '">' + esc(t) + ' <span class="n">' + n + "</span></button>").join("") + "</div>" : "<p>Not enough data yet.</p>";
  h += "</section>";

  const up = Object.keys(state.ratings).filter((s) => state.ratings[s] > 0).sort();
  const down = Object.keys(state.ratings).filter((s) => state.ratings[s] < 0).length;
  h += '<section class="card rail-box"><h3>Your sources</h3>' + (up.length
    ? '<div class="rail-list">' + up.map((s) => '<button class="src" data-src="' + esc(s) + '" style="--h:' + srcHue(s) + '" title="Show only ' + esc(s) + '">' + esc(s) + "</button>").join("") + "</div>"
    : "<p>👍 a source (hover over any headline) to make its reports lead their stories. They'll be listed here.</p>") +
    (down ? '<p class="rail-note">👎 hiding ' + down + ' · <button class="link" data-manage>manage</button></p>' : "") + "</section>";

  if (d) {
    const all = d.sources, failing = all.filter((s) => !s.ok);
    h += '<section class="card rail-box"><h3>Sources</h3><p><span class="dot ' + (failing.length ? "warn" : "ok") + '"></span> ' + (all.length - failing.length) + " of " + all.length + " working · updated " + timeAgo(d.generated_at) + " ago</p>" +
      (failing.length ? '<ul class="rail-fail">' + failing.slice(0, 4).map((s) => "<li>" + (s.parked ? "⏸ " : "✕ ") + esc(s.name) + "</li>").join("") + "</ul>" : "") +
      '<button class="link" data-manage>All sources and ratings →</button></section>';
  }
  rail.innerHTML = h;
}

// 👍 / 👎 for a source. data-rate-src (not data-src) so a click rates instead of filtering.
function rateHTML(source) {
  const r = rating(source);
  return '<span class="rate"><button class="' + (r > 0 ? "on" : "") + '" data-rate="1" data-rate-src="' + esc(source) + '" title="' + (r > 0 ? "Remove 👍 from " : "👍 Prefer ") + esc(source) + (r > 0 ? "" : ": its reports lead their stories") + '" aria-pressed="' + (r > 0) + '">👍</button>' +
    '<button class="' + (r < 0 ? "on" : "") + '" data-rate="-1" data-rate-src="' + esc(source) + '" title="' + (r < 0 ? "Show " + esc(source) + " again" : "👎 Hide " + esc(source) + " (undo under Sources)") + '" aria-pressed="' + (r < 0) + '">👎</button></span>';
}

// "via Reuters" for wire copy; "+N copies" when other outlets ran the same story word for word.
function syndHTML(item) {
  let h = "";
  if (item.via) h += '<span class="via" title="This story comes from ' + esc(item.via) + '">via ' + esc(item.via) + "</span>";
  if (item.also && item.also.length) h += '<span class="via" title="Also ran word for word by: ' + esc(item.also.join(", ")) + '">+' + item.also.length + " cop" + (item.also.length > 1 ? "ies" : "y") + "</span>";
  return h;
}

// The source's name, plus quiet trust markers: WIRE for news agencies, a grey italic name for lesser-known
// outlets found through Google News, TG / BSKY for (unverified) social posts, YT for YouTube, 🔒 if usually paywalled.
function srcHTML(item, tag) {
  const t = tier(item);
  let badge = "";
  // TG / BSKY / YT only in the OSINT tab, where it matters; elsewhere it's in the name's tooltip.
  const plat = item.social ? (item.id.startsWith("tg-") ? "Telegram" : "Bluesky") : item.id.startsWith("yt-") ? "YouTube" : "";
  if (plat && state.cat === "osint") badge = ' <span class="plat" title="' + (item.social ? "Social post: unverified" : "Video from the outlet\'s YouTube channel") + '">' + { Telegram: "TG", Bluesky: "BSKY", YouTube: "YT" }[plat] + "</span>";
  else if (plat) badge = "";
  else if (t === "wire") badge = ' <span class="plat wire" title="News agency: the original source many outlets reprint">WIRE</span>';

  if (PAYWALLED.has(item.source) && !item.id.startsWith("yt-")) badge += ' <span class="pay" title="Usually needs a subscription">🔒</span>';
  const cc = OUTLET_COUNTRY.get(item.source);
  const flag = cc ? '<span class="flag" title="Based in ' + esc(countryName(cc)) + '">' + flagOf(cc) + "</span> " : "";
  return flag + "<" + tag + ' class="src' + (t === "other" ? " unk" : "") + '" dir="auto" data-src="' + esc(item.source) + '" style="--h:' + srcHue(item.source) + '" title="' + (plat ? plat + (item.social ? " post (unverified)" : " video") + " · " : "") + (t === "other" ? "Lesser-known outlet found through Google News: counts less towards Top stories and Breaking · " : "") + "Show only " + esc(item.source) + '">' + esc(item.source) + "</" + tag + ">" + badge;
}


// ---------- reading aids ----------
// Topics from the headline's words, for the colour strip on each row and for keeping sport and
// celebrity news out of Top. First match wins, so the order matters; a source's category is the fallback.
const TOPICS = [
  ["sport", "Sport", /\b(nfl|nba|mlb|nhl|mls|fifa|uefa|premier league|champions league|la liga|serie a|bundesliga|ligue 1|world cup|olympics?|paralympics?|grand prix|formula (1|one)|f1|motogp|wimbledon|us open|ufc|boxer|boxing (title|champion|match|bout)|cricket|wickets?|ipl|test match|test day|ashes|odi|t20|rugby|golfer|pga tour|ryder cup|masters tournament|tennis|football|soccer|quarterback|qb|touchdown|playoffs?|super bowl|cfp|ncaa|bowl game|striker|midfielder|goalkeeper|transfer window|innings|49ers|chargers|dallas cowboys|new england patriots|lakers|celtics|yankees|dodgers|real madrid|barcelona|manchester (united|city)|man (utd|city)|arsenal|liverpool|chelsea|tottenham|al[- ]nassr|al[- ]hilal|ronaldo|messi|mbapp[eé]|lebron|heisman)\b/i],
  ["culture", "Culture", /\b(kardashians?|taylor swift|beyonc[eé]|celebrit(y|ies)|actor|actress|singer|rapper|pop star|album|box office|netflix|hbo|disney|movie|film|sitcom|tv series|grammys?|oscars?|emmys?|golden globes?|red carpet|hollywood|bollywood|k-pop|concert|music festival|royal family|prince harry|meghan|king charles|princess|influencer|reality (tv|show)|fashion week)\b/i],
  ["disaster", "Disaster", /\b(earthquakes?|quake|floods?|flooding|storms?|hurricanes?|typhoons?|cyclones?|tornado(es)?|wildfires?|bushfires?|blaze|volcan(o|ic)|eruption|tsunami|landslides?|avalanche|drought|heatwave|blizzard|crash(es)?|derail|explosion|blast|collapse|miners?|rescuers?|evacuat)/i],
  ["conflict", "Conflict", /\b(war|wars|strikes?|airstrikes?|missiles?|drones?|troops|military|army|soldiers|killed|attacks?|ceasefire|truce|hostages?|shelling|rebels?|militants?|militia|houthis?|hamas|hezbollah|idf|offensive|invasion|frontline|weapons?|nuclear|bomb(ing|s)?|gunmen|terror(ist|ism)?|navy|warship|sanctions)\b/i],
  ["biz", "Business", /\b(markets?|stocks?|shares|economy|economic|inflation|central bank|interest rates?|rate (hike|cut)|gdp|trade|tariffs?|oil|crude|opec|companies|company|deal|merger|acquisition|billion|million|earnings|profit|revenue|ipo|investors?|bonds?|currency|yuan|yen|dollar|euro|bitcoin|crypto|bank|banks|startup|layoffs?|jobs report|retail|exports?|imports?)\b/i],
  ["tech", "Tech", /\b(ai|artificial intelligence|chips?|chipmakers?|semiconductors?|software|openai|anthropic|chatgpt|nvidia|apple|google|microsoft|meta|amazon|tesla|spacex|starlink|cyber(attack|security)?|hack(ers?|ed)?|data breach|smartphones?|iphone|robots?|quantum|app store|broadband|satellites?)\b/i],
  ["science", "Science & health", /\b(study|scientists?|researchers?|research|nasa|space|telescope|asteroid|planet|mars|moon|climate|emissions|vaccines?|virus|disease|health|cancer|outbreak|pandemic|measles|bird flu|hospital|doctors?|medic(al|ine)|drug|fda|who)\b/i],
  ["politics", "Politics", /\b(elections?|vote|voters|polls?|parliament|senate|senators?|congress|congressional|president|presidential|prime minister|minister|government|party|campaign|lawmakers|democrats?|republicans?|gop|midterms?|court|judge|ruling|supreme court|white house|kremlin|trump|biden|putin|xi|modi|starmer|netanyahu|erdogan|cabinet|protest(ers|s)?|coup|referendum|diplomat(s|ic)?|summit|talks|treaty|visa|immigration)\b/i],
];
const CAT_TOPIC = { hazard: "disaster", defense: "conflict", osint: "conflict", biz: "biz", tech: "tech", science: "science" };
const topicCache = new Map();
function topicOf(item) {
  let t = topicCache.get(item.id);
  if (t === undefined) {
    const title = item.lang === "ar" ? "" : cleanHeadline(item.title);
    const hit = TOPICS.find(([, , re]) => re.test(title));
    t = hit ? hit[0] : CAT_TOPIC[item.category] || "";
    if (topicCache.size > 20000) topicCache.clear();
    topicCache.set(item.id, t);
  }
  return t;
}
const topicLabel = (k) => (TOPICS.find((t) => t[0] === k) || [, ""])[1];
const SOFT = new Set(["sport", "culture"]);
const soft = (item) => SOFT.has(topicOf(item));
const HUGE_SOFT = 6; // a sport or celebrity story this widely covered stays in Top

// Features, columns, newsletters and quizzes ("What to Cook", "it's 2026's last news quiz!"): never in Top
// or Biggest, and never a story's lead. They stay in All and their sections.
const FEATURE_URL_RE = /\/(cooking|food|recipes?|style|fashion|t-magazine|travel|wirecutter|games|crosswords?|puzzles|well|lifestyle|parenting|books|arts|movies|theater|music|television|dining|weddings|magazine|opinion|briefing|planet-money|newsletters?|podcasts?)\/|[-/](news-quiz|quiz|newsletter|news-brief|up-first)\b/i;
const FEATURE_TITLE_RE = /\b(news quiz|quiz|what to cook|recipes?|gift guide|year in review|in 60 seconds|news brief|newsletter|morning rundown|crossword|our top [\w ]{0,30}stories of)\b/i;
const feature = (i) => FEATURE_URL_RE.test(i.url) || FEATURE_TITLE_RE.test(i.title);

// Top is the stories worth knowing about, not everything a front page posts:
//  · a story at least two outlets report (not just two lesser-known ones), or
//  · one outlets in 3+ countries report, from any section (a Gulf story covered from Qatar, India and the UK), or
//  · a single report a news agency or established outlet marks BREAKING / EXCLUSIVE / URGENT, or Breaking, or
//    from a 👍 source.
const EXCLUSIVE_RE = /^\s*(exclusive|urgent|flash)\s*[:|–—-]/i;
const TOP_MIN_WEIGHT = 1.3;
function keepInTop(s) {
  const all = [s.item, ...s.related];
  const cov = coverage(s.item, s.related);
  if (soft(s.item) && cov.outlets < HUGE_SOFT) return false; // sport and celebrity: ⚽ Sports & culture
  if (all.some((i) => state.breakingIds.has(i.id))) return true;
  if (new Set(all.map((i) => OUTLET_COUNTRY.get(i.source)).filter(Boolean)).size >= 3) return true;
  if (!all.some((i) => i.category === "top")) return false;
  if (cov.outlets >= 2 && cov.weighted >= TOP_MIN_WEIGHT) return true;
  return all.some((i) => rating(i.source) > 0 || ((i.marked || EXCLUSIVE_RE.test(i.title)) && (established(i) || WIRES.has(i.source))));
}

// Within each "Last hour / 1–3 hours ago…" block of Top, the most widely covered stories come first and single
// reports follow, newest first. Stories new since your last visit stay above the line that marks it.
function rankInBlocks(view, mark) {
  const key = view.map((s, n) => {
    const t = Date.parse(s.newest || s.item.published);
    const w = s.related.length ? coverage(s.item, s.related).weighted : 0;
    return { s, n, block: timeBucket(s.newest || s.item.published), fresh: mark && t > mark ? 0 : 1, w, t };
  });
  const order = [];
  for (const k of key) if (!order.includes(k.block)) order.push(k.block);
  key.sort((a, b) => order.indexOf(a.block) - order.indexOf(b.block) || a.fresh - b.fresh || b.w - a.w || b.t - a.t || a.n - b.n);
  return key.map((k) => k.s);
}

// 🔥 Biggest: the BIG_COUNT most widely covered stories of the last 24 hours, one row each. Over a day one
// story is reported in several waves ("Congress overrides veto", "Trump's veto incurs steep cost"): waves that
// share two of their main names join the biggest one, so each story gets one row.
const BIG_COUNT = 15;
function biggest(view) {
  const weigh = (s) => coverage(s.item, s.related).weighted;
  const cands = view.filter((s) => s.related.length).map((s) => ({ s, w: weigh(s) })).sort((a, b) => b.w - a.w).slice(0, BIG_COUNT * 5);
  const chosen = [];
  for (const c of cands) {
    const keys = storyTerms(c.s.item, c.s.related).filter((u) => u.name).slice(0, 5).map((u) => u.key);
    const into = chosen.find((o) => keys.filter((k) => o.keys.includes(k)).length >= 2);
    if (into) { into.s = { ...into.s, related: [...into.s.related, c.s.item, ...c.s.related] }; continue; }
    chosen.push({ s: { ...c.s }, keys });
  }
  return chosen.map((c) => ({ s: c.s, w: weigh(c.s) })).sort((a, b) => b.w - a.w).slice(0, BIG_COUNT).map((x) => x.s);
}

// How widely a story is covered: each outlet once, weighted by tier (as Top stories counts it).
function coverage(item, related) {
  const weight = new Map();
  for (const i of [item, ...related]) weight.set(i.source, Math.max(weight.get(i.source) || 0, TIER_WEIGHT[tier(i)]));
  let w = 0;
  for (const v of weight.values()) w += v;
  return { outlets: weight.size, weighted: w };
}
const sizeClass = (w) => (w >= 6 ? "huge" : w >= 3 ? "big" : "");

// Flags of the countries a story's outlets are based in ("covered from 🇺🇸🇬🇧🇶🇦").
function coverageFlags(all, max = 6) {
  const seen = new Map();
  for (const i of all) { const cc = OUTLET_COUNTRY.get(i.source); if (cc) seen.set(cc, (seen.get(cc) || 0) + 1); }
  if (seen.size < 2) return "";
  const ccs = [...seen.keys()].sort((a, b) => seen.get(b) - seen.get(a));
  return '<span class="cov" title="Covered by outlets in ' + esc(ccs.map(countryName).join(", ")) + '">' + ccs.slice(0, max).map(flagOf).join("") +
    (ccs.length > max ? '<span class="cov-n">+' + (ccs.length - max) + "</span>" : "") + "</span>";
}

// Where the story happens, when that isn't where the outlet is based: "🇯🇵 Japan".
function placeTag(item, related) {
  let geo = item.geo && item.geo.length ? item.geo : null;
  if (!geo) {
    const votes = new Map();
    for (const r of related) for (const c of r.geo || []) votes.set(c, (votes.get(c) || 0) + 1);
    const best = [...votes].sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] >= 2) geo = [best[0]];
  }
  if (!geo || geo.length > 2) return "";
  const home = OUTLET_COUNTRY.get(item.source);
  if (geo.length === 1 && geo[0] === home) return "";
  return '<span class="place-tag" title="About ' + esc(geo.map(countryName).join(" and ")) + '">' + geo.map(flagOf).join("") + " " + esc(countryName(geo[0])) + (geo.length > 1 ? " +1" : "") + "</span>";
}

// "LIVE:" / "Live updates:" become a pill instead of headline text.
const LIVE_RE = /^\s*(live(\s+updates?|\s+blog|\s+coverage)?|as it happened)\s*[:|\-–—]\s*/i;
const isLive = (item) => item.live || LIVE_RE.test(item.title) || /\blive updates?\b|\blive blog\b/i.test(item.title);
const liveTag = '<span class="live-tag" title="Live coverage, updated as it happens">LIVE</span>';

// Figures stand out when skimming: money, percentages, large counts, death tolls.
const NUM_RE = /(?:[$€£¥₹]\s?\d[\d,.]*(?:\s?(?:trillion|billion|million|bn|mn|tn|m|k)\b)?|\b\d[\d,.]*\s?(?:%|percent\b|per cent\b)|\b\d[\d,.]*\s(?:trillion|billion|million)\b(?:\s(?:dollars|euros|pounds|barrels|people|users))?|\b\d[\d,]*\s(?:dead|killed|people|deaths|injured|wounded|soldiers|civilians|homes|jobs|migrants|children|hostages|prisoners|missiles|drones)\b)/gi;
function titleHTML(item, live) {
  let t = live ? item.title.replace(LIVE_RE, "") || item.title : item.title;
  return esc(t).replace(NUM_RE, (m) => '<span class="hnum">' + m + "</span>");
}

// A picture for big stories: the lead report's own (or its YouTube thumbnail). Never another report's:
// a picture from a different article can show the wrong person.
const ytThumb = (i) => (i.id.startsWith("yt-") ? "https://i.ytimg.com/vi/" + i.id.slice(3) + "/mqdefault.jpg" : "");
const storyImage = (item) => item.image || ytThumb(item);
const imgHTML = (u) => u ? '<img class="thumb" src="' + esc(u) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.classList.add(\'ok\')" onerror="this.closest(\'.row\').classList.remove(\'has-img\');this.parentNode.remove()">' : "";

// Market moves next to business headlines (markets.json, rebuilt with the feed).
function setMarkets(quotes) {
  state.markets = quotes.map((q) => { try { return { ...q, re: new RegExp(q.match, "i") }; } catch { return null; } }).filter(Boolean);
}
const PRICE_FMT = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
function marketTag(item) {
  if (!state.markets.length || item.lang === "ar") return "";
  const topic = topicOf(item);
  if (topic !== "biz" && topic !== "tech" && item.category !== "biz") return "";
  const title = cleanHeadline(item.title);
  const q = state.markets.find((m) => m.re.test(title));
  if (!q) return "";
  const up = q.change_pct >= 0;
  const pct = (up ? "+" : "−") + Math.abs(q.change_pct).toFixed(2) + "%";
  return '<span class="mkt ' + (up ? "up" : "down") + '" title="' + esc(q.label + " " + PRICE_FMT.format(q.price) + (q.currency ? " " + q.currency : "") + ", " + pct + " on the day · as of " + fullTime(q.time)) + '">' +
    esc(q.label) + " " + (up ? "▲" : "▼") + " " + pct + "</span>";
}

// How often each word is written with a capital inside today's headlines (not first word, not Title Case
// headlines) versus in lower case: "City", "Bridge", "Stock" are mostly lower case, so they aren't names.
let caseCache = { items: null, cap: new Map(), low: new Map() };
function caseStats() {
  if (caseCache.items === state.items) return caseCache;
  const cap = new Map(), low = new Map();
  for (const it of state.items) {
    if (it.lang === "ar") continue;
    const ws = cleanHeadline(it.title).match(WORD_RE) || [];
    if (ws.length >= 4 && ws.filter(isCap).length / ws.length >= 0.7) continue; // Title Case: capitals mean nothing
    ws.forEach((w, n) => { if (n === 0) return; const k = termKey(w); const m = isCap(w) ? cap : low; m.set(k, (m.get(k) || 0) + 1); });
  }
  return (caseCache = { items: state.items, cap, low });
}
const CHIP_SKIP = new Set(("south north east west central new united national global international world president minister government former state city breaking live update watch video opinion analysis exclusive " +
  "house senate court police army party state states city county bridge stock stocks market markets teen teens man woman men women boy girl family officials federal capital airport hospital school university church border coast island ceo chief york angeles jersey orleans zealand hampshire carolina dakota").split(" "));
// A two-word name is one when its first word is rarely used without the second ("Jacky Liang", "Kerch Bridge"),
// not two names that happen to sit side by side ("Trump Epstein", "Italy Lampedusa"). "Mamdani-backed" isn't one.
const nameLike = (u) => {
  if (/-\p{Ll}/u.test(u.text)) return false;
  if (u.words.length > 1) {
    const idx = unitsIndex(), n = (idx.get(u.key) || []).length;
    return (idx.get(u.words[0]) || []).length <= n * 2;
  }
  if (CHIP_SKIP.has(u.key)) return false;
  const c = caseStats(), cap = c.cap.get(u.key) || 0, low = c.low.get(u.key) || 0;
  return cap >= 2 && low <= cap * 0.25;
};

// Names in a story to filter by ("Adani", "Bank of Japan"): its two best-ranked names.
function topicChips(item, related) {
  if (item.lang === "ar") return "";
  // Names at least two of the story's outlets use, so one outlet's aside doesn't become a chip. A word that's
  // part of a two-word name they use gives way to it ("Jacky Liang", not "Jacky").
  const names = [];
  const ranked = storyTerms(item, related);
  const pairs = ranked.filter((u) => u.name && u.words.length > 1 && u.srcs.size >= 2 && nameLike(u));
  for (const u of ranked) {
    if (!u.name || u.key.length <= 2 || u.srcs.size < 2 || !nameLike(u)) continue;
    if (u.words.length === 1 && pairs.some((p) => p.words.includes(u.key))) {
      const p = pairs.find((p) => p.words.includes(u.key));
      if (!names.includes(p) && !names.some((n) => n.key.split(" ").some((w) => p.words.includes(w)))) names.push(p);
      if (names.length >= 2) break;
      continue;
    }
    if (names.some((n) => n.key.split(" ").some((w) => u.key.split(" ").includes(w)))) continue; // "Elizabeth Holmes", not also "Elizabeth"
    names.push(u);
    if (names.length >= 2) break;
  }
  return names.map((u) => '<button class="kw-chip sm" data-kw="' + esc(u.text) + '" title="Show every headline that mentions ' + esc(u.text) + '">' + esc(u.text) + "</button>").join("");
}

// Ongoing stories: earlier reports that share at least two of this story's key names, but aren't the same
// event (they'd have been grouped with it), newest first. An index from name to headlines keeps it quick.
let unitIndex = { items: null, map: new Map() };
function unitsIndex() {
  if (unitIndex.items === state.items) return unitIndex.map;
  const map = new Map();
  for (const it of state.items) {
    if (it.lang === "ar" || it.social) continue;
    for (const k of new Set(headlineUnits(it.title).map((u) => u.key))) { let l = map.get(k); if (!l) map.set(k, (l = [])); l.push(it); }
  }
  threadCache.clear();
  unitIndex = { items: state.items, map };
  return map;
}
const threadCache = new Map();
function threadFor(item, related) {
  if (item.lang === "ar") return [];
  const index = unitsIndex();
  const key = item.id + "|" + related.length;
  if (threadCache.has(key)) return threadCache.get(key);
  const keys = storyTerms(item, related).filter((u) => u.name).slice(0, 4).map((u) => u.key);
  const own = new Set([item, ...related].map((i) => i.id));
  const mine = new Set(cachedTokens(item.title));
  const hits = new Map();
  for (const k of keys) for (const it of index.get(k) || []) if (!own.has(it.id) && !hiddenSource(it.source)) hits.set(it, (hits.get(it) || 0) + 1);
  const cands = [...hits].filter(([it, n]) => {
    if (n < 2) return false;
    const toks = cachedTokens(it.title);
    const shared = toks.filter((t) => mine.has(t)).length;
    return !(shared >= 3 || (shared >= 2 && shared / (toks.length + mine.size - shared) >= 0.34)); // same event
  }).map(([it]) => it).sort((a, b) => Date.parse(b.published) - Date.parse(a.published)).slice(0, 60);
  const out = clusterItems(cands).map((c) => ({ lead: [c.item, ...c.related].find(established) || c.item, n: 1 + c.related.length })).slice(0, 6);
  if (threadCache.size > 3000) threadCache.clear();
  threadCache.set(key, out);
  return out;
}
const DAY_FMT = new Intl.DateTimeFormat([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
function threadHTML(thread) {
  if (!thread.length) return "";
  return '<div class="thread"><div class="thread-h">🧵 More on this story</div>' + thread.map((t) =>
    '<div class="r"><span class="ago" title="' + esc(fullTime(t.lead.published)) + '">' + DAY_FMT.format(new Date(t.lead.published)) + "</span>" + srcHTML(t.lead, "button") +
    ' <a dir="auto" href="' + esc(t.lead.url) + '" target="_blank" rel="noopener" data-id="' + t.lead.id + '">' + esc(t.lead.title) + "</a>" + (t.n > 1 ? ' <span class="cov-n">+' + (t.n - 1) + "</span>" : "") + "</div>").join("") + "</div>";
}

// Other outlets' headlines for the same story, one per country first, so different angles come first.
function compareHTML(item, related) {
  const firstOf = new Set([OUTLET_COUNTRY.get(item.source)]);
  const front = [], back = [];
  for (const r of related) {
    const cc = OUTLET_COUNTRY.get(r.source);
    if (cc && !firstOf.has(cc)) { firstOf.add(cc); front.push(r); } else back.push(r);
  }
  const outlets = new Set([item, ...related].map((i) => i.source)).size;
  const countries = new Set([item, ...related].map((i) => OUTLET_COUNTRY.get(i.source)).filter(Boolean)).size;
  return '<div class="related"><div class="thread-h">How ' + outlets + " outlets" + (countries > 1 ? " in " + countries + " countries" : "") + " headlined it</div>" +
    [...front, ...back].map((r) =>
      '<div class="r">' + srcHTML(r, "button") + ' <span class="ago" data-t="' + r.published + '">' + timeAgo(r.published) + '</span><a dir="auto" href="' + esc(r.url) + '" target="_blank" rel="noopener" data-id="' + r.id + '">' + esc(r.title) + " " + mediaIcon(r) + "</a></div>").join("") + "</div>";
}

// Fast-growing stories that aren't Breaking yet: 3+ reports, at least 3 in the last hour.
function developing(item, related) {
  if (related.length < 2) return false;
  const hourAgo = Date.now() - 3600e3;
  return [item, ...related].filter((i) => Date.parse(i.published) >= hourAgo).length >= 3;
}

const RISING_SKIP = new Set("south north east west central new united national global international world president minister government former state city breaking live update watch video opinion analysis exclusive".split(" "));
// Names rising fastest: used in the last hour far more than in the five hours before, by 3+ outlets.
// Only names: a capitalised word that other headlines also use in lower case ("Map:", "Winner", "Foreign")
// isn't one. A one-word name mostly seen inside a two-word one gives way to it ("Hillary", "Clinton" →
// "Hillary Clinton").
const RISING_MIN_OUTLETS = 3;
function risingTerms(n) {
  const now = Date.now();
  const recent = new Map(), before = new Map(), text = new Map(), outlets = new Map(), lower = new Set();
  for (const i of state.items) {
    const age = now - Date.parse(i.published);
    if (age >= 6 * 3600e3 || i.lang === "ar" || hiddenSource(i.source)) continue;
    for (const w of i.title.match(/\b[a-z][a-z’'-]{2,}\b/g) || []) lower.add(w);
    const m = age < 3600e3 ? recent : before;
    const units = headlineUnits(i.title).filter((u) => u.name);
    for (const k of new Set(units.map((u) => u.key))) {
      m.set(k, (m.get(k) || 0) + 1);
      if (m === recent) { let o = outlets.get(k); if (!o) outlets.set(k, (o = new Set())); o.add(i.source); }
    }
    for (const u of units) if (!text.has(u.key)) text.set(u.key, u.text);
  }
  const absorbed = new Set();
  for (const [k, c] of recent) if (k.includes(" ")) for (const w of k.split(" ")) if ((recent.get(w) || 0) <= c * 1.5) absorbed.add(w);
  const out = [];
  for (const [k, c] of recent) {
    if (c < 3 || RISING_SKIP.has(k) || absorbed.has(k) || (outlets.get(k) || new Set()).size < RISING_MIN_OUTLETS) continue;
    if (!k.includes(" ") && lower.has(k)) continue;
    const rate = c / ((before.get(k) || 0) / 5 + 1);
    if (rate >= 1.8) out.push({ key: k, text: text.get(k) || k, c, rate });
  }
  // A two-word name hides its own words ("South Korea" over "Korea").
  out.sort((a, b) => b.rate * Math.log(b.c + 1) - a.rate * Math.log(a.c + 1));
  const chosen = [];
  for (const t of out) {
    if (chosen.some((c) => c.key.split(" ").some((w) => t.key.split(" ").includes(w)))) continue;
    chosen.push(t);
    if (chosen.length >= n) break;
  }
  return chosen;
}
function renderTrendbar() {
  const el = $("trendbar");
  const terms = state.items.length ? risingTerms(8) : [];
  el.hidden = !terms.length;
  if (!terms.length) return;
  const q = state.query.trim().toLowerCase();
  el.innerHTML = '<span class="tb-lab" title="Names used far more in the last hour than in the five before">Rising</span>' + terms.map((t) =>
    '<button class="kw-chip' + (q === t.text.toLowerCase() ? " on" : "") + '" data-kw="' + esc(t.text) + '" title="' + t.c + ' headlines in the last hour">' + esc(t.text) + ' <span class="n">↑' + t.c + "</span></button>").join("");
}

function rowHTML({ item, related }, idx) {
  const cls = ["row"];
  if (idx === state.sel) cls.push("sel");
  if (state.read.has(item.id)) cls.push("read");
  if (state.freshIds.has(item.id)) cls.push("fresh");
  const breaking = state.breakingIds.has(item.id) || related.some((r) => state.breakingIds.has(r.id));
  if (breaking) cls.push("brk");
  const open = state.expanded.has(item.id);
  const topic = topicOf(item);
  const live = isLive(item);
  if (state.density === "compact") return compactRowHTML(item, related, idx, cls, breaking, open, topic, live);
  const cov = coverage(item, related);
  const size = sizeClass(cov.weighted);
  if (size) cls.push(size);
  const img = size ? storyImage(item, related) : "";
  if (img) cls.push("has-img");
  if (state.actsOpen === item.id || state.editTerms === item.id) cls.push("acts-open"); // ✎ open: keep it showing
  // Two short lines: the headline, then "source · +N reports". The rest (exact time, 👍/👎, copies,
  // search links) sits in .acts, shown on hover on a computer or after tapping ⋯ on a phone.
  // In the time-ordered views, "Last hour / Earlier today…" dividers replace the per-row age; Near me's
  // sections have no dividers, so its rows keep a short age.
  let h = '<article class="' + cls.join(" ") + '" id="row-' + idx + '"' + (topic ? ' data-topic="' + topic + '"' : "") + ">";
  if (img) h += '<a class="thumb-link" href="' + esc(item.url) + '" target="_blank" rel="noopener" data-id="' + item.id + '" tabindex="-1" aria-hidden="true">' + imgHTML(img) + "</a>";
  // dir="auto": Arabic headlines read right to left. The summary shows on hover (tap ⋯ on a phone).
  h += '<a class="title" dir="auto" href="' + esc(item.url) + '" target="_blank" rel="noopener" data-id="' + item.id + '"' + (item.summary ? ' title="' + esc(item.summary) + '"' : "") + ">" + (live ? liveTag + " " : "") + titleHTML(item, live) + "</a>";
  // Big stories get a line of what happened, from the first report that has one.
  // Summaries with leftover markup ('" data-large-file="https://…') are skipped.
  const goodSum = (i) => i.summary && !/="|https?:\/\/|\[getty\]/i.test(i.summary);
  const lede = size && !open ? (goodSum(item) ? item : related.find(goodSum)) : null;
  if (lede) h += '<div class="lede" dir="auto">' + esc(lede.summary) + "</div>";
  const thread = open || size ? threadFor(item, related) : [];
  h += '<div class="meta">' + (breaking ? '<span class="brk-tag">Breaking</span>' : developing(item, related) ? '<span class="dev-tag" title="3 or more reports in the last hour">Developing</span>' : "") + srcHTML(item, "button") + mediaIcon(item);
  if (state.cat === "near") h += '<span class="age" data-t="' + item.published + '" title="' + esc(fullTime(item.published)) + '">' + timeAgo(item.published) + "</span>";
  h += placeTag(item, related);
  if (related.length || item.summary || thread.length) {
    const label = related.length ? (open ? "Hide " : "+") + related.length + " report" + (related.length > 1 ? "s" : "") : open ? "Less" : thread.length ? "🧵 More on this" : "More";
    h += '<button class="more" data-toggle="' + item.id + '" aria-expanded="' + open + '">' + label + (related.length ? coverageFlags([item, ...related]) : "") + "</button>";
  }
  h += marketTag(item);
  if (related.length >= 2) h += topicChips(item, related);
  h += '<button class="dots" data-acts="' + item.id + '" aria-expanded="' + (state.actsOpen === item.id) + '" aria-label="More actions" title="Time, 👍 / 👎, search links">⋯</button>';
  h += '<span class="acts"><span class="when" data-t="' + item.published + '" data-clock title="' + esc(fullTime(item.published)) + '">' + timeAgo(item.published) + " · " + hhmm(item.published) + "</span>" +
    rateHTML(item.source) + syndHTML(item) + (state.links ? videoLinks(item, related) : "") +
    (state.actsOpen === item.id && item.summary && !open ? '<span class="acts-sum" dir="auto">' + esc(item.summary) + "</span>" : "") + "</span>";
  h += "</div>";
  if (open) {
    if (item.summary) h += '<div class="summary">' + esc(item.summary) + "</div>";
    if (related.length) h += compareHTML(item, related);
    h += threadHTML(threadFor(item, related));
  }
  return h + "</article>";
}

// Compact: one line per story (time · source · headline · "+N"); details open underneath.
function compactRowHTML(item, related, idx, cls, breaking, open, topic, live) {
  let h = '<article class="' + cls.join(" ") + ' c" id="row-' + idx + '"' + (topic ? ' data-topic="' + topic + '"' : "") + ">";
  h += '<span class="c-time" title="' + esc(fullTime(item.published)) + " (" + timeAgo(item.published) + ' ago)">' + hhmm(item.published) + "</span>";
  h += '<span class="c-src">' + srcHTML(item, "button") + "</span>";
  h += '<a class="title" dir="auto" href="' + esc(item.url) + '" target="_blank" rel="noopener" data-id="' + item.id + '" title="' + esc(item.title) + '">' +
    (breaking ? '<span class="brk-tag">Breaking</span> ' : "") + (live ? liveTag + " " : "") + titleHTML(item, live) + " " + mediaIcon(item) + "</a>";
  { // always there: details hold 👍/👎 too
    const label = related.length ? "+" + related.length : open ? "−" : "…";
    const tip = related.length ? related.length + " more report" + (related.length > 1 ? "s" : "") : "Details, 👍 / 👎";
    h += '<button class="more" data-toggle="' + item.id + '" aria-expanded="' + open + '" title="' + tip + '">' + label + "</button>";
  }
  if (open) {
    h += '<div class="c-open">';
    h += '<div class="meta">' + srcHTML(item, "button") + rateHTML(item.source) + '<span class="when" data-t="' + item.published + '">' + timeAgo(item.published) + "</span>" + syndHTML(item) + "</div>";
    if (item.summary) h += '<div class="summary">' + esc(item.summary) + "</div>";
    if (state.links) h += '<div class="actions">' + videoLinks(item, related) + "</div>";
    if (related.length) h += compareHTML(item, related);
    h += threadHTML(threadFor(item, related));
    h += "</div>";
  }
  return h + "</article>";
}


// ---------- search terms ----------
// The search links under each headline need words that pin the story down without being so literal
// that they find nothing. Five ideas work together:
//  1. Story consensus: words that several of a story's reports use describe the event; one outlet's
//     own phrasing doesn't. Units are scored by how many of the story's sources use them.
//  2. Rarity: a word in hundreds of today's headlines ("Trump", "war") narrows little; one in a few
//     ("Woodford", "Mandeb") pins the story down. Scored by inverse document frequency over the feed.
//  3. Cleaning: headline labels ("From Breakingviews -", "COMMENTARY:", "LIVE:", "| Firstpost") go;
//     names stay whole ("Bab el-Mandeb", "South Korea"); spellings are unified (Türkiye → Turkey).
//  4. Each site gets its own syntax and number of words (below).
//  5. You can change the words: ✎ in a headline's actions shows them as chips to switch on or off.

// Filler words and weak verbs that never make a good search term.
const SEARCH_STOP = new Set(("the and for are was were has had have his her its our not but all any can out who how why what when where new one two " +
  "says said say tell tells told after over amid amidst report reports video videos watch live latest update updates breaking exclusive analysis opinion " +
  "will would could should than then them they this that these those with from into onto about against more most " +
  "plan plans set sets get gets make makes take takes hit hits seek seeks warn warns urge urges call calls vow vows eye eyes face faces look looks " +
  "launch launches secure secures weigh weighs announce announced announces speak speaks hold holds held reach reaching reached see sees come comes " +
  "move moves back backs push pushes probe probes split splits buy buys sell sells worth million millions billion billions percent per cent " +
  "put puts faced faces goes going gets got give gives given show shows shown keep keeps kept " +
  "people time times days year years week weeks month months first last next amid during while still also just only very much many " +
  "three four five six seven eight nine ten dozens hundreds thousands " +
  "here there now today tonight morning evening news story stories photo photos images pictures shorts").split(" "));
// Titles in front of a name ("Rep. Ilhan Omar"): dropped so the name itself is the search term.
const HONORIFICS = new Set("rep sen gov pres mr mrs ms dr st lt gen col sgt capt prof sheikh hon".split(" "));
const WEAK_OPENERS = new Set("former green red orange yellow amber new top big major senior acting interim early late deadly fatal huge massive second third final key".split(" "));

// Headline labels and show names that aren't part of the story.
const LABEL_RES = [
  /^\s*from\s+[\p{L} ]{2,30}?\s+-\s+/iu, // "From Breakingviews - "
  /^\s*(breakingviews|commentary|analysis|opinion|explainer|exclusive|live|watch|video|breaking|factbox|instant view|insight|editorial|update\s*\d*)\s*[-:–—|]+\s*/i,
];
function cleanHeadline(title) {
  let t = title;
  for (let i = 0; i < 4; i++) for (const re of LABEL_RES) t = t.replace(re, "");
  const pipe = t.split(/\s+\|\s+/); // "Story | Firstpost", "Story | AJ #shorts"
  if (pipe.length > 1 && pipe[0].length >= 20) t = pipe[0];
  return t.replace(/#[\p{L}\p{N}_]+/gu, " ").replace(/\s+/g, " ").trim() || title;
}

// One spelling per name, so different outlets' versions count as the same word.
const SYNONYMS = { "türkiye": "turkey", "turkiye": "turkey", "houthis": "houthi", "kiev": "kyiv", "u.s": "us", "usa": "us", "u.k": "uk" };
// X understands OR, so it gets both spellings.
const X_VARIANTS = { turkey: "(Turkey OR Türkiye)", kyiv: "(Kyiv OR Kiev)", houthi: "(Houthi OR Houthis)" };
const CONNECTORS = new Set("al el de du da di bin ibn van von der la le".split(" "));
const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}’'.\-]*/gu;
const isCap = (w) => /^\p{Lu}/u.test(w);
const termKey = (w) => { const k = w.toLowerCase().replace(/[’']s$/, "").replace(/\.$/, ""); return SYNONYMS[k] || k; };

// A headline's candidate terms: single words, plus two-word names ("South Korea", "Bab el-Mandeb").
function headlineUnits(title) {
  const ws = (cleanHeadline(title).match(WORD_RE) || [])
    .map((w) => w.replace(/[’']s$/i, "").replace(/^[’'.\-]+|[’'.\-]+$/g, "")) // "View'" → "View", "Omar's" → "Omar"
    .filter((w) => w && !HONORIFICS.has(w.toLowerCase()));
  const titleCase = ws.length >= 4 && ws.filter(isCap).length / ws.length >= 0.7; // capitals mean nothing there
  const good = (w) => {
    const k = termKey(w);
    return !STOP.has(k) && !SEARCH_STOP.has(k) && !/^\d/.test(k) && (k.length >= 3 || (k.length === 2 && w === w.toUpperCase()));
  };
  const out = [];
  ws.forEach((w, i) => {
    if (good(w)) out.push({ key: termKey(w), text: w, words: [termKey(w)], name: isCap(w) && !titleCase && !(i === 0 && WEAK_OPENERS.has(w.toLowerCase())), pos: i });
  });
  if (!titleCase) {
    for (let i = 0; i < ws.length - 1; i++) {
      let a = ws[i], b = ws[i + 1], j = i + 1;
      if (CONNECTORS.has(b.toLowerCase()) && i + 2 < ws.length) { b = b + " " + ws[i + 2]; j = i + 2; } // "Bab el Mandeb"
      const last = ws[j];
      if (!isCap(a) || !isCap(last) || (i === 0 && WEAK_OPENERS.has(a.toLowerCase()))) continue;
      if (j + 1 < ws.length && isCap(ws[j + 1])) continue; // part of a longer run: too literal to quote
      if (i > 0 && isCap(ws[i - 1]) && !(i === 1 && WEAK_OPENERS.has(ws[0].toLowerCase()))) continue;
      const parts = (a + " " + b).split(" ");
      if (!parts.every((p) => CONNECTORS.has(p.toLowerCase()) || good(p))) continue;
      out.push({ key: parts.map(termKey).join(" "), text: a + " " + b, words: parts.filter((p) => !CONNECTORS.has(p.toLowerCase())).map(termKey), name: true, pos: i });
    }
  }
  return out;
}

// How many of today's headlines use each word (for rarity), rebuilt when the feed changes.
let dfCache = { items: null, map: new Map(), n: 1 };
function docFreq() {
  if (dfCache.items === state.items) return dfCache;
  const map = new Map();
  for (const it of state.items) for (const k of new Set((cleanHeadline(it.title).match(WORD_RE) || []).map(termKey))) map.set(k, (map.get(k) || 0) + 1);
  termCache.clear(); // scores depend on these counts
  return (dfCache = { items: state.items, map, n: state.items.length || 1 });
}

// All of a story's candidate terms, best first.
const termCache = new Map();
function storyTerms(item, related) {
  const reports = [item, ...related].slice(0, 30);
  const df = docFreq(); // first, so a changed feed clears the cache
  const cacheKey = item.id + "|" + reports.length;
  if (termCache.has(cacheKey)) return termCache.get(cacheKey);
  const sources = new Set(reports.map((r) => r.source)).size;
  const stats = new Map();
  reports.forEach((r, ri) => {
    for (const u of headlineUnits(r.title)) {
      let s = stats.get(u.key);
      if (!s) stats.set(u.key, (s = { ...u, srcs: new Set(), pos: ri === 0 ? u.pos : 1000 + u.pos }));
      s.srcs.add(r.source);
      if (ri === 0 && s.pos >= 1000) { s.pos = u.pos; s.text = u.text; }
      s.name = s.name || u.name;
    }
  });
  for (const s of stats.values()) {
    const d = Math.min(...s.words.map((w) => df.map.get(w) || 1));
    const rarity = Math.log((df.n + 1) / (d + 1)) + 0.1;
    const shared = sources > 1 ? s.srcs.size / sources : 1; // 1: consensus across the story's sources
    s.score = rarity * (0.4 + shared) * (s.name ? 1.25 : 1) * (s.words.length > 1 ? 1.3 : 1);
  }
  const ranked = [...stats.values()].sort((a, b) => b.score - a.score);
  if (termCache.size > 5000) termCache.clear();
  termCache.set(cacheKey, ranked);
  return ranked;
}

// The best terms within a word budget, in headline order; a name blocks its own words.
// must: a term that has to be in (the country the headline names), placed first.
function pickTerms(ranked, budget, must) {
  const chosen = [], used = new Set();
  let n = 0;
  for (const u of must ? [must, ...ranked.filter((x) => x !== must)] : ranked) {
    if (u.words.some((w) => used.has(w)) || n + u.words.length > budget) continue;
    chosen.push(u);
    u.words.forEach((w) => used.add(w));
    n += u.words.length;
    if (n >= budget) break;
  }
  return chosen.sort((a, b) => a.pos - b.pos);
}

// 4. Per site: how many words, and its own syntax. Each link asks for the newest results the site allows.
// YouTube no longer sorts by date (even its "Recently uploaded" chip ranks by relevance), so its link uses an
// upload-date filter: "last hour" for a busy fresh story (live streams and minutes-old uploads first), else
// "this week", because the last-hour filter finds nothing on a quiet story.
const YT_HOUR = "EgIIAQ%253D%253D", YT_WEEK = "EgIIAw%253D%253D";
const SEARCH_SITES = [
  { name: "X", words: 4, quote: true, or: true, url: (q) => "https://x.com/search?q=" + encodeURIComponent(q + " -filter:replies") + "&f=live" },
  { name: "YouTube", words: 3, url: (q, ctx) => "https://www.youtube.com/results?search_query=" + encodeURIComponent(q) + "&sp=" + (ctx.hot ? YT_HOUR : YT_WEEK),
    tip: (ctx) => (ctx.hot ? "uploaded in the last hour (busy story)" : "uploaded this week") },
  { name: "Google News", words: 4, quote: true, url: (q, ctx) => "https://www.google.com/search?q=" + encodeURIComponent(q) + "&tbm=nws&tbs=" + (ctx.ageH < 20 ? "qdr:d," : "qdr:w,") + "sbd:1",
    tip: (ctx) => (ctx.ageH < 20 ? "past 24 hours" : "past week") + ", newest first" },
  // Bing News as a fallback: Google sends whole networks (shared mobile / CGNAT IPs) to its "unusual traffic" page.
  { name: "Bing News", words: 4, quote: true, url: (q, ctx) => "https://www.bing.com/news/search?q=" + encodeURIComponent(q) + "&qft=" + encodeURIComponent('sortbydate="1" interval="' + (ctx.ageH < 20 ? 7 : 8) + '"') + "&form=YFNR",
    tip: (ctx) => (ctx.ageH < 20 ? "past 24 hours" : "past week") + ", newest first" },
  { name: "Yandex Video", words: 4, url: (q) => "https://yandex.com/video/search?text=" + encodeURIComponent(q) + "&how=tm", tip: () => "newest first" },
  { name: "Bilibili", words: 2, url: (q) => "https://www.bilibili.tv/en/search-result?q=" + encodeURIComponent(q), tip: () => "by relevance (no date sort)" },
];
function siteQuery(units, site) {
  return units.map((u) => (site.or && X_VARIANTS[u.key]) || (site.quote && u.text.includes(" ") ? '"' + u.text + '"' : u.text)).join(" ");
}

// 5. Your own picks per story, from the ✎ chips: story id → Set of term keys.
const termEdits = new Map();

// The country a headline names is the search's anchor, even when it's common today ("Saudi" is in
// hundreds of headlines, but "Strikes Put Economy Pressure" without it finds anything). Only when the
// headline itself says it (item.geo can also come from the outlet's home country).
function anchorTerm(item, ranked) {
  for (const code of item.geo || []) {
    const name = countryName(code).toLowerCase();
    const cand = ranked.filter((u) => u.pos < 1000 && (name === u.key || name.startsWith(u.key + " ") || (u.key.length >= 4 && (u.key.startsWith(name) || name.startsWith(u.key)))));
    if (cand.length) return cand.sort((a, b) => b.words.length - a.words.length || b.score - a.score)[0];
  }
  return null;
}

function videoLinks(item, related = []) {
  const ageH = (Date.now() - Date.parse(item.published)) / 3600e3;
  const ctx = { ageH, hot: ageH < 3 && (related.length >= 1 || state.breakingIds.has(item.id)) };
  const ranked = storyTerms(item, related);
  if (!ranked.length) return "";
  const edited = termEdits.get(item.id);
  const mine = edited ? ranked.filter((u) => edited.has(u.key)).sort((a, b) => a.pos - b.pos) : null;
  const must = anchorTerm(item, ranked);
  let h = '<span class="vids"><span class="vlab">Search:</span>' + SEARCH_SITES.map((site) => {
    const units = mine && mine.length ? mine : pickTerms(ranked, site.words, must);
    const q = siteQuery(units, site);
    return '<a href="' + esc(site.url(q, ctx)) + '" target="_blank" rel="noopener" title="' + esc(site.name + ": " + q + (site.tip ? " · " + site.tip(ctx) : "")) + '">' + site.name + "</a>";
  }).join("");
  const open = state.editTerms === item.id;
  h += '<button class="term-edit" data-edit-terms="' + item.id + '" aria-expanded="' + open + '" title="Choose the search words">✎</button></span>';
  if (open) {
    const on = new Set((mine && mine.length ? mine : pickTerms(ranked, 4, must)).map((u) => u.key));
    const onWords = new Set(ranked.filter((u) => on.has(u.key)).flatMap((u) => u.words));
    const offer = ranked.filter((u) => !on.has(u.key) && !u.words.some((w) => onWords.has(w))).slice(0, 6); // not "+ Saudi" next to "Saudi Arabia"
    const chip = (u, isOn) => '<button class="term' + (isOn ? " on" : "") + '" data-term="' + esc(u.key) + '" data-term-id="' + item.id + '" aria-pressed="' + isOn + '">' + (isOn ? "" : "+ ") + esc(u.text) + "</button>";
    h += '<span class="terms"><span class="vlab">Words:</span>' + ranked.filter((u) => on.has(u.key)).sort((a, b) => a.pos - b.pos).map((u) => chip(u, true)).join("") +
      offer.map((u) => chip(u, false)).join("") + (edited ? '<button class="term reset-terms" data-term-reset="' + item.id + '">↺ auto</button>' : "") + "</span>";
  }
  return h;
}

function toggleTerm(id, key) {
  const story = state.view.find((s) => s.item.id === id);
  if (!story) return;
  const ranked = storyTerms(story.item, story.related);
  const cur = termEdits.get(id) || new Set(pickTerms(ranked, 4, anchorTerm(story.item, ranked)).map((u) => u.key));
  if (cur.has(key)) cur.delete(key); else cur.add(key);
  termEdits.set(id, cur);
  render();
}

function renderStaged(n) {
  const el = $("staged");
  el.hidden = !n;
  el.textContent = "↑ " + n + " new headline" + (n === 1 ? "" : "s");
}

function renderCats() {
  const cats = $("cats");
  cats.innerHTML = CATS.map(([k, label]) => '<button data-cat="' + k + '" aria-pressed="' + (state.cat === k) + '">' + label + '<span class="n"></span></button>').join("");
  // On narrow screens the tab row scrolls: its right edge fades until you reach the end.
  if (!cats.dataset.fade) { cats.dataset.fade = "1"; cats.addEventListener("scroll", fadeCats, { passive: true }); window.addEventListener("resize", fadeCats); }
  const on = cats.querySelector('[aria-pressed="true"]');
  if (on && cats.scrollWidth > cats.clientWidth) on.scrollIntoView({ block: "nearest", inline: "nearest" });
  fadeCats();
  renderCatCounts();
  const note = $("srcfilter");
  note.hidden = !state.source;
  note.innerHTML = state.source ? "Showing only <b>" + esc(state.source) + '</b><button class="chip" id="clear-src">✕ Show all sources</button>' : "";
}

// Top's count is its stories, worked out like Top itself (whichever tab is open), once per feed / setting change.
let topCountCache = { items: null, key: "", n: 0 };
function topCount() {
  if (!state.cluster) return 0;
  const key = state.hours + "|" + state.lang + "|" + JSON.stringify(state.ratings) + "|" + [...state.breakingIds].length;
  if (topCountCache.items === state.items && topCountCache.key === key) return topCountCache.n;
  const since = Date.now() - state.hours * 3600e3;
  const list = state.items.filter((i) => Date.parse(i.published) >= since && !hiddenSource(i.source) && langOk(i) && i.category !== "local" && !feature(i));
  topCountCache = { items: state.items, key, n: clusterItems(list).filter(keepInTop).length };
  return topCountCache.n;
}

function fadeCats() {
  const c = $("cats");
  c.classList.toggle("more-right", c.scrollLeft + c.clientWidth < c.scrollWidth - 4);
}

function renderCatCounts() {
  const counts = {};
  const since = Date.now() - state.hours * 3600e3;
  for (const i of state.items) {
    if (Date.parse(i.published) < since || hiddenSource(i.source) || !langOk(i)) continue;
    if (state.country && ringOf(i.geo) === 0) counts.near = (counts.near || 0) + 1; // your country's count
    if (i.category === "local") continue;
    if (soft(i)) counts.culture = (counts.culture || 0) + 1;
    if (!(i.category === "top" && soft(i))) counts[i.category] = (counts[i.category] || 0) + 1;
    if (i.media === "video") counts.video = (counts.video || 0) + 1;
  }
  document.querySelectorAll("#cats button").forEach((b) => {
    const k = b.dataset.cat;
    b.querySelector(".n").textContent = k === "all" || k === "big" || (k === "near" && !state.country) ? "" : k === "top" ? topCount() || "" : counts[k] || 0;
  });
}

function renderPlace() {
  const sel = $("country");
  if (!sel.options.length) {
    const codes = Object.keys(GEO).sort((a, b) => countryName(a).localeCompare(countryName(b)));
    sel.innerHTML = '<option value="">🌐 Anywhere</option>' + codes.map((c) => '<option value="' + c + '">' + esc(countryName(c)) + "</option>").join("");
  }
  sel.value = state.country || "";
  $("hours").value = String(state.hours);
}

function renderButtons() {
  const press = (id, on) => $(id).setAttribute("aria-pressed", on);
  press("btn-auto", state.auto);
  press("btn-snd", state.sound);
  press("btn-alerts", state.alerts);
  press("btn-video", state.links);
  press("btn-heat", state.panel === "heat");
  press("btn-sources", state.panel === "sources");
  press("btn-help", state.panel === "help");
  document.querySelectorAll("#density button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === state.density));
  $("feed").classList.toggle("compact", state.density === "compact");
  $("btn-density").setAttribute("aria-pressed", state.density === "compact");
  $("btn-density").textContent = state.density === "compact" ? "☰" : "≡";
  document.querySelectorAll("#view button").forEach((b) => b.setAttribute("aria-pressed", (b.dataset.v === "grouped") === state.cluster));
  $("interval").value = String(state.interval);
  $("interval").disabled = !state.auto;
  document.querySelectorAll("#lang button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === state.lang));
  document.querySelectorAll("#textsize button").forEach((b) => b.setAttribute("aria-pressed", +b.dataset.v === state.textSize));
}

function renderAll() {
  renderPlace();
  renderButtons();
  renderCats();
  renderPanel();
  render();
}

function renderPanel() {
  const p = $("panel");
  p.hidden = !state.panel;
  if (!state.panel) return;
  if (state.panel === "help") p.innerHTML = helpHTML();
  else if (state.panel === "sources") p.innerHTML = sourcesHTML();
  else p.innerHTML = heatHTML();
}

function helpHTML() {
  const rows = [["j / k", "Next / previous headline"], ["o / enter", "Open the selected headline"], ["space / t", "Show / hide more reports, how each outlet headlined it, and earlier in the story"], ["m", "Hide the selected headline's outlet (👎)"], ["l", "👍 the selected headline's outlet"], ["[ / ]", "Previous / next tab"], ["g", "Back to the top"], ["/", "Search"], ["esc", "Clear search, close a panel"], ["x", "↺ Reset the view"], ["r", "Refresh now"], ["n", "Show new headlines"], ["b", "Jump to the top breaking story"], ["a", "Breaking-news alerts on / off"], ["c", "Grouped / all posts"], ["d", "Comfortable / compact"], ["v", "Search links on / off"], ["h", "Trends"], ["s", "Sources"], ["?", "This help"]];
  return '<div class="panel-grid"><div><h2>Keyboard shortcuts</h2>' + rows.map(([k, d]) => '<div class="help-row"><kbd>' + k + "</kbd><span>" + d + "</span></div>").join("") + "</div>" +
    "<div><h2>How it works</h2><p>Headlines come from about 130 public sources (news sites' RSS feeds, YouTube channels, public Telegram channels and Bluesky accounts) plus Google News searches for nearly 50 countries. A GitHub Action collects them every ~5 minutes.</p>" +
    "<p><b>📍 Near me</b> starts with your country (from your device's time zone; change it with the 📍 menu), then its neighbourhood, its region and the rest of the world, each newest first. Countries come from the places named in each headline, or the outlet's home country.</p>" +
    "<p>When several outlets run the same wire story word for word, only the earliest is shown, marked <b>via Reuters</b> (or AP…) and <b>+N copies</b>. <b>Grouped</b> puts different reports of the same story together. A story is marked <b>Breaking</b> when " + BREAK_MIN_SOURCES + " or more different sources report it within " + BREAK_WINDOW_H + " hours and the latest report is under " + BREAK_FRESH_MIN + " minutes old.</p>" +
    "<p>Each headline shows its source and how many reports it has. Hover over it (or tap <b>⋯</b> on a phone) for the exact time, 👍 / 👎 and search links. Layout, time range, alerts, Trends and Sources are under <b>⚙ View</b>.</p>" +
    "<p><b>👍</b> a source to make its reports lead their stories; <b>👎</b> one to hide it. Ratings stay in this browser only (no account). Manage them under Sources.</p>" +
    "<p><b>Reading the list:</b> bigger headlines are covered by more outlets, and the biggest get a picture and a line of what happened. The coloured strip on the left is the topic: <span class=\"tk\" data-topic=\"conflict\">conflict</span> <span class=\"tk\" data-topic=\"politics\">politics</span> <span class=\"tk\" data-topic=\"biz\">business</span> <span class=\"tk\" data-topic=\"tech\">tech</span> <span class=\"tk\" data-topic=\"science\">science &amp; health</span> <span class=\"tk\" data-topic=\"disaster\">disasters</span> <span class=\"tk\" data-topic=\"sport\">sport</span> <span class=\"tk\" data-topic=\"culture\">culture</span>. The flags next to <b>+N reports</b> show where the covering outlets are based; a 📍 flag and name show where the story happens. <b>Developing</b> means 3 or more reports in the last hour. <b>Rising</b> names are used far more in the last hour than before. Business headlines show the day's move of the market they mention. Sport and celebrity news is under <b>⚽ Sports &amp; culture</b>, and only stays in Top when 6 or more outlets cover it.</p>" +
    "<p><b>Top</b> has stories two or more outlets report (or outlets in three countries, from any section), plus single reports an agency or major outlet marks breaking or exclusive; within each hour block the most widely covered come first. Features, columns, quizzes and newsletters stay in All. <b>🔥 Biggest</b> is the 15 most widely covered stories of the last 24 hours. <b>▶ video</b> means the report is a video.</p>" +
    "<p>Markers next to a source: <b>WIRE</b> a news agency; a name in <i>grey italics</i> is a lesser-known outlet found through Google News (counts less towards Top stories and Breaking); <b>TG</b> / <b>BSKY</b> social posts, unverified (shown in OSINT; elsewhere hover over the name); 🔒 usually needs a subscription. Click a source's name to show only that source.</p>" +
    "<p>Under <b>⚙ View</b>: headlines in English, العربية or both; text size; and <b>📲 Install app</b> to add the site to your home screen. <b>🔔 Alerts</b> notify you while the page is open. For alerts with the page closed, on any phone or computer (iPhone included), use <b>📣 Phone alerts</b>: install the free <a href=\"https://ntfy.sh\" target=\"_blank\" rel=\"noopener\">ntfy</a> app and subscribe to <b>news-sala-company-breaking</b>, or open that page in a browser and allow notifications. No account needed; each breaking story is sent once.</p>" +
    "<p><b>↺ Reset</b> clears the search and filters, closes everything and goes back to the default view. Your location, ratings, theme, alerts and sound stay as they are.</p></div></div>";
}

function sourcesHTML() {
  const d = state.data;
  if (!d) return "<h2>Sources</h2><p>No data yet.</p>";
  // Your ratings first, including outlets that only appear through Google News.
  const rated = Object.keys(state.ratings).sort((a, b) => state.ratings[b] - state.ratings[a] || a.localeCompare(b));
  const mark = (name) => (rating(name) > 0 ? "👍" : rating(name) < 0 ? "👎" : "·");
  let h = "<h2>Your ratings</h2>" + (rated.length
    ? '<div class="src-list">' + rated.map((name) => '<div class="src-row rated"><span>' + mark(name) + "</span><span>" + esc(name) + "</span>" + rateHTML(name) + "</div>").join("") + "</div>"
    : "<p>None yet. 👍 a source to make its reports lead their stories, 👎 to hide it. Ratings stay in this browser only.</p>");
  // Finance and SEO bots hidden for everyone unless you un-hide them (👎 again to show).
  h += '<h3 style="margin-top:14px">Hidden by default</h3><p>Automated finance and SEO sites that Google News surfaces. Tap 👎 to show one.</p>' +
    '<div class="src-list">' + [...DEFAULT_HIDDEN].filter((n) => !(n in state.ratings)).map((name) => '<div class="src-row rated"><span>👎</span><span>' + esc(name) + "</span>" + rateHTML(name) + "</div>").join("") + "</div>";
  // Each name once (several feeds can share one, like "NYT"): worst status first.
  const byName = new Map();
  for (const s of d.sources) {
    const cur = byName.get(s.name);
    if (!cur) byName.set(s.name, { ...s });
    else { cur.count += s.count; if (!s.ok) { cur.ok = false; cur.error = s.error; cur.parked = cur.parked || s.parked; } }
  }
  const all = [...byName.values()];
  const rank = (s) => (s.parked ? 0 : !s.ok ? 1 : s.count === 0 ? 2 : 3);
  const rows = all.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const failing = all.filter((s) => !s.ok).length, quiet = all.filter((s) => s.ok && !s.count).length, parked = all.filter((s) => s.parked).length;
  h += '<h2 style="margin-top:18px">Sources · ' + (all.length - failing) + " of " + all.length + " working" + (quiet ? " (" + quiet + " quiet)" : "") + (parked ? " · " + parked + " set aside" : "") + ' <span class="count">· updated ' + timeAgo(d.generated_at) + " ago</span></h2>" +
    (parked ? "<p>Sources failing for over a day are <b>set aside</b>: checked every 6 hours instead of every 5 minutes, and back automatically once they work.</p>" : "") +
    '<div class="src-list">' + rows.map((s) => '<div class="src-row"><span class="' + (!s.ok ? "bad-c" : s.count ? "ok-c" : "q-c") + '" title="' + (s.parked ? "set aside" : !s.ok ? "failing" : s.count ? "working" : "quiet") + '">' + (s.parked ? "⏸" : !s.ok ? "✕" : s.count ? "●" : "○") + "</span><span>" + esc(s.name) +
      (s.type ? ' <span class="plat">' + ({ telegram: "TG", bluesky: "BSKY", youtube: "YT" }[s.type] || s.type) + "</span>" : "") +
      "</span>" + rateHTML(s.name) + '<span class="num">' + s.count + "</span>" + (s.error ? '<span class="err">' + esc((s.parked ? "set aside: " : "") + s.error) + "</span>" : "") + "</div>").join("") + "</div>";
  return h;
}

// Most-used words in the last 6 hours' headlines (Trends panel and the side panel).
function trendingTerms(n) {
  const now = Date.now();
  const counts = new Map();
  for (const i of state.items) {
    if (now - Date.parse(i.published) >= 6 * 3600e3 || hiddenSource(i.source) || !langOk(i)) continue;
    for (const t of tokens(i.title)) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return [...counts].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, n);
}

function heatHTML() {
  const now = Date.now();
  const top = trendingTerms(18);
  const max = top.length ? top[0][1] : 1;
  let kw = "<div><h2>Trending terms</h2><h3>Most-used words in headlines, last 6 hours. Click one to search.</h3>";
  kw += top.length ? top.map(([t, n]) => '<div class="kw" data-kw="' + esc(t) + '"><span class="kw-label">' + esc(t) + '</span><div class="bar" style="width:' + Math.max(4, (n / max) * 100) + '%"></div><span class="num">' + n + "</span></div>").join("") : "<p>Not enough data yet.</p>";
  kw += "</div>";

  const hours = 24, cats = CATS.slice(1);
  const grid = cats.map(() => new Array(hours).fill(0));
  let peak = 1;
  for (const i of state.items) {
    const h = Math.floor((now - Date.parse(i.published)) / 3600e3);
    const c = cats.findIndex(([k]) => k === i.category);
    if (h >= 0 && h < hours && c >= 0) peak = Math.max(peak, ++grid[c][hours - 1 - h]);
  }
  const shade = (v) => "var(--heat-" + (v === 0 ? 0 : Math.min(4, 1 + Math.floor((v / peak) * 3.999))) + ")";
  let hm = '<div><h2>Volume by category</h2><h3>Headlines per hour, last 24 hours (newest on the right)</h3><div class="heat" style="grid-template-columns:auto repeat(' + hours + ',1fr)">';
  cats.forEach(([, label], c) => {
    hm += '<span class="lbl">' + label + "</span>";
    for (let h = 0; h < hours; h++) {
      const v = grid[c][h];
      hm += '<span class="cell" title="' + label + ": " + v + " headline" + (v === 1 ? "" : "s") + ", " + (hours - h) + 'h ago" style="background:' + shade(v) + '"></span>';
    }
  });
  hm += "</div></div>";
  return '<div class="panel-grid">' + kw + hm + "</div>";
}

function updateFreshness() {
  const d = state.data;
  if (!d) return;
  const age = (Date.now() - Date.parse(d.generated_at)) / 60000;
  const ok = d.sources.filter((s) => s.ok).length;
  $("dot").className = "dot " + (age < 20 ? "ok" : age < 60 ? "warn" : "bad");
  $("fresh").innerHTML = "<b>Updated " + timeAgo(d.generated_at) + " ago</b> · " + ok + " of " + d.sources_total + " sources" +
    (state.filling ? " · loading the rest of the day…" : "");
  if (age >= 60) showError("Updates are running late: the last one was " + timeAgo(d.generated_at) + " ago. Showing the last ones published.");
}

function showError(msg) {
  const el = $("error");
  el.hidden = !msg;
  el.textContent = msg ? "⚠ " + msg : "";
}

// ---------- helpers ----------

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function catLabel(k) {
  const c = CATS.find(([key]) => key === k);
  return c ? c[1] : k;
}

function timeAgo(iso) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  return h < 48 ? h + "h" + (h < 6 && m % 60 ? " " + (m % 60) + "m" : "") : Math.floor(h / 24) + "d";
}

// Times are shown in the reader's own time zone and clock style (24h or am/pm), from the browser's settings.
const TIME_FMT = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit" });
const FULL_FMT = new Intl.DateTimeFormat([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
const CLOCK_FMT = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
function hhmm(iso) { return TIME_FMT.format(new Date(iso)); }
function fullTime(iso) { return FULL_FMT.format(new Date(iso)); }

const hueCache = new Map();
function srcHue(name) {
  if (!hueCache.has(name)) {
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    hueCache.set(name, h % 360);
  }
  return hueCache.get(name);
}

let audio;
function beep(freq = 880, times = 1) {
  try {
    audio = audio || new AudioContext();
    for (let k = 0; k < times; k++) {
      const t0 = audio.currentTime + k * 0.18;
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.05, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
      o.connect(g).connect(audio.destination);
      o.start(t0);
      o.stop(t0 + 0.15);
    }
  } catch { /* audio unavailable */ }
}

function markRead(id) {
  state.read.add(id);
  store.set("read", [...state.read].slice(-1500));
}

function select(idx) {
  if (!state.view.length) return;
  state.sel = Math.max(0, Math.min(state.view.length - 1, idx));
  document.querySelectorAll(".row.sel").forEach((r) => r.classList.remove("sel"));
  const row = $("row-" + state.sel);
  if (row) {
    row.classList.add("sel");
    const top = row.getBoundingClientRect().top, hdr = $("top").getBoundingClientRect().bottom;
    if (top < hdr + 4 || top > window.innerHeight - 60) row.scrollIntoView({ block: "center" });
  }
}

// Show a story in the feed: clear filters, expand its group and select it.
// Show a story in the feed, staying in the current view when it's there (opening Near me's sections if it
// sits past their first 8), else switching to All.
function jumpTo(id) {
  applyPending();
  const at = () => state.view.findIndex((s) => s.item.id === id || s.related.some((r) => r.id === id));
  render();
  let idx = at();
  if (idx < 0 && state.cat === "near") { [0, 1, 2, 3].forEach((n) => state.sectionsOpen.add(n)); render(); idx = at(); }
  if (idx < 0) {
    state.cat = "all"; state.source = null; state.query = ""; $("search").value = "";
    renderCats();
    render();
    idx = at();
  }
  if (idx < 0) return;
  state.expanded.add(state.view[idx].item.id);
  render();
  select(idx);
  $("row-" + idx).scrollIntoView({ block: "center" });
}

// ↺ Reset: back to the default view in one click.
function reset() {
  Object.assign(state, DEFAULTS, { source: null, query: "", panel: null, sel: -1 });
  state.expanded.clear();
  state.topHidden = false;
  store.set("top-hidden", false);
  state.sectionsOpen.clear();
  state.read.clear();
  for (const [k, v] of Object.entries(DEFAULTS)) store.set(k, v);
  store.set("read", []);
  $("search").value = "";
  $("search").blur();
  applyPending();
  schedule();
  renderAll();
  window.scrollTo({ top: 0 });
}

function togglePanel(name) {
  state.panel = state.panel === name ? null : name;
  renderButtons();
  renderPanel();
}

function toggleExpand(id) {
  if (state.expanded.has(id)) state.expanded.delete(id); else state.expanded.add(id);
  render();
}

function setCluster(on) {
  state.cluster = on;
  store.set("cluster", on);
  state.sel = -1;
  renderButtons();
  render();
}

function setDensity(d) {
  state.density = d;
  store.set("density", d);
  renderButtons();
  render();
  if (state.sel >= 0) select(state.sel);
}

async function toggleAlerts() {
  if (!state.alerts && "Notification" in window && Notification.permission === "default") {
    try { await Notification.requestPermission(); } catch { /* ignore */ }
  }
  state.alerts = !state.alerts;
  if (state.alerts && "Notification" in window && Notification.permission === "denied") {
    showError("Notifications are blocked for this site in your browser settings. Breaking stories will still show at the top, and beep if Sound is on.");
  }
  store.set("alerts", state.alerts);
  renderButtons();
  backgroundAlerts(state.alerts);
}

// ---------- installed app & background alerts (sw.js) ----------

let swReg = null;
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").then((r) => { swReg = r; if (state.alerts) backgroundAlerts(true); }).catch(() => {});
}
// Periodic Background Sync lets an installed app check breaking.json while closed. Only Chromium browsers
// offer it, only for installed apps, and they decide how often it runs (a few times a day at most).
async function backgroundAlerts(on) {
  try {
    if (!swReg || !("periodicSync" in swReg)) return;
    if (!on) { await swReg.periodicSync.unregister("breaking"); return; }
    const perm = await navigator.permissions.query({ name: "periodic-background-sync" });
    if (perm.state === "granted") await swReg.periodicSync.register("breaking", { minInterval: 30 * 60e3 });
  } catch { /* not supported here: alerts work while the page is open */ }
}
// Install button: Chrome / Edge / Android offer an install prompt; iPhone uses Share → Add to Home Screen.
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; $("btn-install").hidden = false; });
window.addEventListener("appinstalled", () => { $("btn-install").hidden = true; installPrompt = null; });
if (/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone) $("btn-install").hidden = false;
$("btn-install").onclick = async () => {
  if (installPrompt) { installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; $("btn-install").hidden = true; }
  else showError("To install on iPhone or iPad: tap Share, then “Add to Home Screen”.");
};

function setLang(lang) {
  state.lang = lang;
  store.set("lang", lang);
  state.sel = -1;
  renderButtons();
  load(false).then(() => { state.items = combined(); render(); }); // fetches ar.json the first time Arabic is on
}

function setTextSize(z) {
  state.textSize = z;
  store.set("text-size", z);
  document.documentElement.style.setProperty("--zoom", z);
  renderButtons();
}

function applyTheme(th) {
  state.theme = th;
  if (th) document.documentElement.dataset.theme = th; else delete document.documentElement.dataset.theme;
  $("btn-theme").textContent = THEME_LABEL[th];
  store.set("theme", th);
}

// ---------- events ----------

$("btn-fetch").onclick = () => load(true);
$("btn-reset").onclick = reset;
$("btn-density").onclick = () => setDensity(state.density === "compact" ? "comfortable" : "compact");
$("btn-theme").onclick = () => applyTheme(THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length]);
$("btn-auto").onclick = () => { state.auto = !state.auto; store.set("auto", state.auto); renderButtons(); schedule(); };
$("interval").onchange = (e) => { state.interval = +e.target.value; store.set("interval", state.interval); schedule(); };
$("btn-snd").onclick = () => { state.sound = !state.sound; store.set("sound", state.sound); renderButtons(); if (state.sound) beep(); };
$("btn-alerts").onclick = toggleAlerts;
$("btn-video").onclick = () => { state.links = !state.links; store.set("links", state.links); renderButtons(); render(); };
// The ⚙ View menu: everything that isn't needed all the time.
function setMenu(open) {
  $("viewmenu").hidden = !open;
  $("btn-view").setAttribute("aria-expanded", open);
}
$("btn-view").onclick = () => setMenu($("viewmenu").hidden);
// Trends / Sources / Help open a panel below the bar, so the menu closes to show it.
$("btn-heat").onclick = () => { setMenu(false); togglePanel("heat"); };
$("btn-sources").onclick = () => { setMenu(false); togglePanel("sources"); };
$("btn-help").onclick = () => { setMenu(false); togglePanel("help"); };
$("view").onclick = (e) => { const b = e.target.closest("button"); if (b) setCluster(b.dataset.v === "grouped"); };
$("density").onclick = (e) => { const b = e.target.closest("button"); if (b) setDensity(b.dataset.v); };
$("lang").onclick = (e) => { const b = e.target.closest("button"); if (b) setLang(b.dataset.v); };
$("textsize").onclick = (e) => { const b = e.target.closest("button"); if (b) setTextSize(+b.dataset.v); };
$("staged").onclick = () => { applyPending(); window.scrollTo({ top: 0 }); };
$("search").oninput = (e) => { state.query = e.target.value; state.sel = -1; render(); };
$("country").onchange = (e) => {
  state.country = e.target.value;
  store.set("country", state.country);
  state.sectionsOpen.clear();
  if (state.country && state.cat !== "near") { state.cat = "near"; store.set("cat", "near"); renderCats(); nearNeeded(); }
  state.sel = -1;
  render();
};
$("hours").onchange = (e) => { state.hours = +e.target.value; store.set("hours", state.hours); state.sel = -1; render(); };

document.addEventListener("click", (e) => {
  const t = e.target;
  const jump = t.closest("[data-jump]");
  const cat = t.closest("[data-cat]");
  const src = t.closest("[data-src]");
  const rateBtn = t.closest("[data-rate]");
  const fold = t.closest("[data-fold]");
  if (fold) { state.unfolded.add(fold.dataset.fold); render(); return; }
  const ring = t.closest("[data-ring]");
  const ringClose = t.closest("[data-ring-close]");
  const dots = t.closest("[data-acts]");
  if (!$("viewmenu").hidden && !t.closest(".viewmenu-wrap")) setMenu(false); // click outside closes the menu
  const editBtn = t.closest("[data-edit-terms]");
  const termBtn = t.closest("[data-term]");
  const termReset = t.closest("[data-term-reset]");
  if (editBtn) { state.editTerms = state.editTerms === editBtn.dataset.editTerms ? null : editBtn.dataset.editTerms; render(); }
  else if (termBtn) toggleTerm(termBtn.dataset.termId, termBtn.dataset.term);
  else if (termReset) { termEdits.delete(termReset.dataset.termReset); render(); }
  else if (dots) { state.actsOpen = state.actsOpen === dots.dataset.acts ? null : dots.dataset.acts; render(); }
  else if (rateBtn) rate(rateBtn.dataset.rateSrc, +rateBtn.dataset.rate);
  else if (ring) { state.sectionsOpen.add(+ring.dataset.ring); render(); }
  else if (ringClose) {
    state.sectionsOpen.delete(+ringClose.dataset.ringClose);
    render();
    const head = [...document.querySelectorAll(".ring")].find((h) => h.dataset.n === ringClose.dataset.ringClose);
    if (head) head.scrollIntoView({ block: "start" });
  }
  else if (t.closest("[data-manage]")) { state.panel = "sources"; renderButtons(); renderPanel(); window.scrollTo({ top: 0 }); }
  else if (jump) jumpTo(jump.dataset.jump);
  else if (t.closest("[data-reset]")) reset();
  else if (cat) { state.cat = cat.dataset.cat; store.set("cat", state.cat); state.sel = -1; renderCats(); render(); nearNeeded(); }
  else if (t.id === "clear-src") { state.source = null; renderCats(); render(); }
  else if (src) { state.source = src.dataset.src; state.sel = -1; renderCats(); render(); window.scrollTo({ top: 0 }); }
  else if (t.closest("[data-toggle]")) toggleExpand(t.closest("[data-toggle]").dataset.toggle);
  else if (t.closest("[data-top-toggle]")) { state.topHidden = !state.topHidden; store.set("top-hidden", state.topHidden); renderTop(); }
  else if (t.closest("[data-kw]")) {
    const kw = t.closest("[data-kw]").dataset.kw;
    const same = state.query.trim().toLowerCase() === kw.toLowerCase(); // clicking the active chip clears it
    $("search").value = state.query = same ? "" : kw;
    state.sel = -1;
    render();
    if (!same) window.scrollTo({ top: 0 });
  }
  else if (t.closest("[data-id]")) { const a = t.closest("[data-id]"); markRead(a.dataset.id); const row = a.closest(".row"); if (row && a.matches(".title, .thumb-link")) row.classList.add("read"); }
});

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const inInput = e.target.tagName === "INPUT" || e.target.tagName === "SELECT";
  if (e.key === "Escape") {
    if (inInput) e.target.blur();
    if (!$("viewmenu").hidden) setMenu(false);
    else if (state.query) { state.query = ""; $("search").value = ""; render(); }
    else if (state.panel) togglePanel(state.panel);
    else if (state.source) { state.source = null; renderCats(); render(); }
    return;
  }
  if (inInput) return;
  const cur = state.view[state.sel];
  switch (e.key) {
    case "j": case "ArrowDown": select(state.sel + 1); break;
    case "k": case "ArrowUp": select(state.sel - 1); break;
    case "o": case "Enter": if (cur) { markRead(cur.item.id); window.open(cur.item.url, "_blank", "noopener"); render(); } break;
    case " ": if (cur) { toggleExpand(cur.item.id); select(state.sel); } break;
    case "/": $("search").focus(); break;
    case "x": reset(); break;
    case "r": load(true); break;
    case "n": applyPending(); break;
    case "b": if (state.breaking.length) jumpTo(state.breaking[0].lead.id); break;
    case "a": toggleAlerts(); break;
    case "c": setCluster(!state.cluster); break;
    case "d": setDensity(state.density === "compact" ? "comfortable" : "compact"); break;
    case "v": $("btn-video").click(); break;
    case "h": togglePanel("heat"); break;
    case "s": togglePanel("sources"); break;
    case "?": togglePanel("help"); break;
    case "m": if (cur) rate(cur.item.source, -1); break; // hide this outlet (undo under Sources)
    case "l": if (cur) rate(cur.item.source, 1); break; // 👍 this outlet
    case "t": if (cur) { toggleExpand(cur.item.id); select(state.sel); } break; // reports, angles and timeline
    case "g": state.sel = -1; window.scrollTo({ top: 0 }); render(); break;
    case "[": case "]": {
      const i = CATS.findIndex(([k]) => k === state.cat), n = CATS.length;
      state.cat = CATS[(i + (e.key === "]" ? 1 : n - 1)) % n][0];
      store.set("cat", state.cat); state.sel = -1; renderCats(); render(); nearNeeded(); window.scrollTo({ top: 0 });
      break;
    }
    default: return;
  }
  e.preventDefault();
});

window.addEventListener("scroll", () => { if (window.scrollY < 60 && state.sel < 0 && state.pending) applyPending(); }, { passive: true });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { hiddenAt = Date.now(); saveSeen(); return; }
  // Back after a while: "new since your last visit" moves to when you left.
  if (hiddenAt && Date.now() - hiddenAt > 10 * 60e3) { visitMark = hiddenAt; render(); }
  document.title = "The World Now · news.sala.company";
  if (state.auto) { load(false); }
});

function tick() { $("clock").textContent = CLOCK_FMT.format(new Date()); }
setInterval(tick, 15000);

// "33m" labels age on their own: the list is only redrawn when new headlines are shown, and new
// headlines wait behind "↑ N new" while you're scrolled down, so without this a label could sit at
// "33m" for an hour.
function tickAges() {
  for (const el of document.querySelectorAll("[data-t]")) {
    const t = el.dataset.t;
    el.textContent = timeAgo(t) + ("clock" in el.dataset ? " · " + hhmm(t) : "");
  }
}
setInterval(tickAges, 30000);
setInterval(() => {
  updateFreshness();
  renderRail(); // "updated 3m ago"
  if (state.panel === "sources") renderPanel();
  if (state.items.length) computeBreaking(state.pending || state.items); // let stale stories drop off
}, 30000);

applyTheme(state.theme);
tick();
renderAll();
load(false);
schedule();

// The side panel only exists on wide screens; redraw it when the window crosses that width.
let railTimer;
window.addEventListener("resize", () => { clearTimeout(railTimer); railTimer = setTimeout(renderRail, 200); });
