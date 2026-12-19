/* LJ Card Vending location finder: UI. Data is kept by store.js in this browser. */
(function () {
  "use strict";
  var M = window.LJModel, $ = function (id) { return document.getElementById(id); };
  var D = { spots: {}, sales: [], machines: [], cfg: {}, loaded: false, db: null, canWrite: true, sample: null, downloads: null };
  var UI = { tab: "today", filter: "open", cat: "", sort: "rank", q: "", view: "list", open: null, routeSel: null, routeDate: "", routeStart: "09:00", routeHours: 5, sim: {}, found: [], finding: false, imp: null, counter: null, fold: {} };
  var R = null, chains = {}, me = "";
  try { me = localStorage.getItem("lj-name") || ""; } catch (e) {}
  try { var vv = JSON.parse(localStorage.getItem("lj-visit") || "null"); if (vv && Array.isArray(vv.ids) && vv.day === new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10)) UI.visit = vv; } catch (e) {}

  /* ---------- helpers ---------- */
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(n) { if (n == null || isNaN(n)) return ""; var r = Math.round(n); return (r < 0 ? "-$" : "$") + Math.abs(r).toLocaleString("en-US"); }
  function n1(n) { return n == null || isNaN(n) ? "" : (n < 10 ? n.toFixed(1) : String(Math.round(n))); }
  function pct(p) { return Math.round(p * 100) + "%"; }
  function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }
  function fmtDate(iso) { if (!iso) return ""; var d = new Date(iso + "T12:00:00"); return isNaN(d) ? iso : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }); }
  function clock(min) { var h = Math.floor(min / 60) % 24, m = Math.round(min % 60); if (m === 60) { h++; m = 0; } return ((h + 11) % 12 + 1) + ":" + (m < 10 ? "0" : "") + m + (h < 12 ? " AM" : " PM"); }
  function nextSaturday() { var d = new Date(); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7)); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }
  function httpsOnly(u) { return typeof u === "string" && /^https:\/\//.test(u) ? u : ""; }
  function spotsArr() { return Object.keys(D.spots).map(function (k) { return D.spots[k]; }); }
  function banner(msg) { var b = $("banner"); b.textContent = msg || ""; b.className = msg ? "show" : ""; }
  function focusedIn(el) { var a = document.activeElement; return a && el.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName); }
  /* Text pages from the data file are shown through an allowlist: plain formatting tags only, https links only. */
  function clean(html) {
    if (!html) return "";
    var ok = { DETAILS: 1, SUMMARY: 1, DIV: 1, P: 1, UL: 1, OL: 1, LI: 1, B: 1, I: 1, SPAN: 1, A: 1, BR: 1 }, doc = new DOMParser().parseFromString("<div>" + html + "</div>", "text/html");
    (function walk(n) {
      Array.prototype.slice.call(n.children).forEach(function (c) {
        if (!ok[c.tagName]) { c.remove(); return; }
        Array.prototype.slice.call(c.attributes).forEach(function (a) { var keep = a.name === "class" || a.name === "open" || (a.name === "href" && c.tagName === "A" && /^https:\/\//.test(a.value)); if (!keep) c.removeAttribute(a.name); });
        walk(c);
      });
    })(doc.body);
    return doc.body.firstChild.innerHTML;
  }
  function plusDays(n) { var d = new Date(); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }
  function phoneOf(s) { var m = String(s.phone2 || "").match(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/); return m ? m[0].replace(/[^0-9]/g, "") : ""; }
  function smsHref(s) { var ph = phoneOf(s); return "sms:" + ph + (s.draft ? "?&body=" + encodeURIComponent(s.draft) : ""); }
  function dueLabel(iso) { var t = today(); return !iso ? "Now" : iso < t ? "Overdue, " + fmtDate(iso) : iso === t ? "Today" : fmtDate(iso); }
  /* Everything that is waiting on you: a spot with a next step, or with a follow-up date. Soonest first. */
  function actions() {
    var t = today();
    var list = R.rows.filter(function (r) { return r.open && (r.spot.todo || r.spot.followUp); }).map(function (r) { return { r: r, text: r.spot.todo || (r.spot.status === "new" ? "Go pitch in person" : "Follow up"), due: r.spot.followUp || "", own: r.spot.todo ? 0 : 1 }; });
    R.rows.forEach(function (r) { var q = isQuiet(r); if (q) list.push({ r: r, text: "Check in. Quiet for " + q + " days", due: t, own: 1 }); });
    return list.sort(function (a, b) { var x = a.due || t, y = b.due || t; return x < y ? -1 : x > y ? 1 : (a.own - b.own) || (a.r.rank || 999) - (b.r.rank || 999); });
  }
  function vAt(s) { var x = /^(\d{1,2}):(\d{2})$/.exec(s.visitAt || ""); return x ? clock((+x[1]) * 60 + (+x[2])) : ""; }
  /* Places worth driving to next, in order. A visit that is due comes first, then value times the
     chance of a yes, marked down for distance. Spots where a head office decides are left out: phone those. */
  function visitDue(s) { return !!(s.visitAt || /\b(go |visit|in person|be at|stop by|drop off)/i.test(s.todo || "")); }
  function visitNext() {
    var rows = R.rows.filter(function (r) {
      var s = r.spot, due = visitDue(s);
      if (!r.open || !M.hasGeo(s) || s.status === "not_now") return false;
      if (due) return true;
      return !r.far && r.how !== "call" && s.status === "new" && r.go > 0;
    });
    var t = today();
    function now(r) { return visitDue(r.spot) && (!r.spot.followUp || r.spot.followUp <= t) ? 1 : 0; }
    return rows.sort(function (a, b) { return (now(b) - now(a)) || (b.go - a.go); });
  }
  function howPill(r) {
    if (!r.open) return "";
    var s = "";
    if (r.how === "call") s += '<span class="pill warn">Call first</span>'; else if (r.how === "office") s += '<span class="pill">Ask at the office</span>';
    if (r.far) s += '<span class="pill warn">Far</span>';
    return s;
  }
  function todoRow(a) {
    var s = a.r.spot, ph = phoneOf(s), late = !a.due || a.due <= today();
    return '<div class="todo"><button class="tick" data-act="todo-done" data-id="' + esc(s.id) + '" aria-label="Mark done: ' + esc(a.text) + '"></button><div class="grow"><button class="tx" data-act="open" data-id="' + esc(s.id) + '"><b>' + esc(a.text) + '</b><span class="small muted">' + esc(s.name) + (s.contact ? " · " + esc(String(s.contact).split(/[.(]/)[0].slice(0, 60)) : "") + (vAt(s) ? " · be there at " + vAt(s) : "") + '</span></button><div class="pills"><span class="pill ' + (late ? "bad" : "warn") + '">' + esc(dueLabel(a.due)) + "</span>" + (ph ? (/\btext\b/i.test(a.text) ? '<a class="pill act" href="' + esc(smsHref(s)) + '">Text</a>' : "") + '<a class="pill act" href="tel:' + ph + '">Call</a>' : (s.phone ? '<a class="pill act" href="tel:' + esc(String(s.phone).replace(/[^0-9+]/g, "")) + '">Call store</a>' : "")) + (httpsOnly(s.maps) ? '<a class="pill act" href="' + esc(s.maps) + '">Directions</a>' : "") + "</div></div></div>";
  }
  var SUBS = { today: "What to do next, in order.", spots: "Every place on your list, best first.", route: "Pick a day. The app puts your stops in order.", sales: "Log what a machine sold so the guesses become real numbers.", plan: "How many machines it takes to reach your goal.", tools: "Settings, backup and how the numbers work." };
  function catLabel(c) { return (M.DEFAULTS.cat[c] || M.DEFAULTS.cat.other).label; }

  /* ---------- data ---------- */
  function chain(id, fn) { chains[id] = (chains[id] || Promise.resolve()).then(fn).catch(function (e) { writeFailed(e); }); return chains[id]; }
  function writeFailed(e) {
    if (e && e.code === "invalid_argument") { D.canWrite = false; banner("This account can view but not save. Ask the owner to share the page with you as an Editor."); }
    else if (e && e.code === "quota_exceeded") banner("Storage is full. Delete old entries to save new ones.");
    else banner("A change could not be saved. Check your connection and try again.");
  }
  function saveSpot(id, patch) {
    var cur = D.spots[id]; if (!cur || !D.db) return;
    D.spots[id] = Object.assign({}, cur, patch);
    recompute();
    return chain("s:" + id, function () { return D.db.doc("spots/" + id).update(patch); });
  }
  function addSpot(data) {
    var id = (data.name || "spot").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) + "-" + Math.random().toString(36).slice(2, 6);
    var doc = Object.assign({ id: id, cat: "market", decision: "unknown", status: "new", counts: [], notes: [], sources: [], unlocks: 0, hrs: 12, added: today() }, data);
    D.spots[id] = doc; recompute();
    chain("s:" + id, function () { return D.db.doc("spots/" + id).set(doc); });
    return id;
  }
  function saveCfg(patch) {
    D.cfg = Object.assign({}, D.cfg, patch); recompute(); render();
    chain("cfg", function () { return D.db.doc("config/main").set(D.cfg); });
  }
  function recompute() { R = M.rank(spotsArr(), D.sales, D.cfg.model); R.byId = {}; R.rows.forEach(function (r) { R.byId[r.spot.id] = r; }); }

  function start(saved) {
    if (saved && saved.tab) Object.assign(UI, saved, { counter: null, finding: false, imp: null });
    try { var sr = JSON.parse(localStorage.getItem("lj-route") || "null"); if (sr && sr.date >= today() && Array.isArray(sr.sel)) { UI.routeSel = sr.sel; UI.routeDate = sr.date; UI.routeStart = sr.start || UI.routeStart; UI.routeHours = sr.hours || UI.routeHours; } } catch (x) {}
    if (!UI.routeDate) UI.routeDate = nextSaturday();
    recompute(); route();
    addEventListener("hashchange", route);
    document.addEventListener("click", onClick); document.addEventListener("change", onChange); document.addEventListener("input", onInput);
    var hot = window.claude && window.claude.hot; if (hot && hot.snapshot) hot.snapshot(function () { return { tab: UI.tab, filter: UI.filter, cat: UI.cat, sort: UI.sort, q: UI.q, view: UI.view, open: UI.open, routeSel: UI.routeSel, routeDate: UI.routeDate, routeStart: UI.routeStart, routeHours: UI.routeHours, sim: UI.sim }; });
    connect();
  }
  function connect() {
    var use = window.claude && window.claude.use;
    if (!use) { $("sync").textContent = "Preview"; banner("Shared data is not available in this view. Open the page from Claude while signed in."); D.loaded = true; render(); return; }
    var timer = setTimeout(function () { if (!D.loaded) banner("Shared data can't be reached yet. Still trying."); }, 10000);
    window.claude.use("db").then(function (db) {
      if (!db) { clearTimeout(timer); $("sync").textContent = "Offline"; banner("Shared data is not available in this view. Open the page from Claude while signed in."); D.loaded = true; render(); return; }
      D.db = db;
      function fail(e) { clearTimeout(timer); $("sync").textContent = "Not connected"; banner(e && e.code === "revoked" ? "This page lost access to its data. Reload it from Claude." : "Shared data could not be loaded."); D.loaded = true; render(); }
      db.collection("spots").limit(1000).onSnapshot(function (snap) {
        var next = {}; snap.docs.forEach(function (d) { var v = d.data(); if (v) next[d.id] = Object.assign({}, v, { id: d.id }); });
        D.spots = next;
        if (!snap.metadata.fromCache) { clearTimeout(timer); D.loaded = true; $("sync").textContent = "Saved on this device"; if ($("banner").textContent.indexOf("can't be reached") >= 0) banner(""); }
        recompute(); render(true);
      }, fail);
      db.collection("sales").limit(1000).onSnapshot(function (snap) { D.sales = snap.docs.map(function (d) { return Object.assign({}, d.data(), { id: d.id }); }); recompute(); render(true); }, function () {});
      db.doc("config/main").onSnapshot(function (s) { D.cfg = s.exists ? Object.assign({}, s.data()) : {}; recompute(); render(true); }, function () {});
    });
    window.claude.use("sample").then(function (s) { D.sample = s; if (UI.tab === "tools" || UI.open) render(true); });
    window.claude.use("downloads").then(function (d) { D.downloads = d; });
  }

  /* ---------- routing and rendering ---------- */
  function route() {
    var h = (location.hash || "").replace("#", "");
    if (["today", "spots", "route", "sales", "plan", "tools"].indexOf(h) >= 0) UI.tab = h;
    var sub = $("sub"); if (sub) sub.textContent = SUBS[UI.tab] || "";
    var ttl = $("ttl"); if (ttl) ttl.textContent = { today: "Today", spots: "Spots", route: "Route", sales: "Sales", plan: "Plan", tools: "Tools" }[UI.tab];
    Array.prototype.forEach.call(document.querySelectorAll("nav.tabs a"), function (a) { if (a.dataset.tab === UI.tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    render(); scrollTo(0, 0);
  }
  function render(fromData) {
    var v = $("view");
    if (!(fromData && focusedIn(v))) v.innerHTML = ({ today: vToday, spots: vSpots, route: vRoute, sales: vSales, plan: vPlan, tools: vTools }[UI.tab])();
    var tt = $("ttl"), sb = $("sub"); if (UI.tab === "route" && tt && sb) { tt.textContent = UI.visit ? "Visits" : "Route"; sb.textContent = UI.visit ? "One stop at a time." : (SUBS.route || ""); }
    var sh = $("sheet");
    if (UI.open && D.spots[UI.open]) { if (!(fromData && (focusedIn(sh) || UI.counter))) { $("sheet-in").innerHTML = vSheet(D.spots[UI.open]); } sh.className = "open"; }
    else { sh.className = ""; UI.open = null; }
    if (!(fromData && $("lmap") && LMAP && LMAP.getContainer() === $("lmap"))) initMap();
    if (UI.routeSel) try { localStorage.setItem("lj-route", JSON.stringify({ sel: UI.routeSel, date: UI.routeDate, start: UI.routeStart, hours: UI.routeHours })); } catch (x) {}
  }
  function empty() { return !D.loaded ? '<div class="card"><span class="muted">Loading your spots…</span></div>' : (spotsArr().length ? '<div class="card"><span class="muted">No spots match.</span></div>' : '<div class="card"><b>No spots on this phone yet.</b><span class="muted">Load your data file: tap Restore and choose lj-starting-data.json, or a backup from another phone.</span><label class="btn primary">Restore from a file<input type="file" id="restore-file" accept=".json,application/json" class="hide"></label></div>'); }

  function spotRow(r, showFollow, num) {
    var s = r.spot, e = r.est;
    var meta = '<span class="st s-' + esc(s.status) + '">' + esc(M.STATUSES[s.status] || s.status) + "</span><span>" + esc(catLabel(s.cat)) + "</span>";
    if (r.drive != null) meta += "<span>" + Math.round(r.drive) + " min</span>";
    var tags = "";
    if (showFollow && s.followUp) tags += '<span class="pill ' + (s.followUp <= today() ? "bad" : "warn") + '">' + esc(fmtDate(s.followUp)) + "</span>";
    if (s.todo && r.open && !num) tags += '<span class="pill move">Your move</span>';
    if (num && (s.visitAt || (visitDue(s) && s.followUp))) tags += '<span class="pill s-contacted">' + esc((s.followUp ? fmtDate(s.followUp) : "") + (s.visitAt ? (s.followUp ? ", " : "Be there at ") + vAt(s) : "")) + "</span>";
    tags += howPill(r);
    if (s.unlocks) tags += '<span class="pill">Opens ' + esc(s.unlocks) + " more</span>";
    if (e.basis === "count") tags += '<span class="pill s-placed">Your count</span>'; else if (e.basis === "sales") tags += '<span class="pill s-placed">Real sales</span>';
    var right = e.likely ? '<b class="num">' + money(e.likely.profit) + '<small>/mo</small></b><span class="small muted num">' + money(e.low.profit) + "–" + money(e.high.profit) + "</span>" + (r.open ? '<span class="small muted num">' + pct(r.pYes) + " yes</span>" : "") : '<span class="small muted">No estimate</span>';
    return '<button class="spot" data-act="open" data-id="' + esc(s.id) + '"><span class="rk num">' + (num || r.rank || "") + '</span><span class="grow"><span class="nm">' + esc(s.name) + '</span><span class="meta">' + meta + "</span>" + (tags ? '<span class="pills">' + tags + "</span>" : "") + '</span><span class="rt">' + right + '</span><span class="chev" aria-hidden="true"></span></button>';
  }
  function last30() {
    var end = Date.now(), startT = end - 30 * 864e5, tot = 0, packs = 0;
    D.sales.forEach(function (e) {
      var a = Date.parse(e.from), b = Date.parse(e.to) + 864e5; if (isNaN(a) || isNaN(b) || b <= a) return;
      var ov = Math.max(0, Math.min(b, end) - Math.max(a, startT)) / (b - a); tot += (e.gross || 0) * ov; packs += (e.packs || 0) * ov;
    });
    return { gross: tot, packs: packs };
  }

  /* ---------- goal, daily check, quiet leads ---------- */
  function goalCfg() { var g = D.cfg.goal || {}; return { profit: g.profit > 0 ? +g.profit : 10000, stretch: g.stretch > 0 ? +g.stretch : 25000, machines: g.machines > 0 ? +g.machines : 7, by: /^\d{4}-\d{2}-\d{2}$/.test(g.by || "") ? g.by : "2027-07-01", owned: g.owned != null && g.owned !== "" && +g.owned >= 0 ? +g.owned : 1, touches: g.touches > 0 ? +g.touches : 3, quiet: g.quiet > 0 ? +g.quiet : 4 }; }
  function profitPack() { var pp = R.perPack.avg, price = R.cal.avgPrice || pp.price; return pp.profit * price / pp.price; }
  function profit30(l30, placed) { return l30.packs > 0 ? l30.packs * profitPack() - (R.S.nayaxMonthly + R.S.otherMonthly) * placed : 0; }
  function placedN() { return R.rows.filter(function (r) { return r.spot.status === "placed"; }).length; }
  function lastTouch(s) { var d = s.added || s.gDate || ""; (s.notes || []).forEach(function (n) { if (n && n.d && n.by !== "Claude" && n.d > d) d = n.d; }); return d; }
  function daysSince(iso) { if (!iso) return null; var x = Date.parse(iso + "T12:00:00"), y = Date.parse(today() + "T12:00:00"); return isNaN(x) ? null : Math.round((y - x) / 864e5); }
  function isQuiet(r) { var s = r.spot, st = s.status; if (!r.open || !(st === "contacted" || st === "interested" || st === "deciding") || s.todo || s.followUp) return 0; var n = daysSince(lastTouch(s)); return n != null && n >= goalCfg().quiet ? n : 0; }
  function touchesToday() { var t = today(), n = 0; spotsArr().forEach(function (s) { if ((s.notes || []).some(function (x) { return x && x.d === t && x.by !== "Claude"; })) n++; }); return n; }
  function idleCard(placed) {
    var g = goalCfg(), idle = g.owned - placed; if (!(idle > 0)) return "";
    var yes = R.rows.filter(function (r) { return r.spot.status === "yes"; })[0];
    var st = R.rows.filter(function (r) { return r.open && (r.spot.cat === "gas" || r.spot.bridge === "yes"); }).sort(function (x, y) { return y.pYes - x.pYes; });
    var pick = yes || st[0] || R.rows.filter(function (r) { return r.open; }).sort(function (x, y) { return y.pYes - x.pYes; })[0];
    if (!pick) return "";
    return '<button class="card plan idle" data-act="open" data-id="' + esc(pick.spot.id) + '"><span class="grow"><b>' + (idle === 1 ? "Your machine is not earning yet" : idle + " machines are not earning yet") + '</b><span class="small muted">' + (yes ? "Install it at " + esc(pick.spot.name) + ". They said yes." : "Fastest place to start: " + esc(pick.spot.name) + ". A starter spot gives you real sales numbers to show the big stores.") + '</span></span><span class="chev" aria-hidden="true"></span></button>';
  }
  function dailyCard(dueNow, placed) {
    var g = goalCfg(), t = today(), touches = touchesToday(), quiet = R.rows.filter(function (r) { return isQuiet(r); }).length;
    var items = [[dueNow === 0, dueNow === 0 ? "Due steps cleared" : dueNow + " due step" + (dueNow === 1 ? "" : "s") + " left in Do next"], [touches >= g.touches, "Contacts logged today: " + touches + " of " + g.touches]];
    if (placed) { var wk = plusDays(-7), logged = R.rows.filter(function (r) { return r.spot.status === "placed"; }).every(function (r) { return D.sales.some(function (e) { return e.spotId === r.spot.id && e.to >= wk; }); }); items.push([logged, logged ? "Sales logged this week" : "Log this week's sales for each machine"]); }
    var done = items.every(function (x) { return x[0]; }), log = {};
    try { log = JSON.parse(localStorage.getItem("lj-daily") || "{}") || {}; } catch (x) {}
    if (done && !log[t]) { log[t] = 1; try { localStorage.setItem("lj-daily", JSON.stringify(log)); } catch (x) {} }
    var streak = 0, d = 0;
    while (d < 400) { var day = plusDays(-d), sun = new Date(day + "T12:00:00").getDay() === 0; if (log[day]) streak++; else if (!(d === 0 || sun)) break; d++; }
    return '<section><h3>Daily check' + (streak ? " · " + streak + " day streak" : "") + '</h3><div class="card daily">' + items.map(function (x) { return '<div class="dc' + (x[0] ? " ok" : "") + '"><span class="dot" aria-hidden="true"></span><span>' + esc(x[1]) + "</span></div>"; }).join("") + (quiet ? '<span class="small muted">' + quiet + " quiet lead" + (quiet === 1 ? " is" : "s are") + " in Do next as a check-in.</span>" : "") + '<span class="small muted">A contact is a spot where you saved a note or tapped what happened today.</span><div class="row"><button class="btn" data-act="copy-report">Copy today\'s report for Claude</button><a class="btn" href="#spots" data-act="call-list">Open the call list</a></div><span class="small muted" id="rep-msg"></span><textarea id="rep-box" class="hide" readonly rows="8" aria-label="Report text"></textarea></div></section>';
  }
  function goalCard(placed, l30, openN, dueNow) {
    var g = goalCfg(), ppk = profitPack(), prof = profit30(l30, placed), p = Math.max(0, Math.min(1, prof / g.profit)), C = 2 * Math.PI * 34;
    var left = daysSince(g.by); left = left == null ? null : -left;
    var have = 0, pipe = 0;
    R.rows.forEach(function (r) { if (!r.est.likely) return; var v = Math.max(0, r.est.likely.profit); if (r.spot.status === "placed" || r.spot.status === "yes") have += v; else if (r.open) pipe += r.pYes * v; });
    var h = '<section><h3>Goal: ' + money(g.profit) + " profit a month by " + esc(fmtDate(g.by)) + '</h3><div class="card hero"><div class="ring"><svg viewBox="0 0 80 80" role="img" aria-label="' + pct(p) + ' of the monthly profit goal"><circle cx="40" cy="40" r="34" class="tr"/><circle cx="40" cy="40" r="34" class="pr" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - p)).toFixed(1) + '" transform="rotate(-90 40 40)"/></svg><b class="num">' + pct(p) + '</b></div><div class="grow"><span class="small muted">Profit, last 30 days</span><b class="big num">' + money(prof) + '</b><span class="small muted">' + (l30.packs > 0 ? Math.round(l30.packs) + " packs sold" : "No sales logged yet") + (left != null && left >= 0 ? " · " + left + " days left" : "") + "</span></div></div>";
    h += '<div class="tiles three"><div class="tile"><b class="num">' + placed + " of " + g.machines + '</b>Machines placed</div><div class="tile"><b class="num">' + Math.ceil(g.profit / (30.4 * ppk)) + '</b>Packs a day needed</div><div class="tile"><b class="num">' + openN + "</b>Open leads</div></div>";
    h += '<p class="foot" style="margin-top:0">The goal takes about ' + Math.ceil(g.profit / (30.4 * ppk)) + " packs a day across all machines, and " + Math.ceil(g.stretch / (30.4 * ppk)) + " a day for the " + money(g.stretch) + " stretch. Machines placed or agreed add up to about " + money(have) + " a month at their middle estimates. Open leads add about " + money(pipe) + " a month after weighting each by its chance of a yes. These are guesses until real sales are logged. " + calText() + "</p></section>";
    return h;
  }
  function reportText() {
    var g = goalCfg(), t = today(), placed = placedN(), l30 = last30(), L = [], cnt = {}, since = plusDays(-3);
    L.push("LJ Card Vending report, " + fmtDate(t) + " (" + t + ")");
    L.push("Goal: " + money(g.profit) + " profit a month by " + g.by + ". Machines: " + g.owned + " owned, " + placed + " placed. Profit last 30 days: " + money(profit30(l30, placed)) + " on " + Math.round(l30.packs) + " packs.");
    R.rows.forEach(function (r) { cnt[r.spot.status] = (cnt[r.spot.status] || 0) + 1; });
    L.push("Pipeline: " + Object.keys(M.STATUSES).filter(function (k) { return cnt[k]; }).map(function (k) { return M.STATUSES[k] + " " + cnt[k]; }).join(", ") + ".");
    var acts = actions().filter(function (x) { return !x.due || x.due <= plusDays(7); });
    L.push(""); L.push("Do next (" + acts.length + "):");
    acts.slice(0, 15).forEach(function (x) { L.push("- " + x.text + " | " + x.r.spot.name + " | " + M.STATUSES[x.r.spot.status] + " | due " + (x.due || "now")); });
    L.push(""); L.push("Notes from the last 3 days:");
    var notes = []; spotsArr().forEach(function (s) { (s.notes || []).forEach(function (n) { if (n && n.d >= since && n.by !== "Claude") notes.push(n.d + " | " + s.name + " [" + (M.STATUSES[s.status] || s.status) + "]: " + n.t); }); });
    notes.sort(); if (!notes.length) L.push("- none"); notes.slice(-25).forEach(function (x) { L.push("- " + x); });
    var wk = plusDays(-7), sl = D.sales.filter(function (e) { return e.to >= wk; });
    L.push(""); L.push("Sales entries, last 7 days:"); if (!sl.length) L.push("- none");
    sl.forEach(function (e) { L.push("- " + (D.spots[e.spotId] ? D.spots[e.spotId].name : e.spotId) + ": " + e.packs + " packs, " + money(e.gross) + ", " + e.from + " to " + e.to); });
    L.push(""); L.push("Claude: tell me what to do next and what to change.");
    return L.join("\n");
  }
  function callRow(r) {
    var s = r.spot, ph = String(s.phone || "").replace(/[^0-9+]/g, "");
    return '<div class="todo"><div class="grow"><button class="tx" data-act="open" data-id="' + esc(s.id) + '"><b>' + esc(s.name) + '</b><span class="small muted">' + esc(M.DECISIONS[s.decision] || "") + " · " + esc(catLabel(s.cat)) + (r.drive != null ? " · " + Math.round(r.drive) + " min away" : "") + '</span></button><div class="pills"><a class="pill act" href="tel:' + esc(ph) + '">Call ' + esc(s.phone) + "</a>" + [["talked", "Talked"], ["interested", "Interested"], ["later", "Not now"], ["no", "No"]].map(function (o) { return '<button class="pill act" data-act="outcome" data-stay="1" data-v="' + o[0] + '" data-id="' + esc(s.id) + '">' + o[1] + "</button>"; }).join("") + "</div></div></div>";
  }

  function fold(key, title, count, body) {
    var on = UI.fold[key];
    return '<section class="fold' + (on ? " on" : "") + '" id="fold-' + key + '"><button class="foldh" data-act="fold" data-v="' + key + '" aria-expanded="' + (on ? "true" : "false") + '"><span class="grow">' + esc(title) + "</span>" + (count != null ? '<span class="cnt num">' + count + "</span>" : "") + '<span class="chev" aria-hidden="true"></span></button>' + (on ? body : "") + "</section>";
  }
  function mailHref(s) { var q = []; if (s.draftSubj) q.push("subject=" + encodeURIComponent(s.draftSubj)); if (s.draft) q.push("body=" + encodeURIComponent(s.draft)); return "mailto:" + encodeURIComponent(s.email || "").replace(/%40/g, "@") + (q.length ? "?" + q.join("&") : ""); }
  /* Buttons for the big card: the first one is the main action for that step. */
  function heroBtns(a) {
    var s = a.r.spot, ph = phoneOf(s), store = String(s.phone || "").replace(/[^0-9+]/g, ""), tx = a.text, L = [], call = false;
    if (ph && /\btext\b/i.test(tx)) L.push(["Send the text", smsHref(s)]);
    if (s.email && /\be-?mail\b/i.test(tx)) L.push(["Write the email", mailHref(s)]);
    var toStore = store && (!ph || /\b(station|store|office|headquarters|corporate)\b/i.test(tx));
    if (/\bcall\b/i.test(tx) && (ph || store)) { L.push([toStore ? "Call the store" : "Call now", "tel:" + (toStore ? store : ph)]); call = true; }
    if (httpsOnly(s.maps)) L.push(["Directions", s.maps]);
    if (!call && ph) L.push(["Call contact", "tel:" + ph]); else if (!call && store) L.push(["Call store", "tel:" + store]);
    return L;
  }
  function heroCard(a, dueToday) {
    var s = a.r.spot, B = heroBtns(a), sub = esc(s.name) + (s.contact ? " · " + esc(String(s.contact).split(/[.(]/)[0].slice(0, 60)) : "") + (vAt(s) ? " · be there at " + vAt(s) : "");
    return '<section class="now"><div class="nowc"><span class="now-l">' + (dueToday ? "Do this now" : "Next up") + " · " + esc(dueLabel(a.due)) + '</span><button class="now-t" data-act="open" data-id="' + esc(s.id) + '">' + esc(a.text) + '</button><span class="now-s">' + sub + '</span><div class="now-b">' + (B[0] ? '<a class="nb main" href="' + esc(B[0][1]) + '">' + B[0][0] + "</a>" : "") + '<button class="nb" data-act="todo-done" data-id="' + esc(s.id) + '">Mark done</button></div><div class="now-x">' + B.slice(1).map(function (b) { return '<a href="' + esc(b[1]) + '">' + b[0] + "</a>"; }).join("") + '<button data-act="open" data-id="' + esc(s.id) + '">Open the spot</button></div></div></section>';
  }
  function vToday() {
    if (!R.rows.length) return empty();
    var t = today(), soon = plusDays(7), placed = placedN(), open = R.rows.filter(function (r) { return r.open; });
    var acts = actions(), nowL = acts.filter(function (a) { return !a.due || a.due <= soon; }), later = acts.filter(function (a) { return a.due && a.due > soon; });
    var dueNow = acts.filter(function (a) { return !a.due || a.due <= t; }).length, l30 = last30();
    var waiting = open.filter(function (r) { var st = r.spot.status; return (st === "contacted" || st === "interested" || st === "deciding") && !r.spot.todo && !r.spot.followUp && !isQuiet(r); });
    var next = open.filter(function (r) { return r.spot.status === "new"; }).slice(0, 5);
    var g = goalCfg(), prof = profit30(l30, placed), gp = Math.max(0, Math.min(1, prof / g.profit)), left = daysSince(g.by), h = "";
    h += '<button class="gstrip" data-act="fold" data-v="goal" data-open="1"><span class="gs-top"><b class="num">' + money(prof) + "</b> of " + money(g.profit) + ' profit a month</span><span class="gbar"><i style="width:' + (gp * 100).toFixed(1) + '%"></i></span><span class="gs-sub">' + placed + " of " + g.machines + " machines placed · " + Math.ceil(g.profit / (30.4 * profitPack())) + " packs a day needed" + (left != null && left <= 0 ? " · " + (-left) + " days left" : "") + "</span></button>";
    if (nowL.length) {
      h += heroCard(nowL[0], !nowL[0].due || nowL[0].due <= t);
      var up = nowL.slice(1, 4), rest = nowL.slice(4);
      if (up.length) h += '<section><h3>Up next' + (dueNow > 1 ? " · " + (dueNow - 1) + " more due now" : "") + '</h3><div class="list">' + up.map(todoRow).join("") + "</div></section>";
      if (rest.length) h += fold("rest", "More steps this week", rest.length, '<div class="list">' + rest.map(todoRow).join("") + "</div>");
    } else if (next.length) {
      h += heroCard({ r: next[0], text: "Go pitch " + next[0].spot.name, due: "" }, true) + '<p class="foot">Nothing is waiting on you, so this is your best spot not yet visited.</p>';
    }
    var vn = visitNext().slice(0, 5);
    if (vn.length) h += '<section id="visit-next"><h3>Visit next, in order</h3><div class="list">' + vn.map(function (r, i) { return spotRow(r, false, i + 1); }).join("") + '</div><div class="row"><button class="btn primary" data-act="plan-visits">Plan today\'s route</button><button class="btn" data-act="set-filter" data-v="visit" data-go="spots">See the full order</button></div><p class="foot">Best first: profit times the chance of a yes, marked down for the drive. A date means that visit is set for that day. Stores where a head office decides are left out, because a visit there cannot get a yes.</p></section>';
    h += idleCard(placed);
    h += dailyCard(dueNow, placed);
    var pr = D.cfg.route; if (pr && pr.date >= t && Array.isArray(pr.sel)) h += '<button class="card plan" data-act="plan-route" data-go="1"><span class="grow"><b>' + esc(fmtDate(pr.date)) + " visit route</b><span class=\"small muted\">" + pr.sel.length + ' stops, in the best order from home. Tap to open it.</span></span><span class="chev" aria-hidden="true"></span></button>';
    if (waiting.length) h += fold("waiting", "Waiting on them", waiting.length, '<div class="list">' + waiting.map(function (r) { return spotRow(r); }).join("") + '</div><p class="foot">These have no next step or date. Open one and set a day to check in so it does not go quiet.</p>');
    if (later.length) h += fold("later", "Coming up later", later.length, '<div class="list">' + later.map(todoRow).join("") + "</div>");
    h += fold("goal", "Goal and numbers", null, goalCard(placed, l30, open.length, dueNow));
    h += fold("help", "How to use this app", null, '<div class="card help"><ol><li>The blue card is the one thing to do now. Tap its main button, then <b>Mark done</b> and write the next step.</li><li>After every visit, call or text, open the spot and tap what happened.</li><li><b>Daily check</b> shows if today is done. Copy the report and paste it to Claude for your next moves.</li><li><b>Visit next</b> lists the places worth driving to, in order. <b>Spots</b> ranks every place. <b>Route</b> puts a day of visits in order. The call list is under Spots.</li><li>Once a machine is placed, log its sales each week in <b>Sales</b>.</li></ol></div>');
    return h;
  }
  function calText() {
    var c = R.cal;
    return c.days ? "Estimates use your real sales: " + c.days + " machine-days from " + c.machines + " spot" + (c.machines === 1 ? "" : "s") + ". Buy rate now " + (c.capture * 100).toFixed(2) + "% (started at 0.40%)." : "No sales logged yet. Every profit number is an estimate from foot traffic until your first machine reports.";
  }

  function filtered() {
    var vlist = UI.filter === "visit" ? visitNext() : [], vset = vlist.map(function (r) { return r.spot.id; });
    var q = UI.q.trim().toLowerCase(), rows = (UI.filter === "visit" ? vlist : R.rows).filter(function (r) {
      var s = r.spot, st = s.status;
      if (UI.filter === "open" && !r.open) return false;
      if (UI.filter === "visit" && vset.indexOf(s.id) < 0) return false;
      if (UI.filter === "progress" && !(st === "contacted" || st === "interested" || st === "deciding" || st === "not_now" || st === "yes")) return false;
      if (UI.filter === "new" && st !== "new") return false;
      if (UI.filter === "move" && !(r.open && (s.todo || (s.followUp && s.followUp <= today())))) return false;
      if (UI.filter === "placed" && !(st === "placed" || st === "yes")) return false;
      if (UI.filter === "call" && !(r.open && st === "new" && s.phone && !s.todo && !s.visitAt && !(D.cfg.route && D.cfg.route.date >= today() && (D.cfg.route.sel || []).indexOf(s.id) >= 0))) return false;
      if (UI.filter === "closed" && !(st === "no" || st === "ruled_out")) return false;
      if (UI.cat && s.cat !== UI.cat) return false;
      if (q && (s.name + " " + (s.address || "")).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    if (UI.sort === "near") rows = rows.slice().sort(function (a, b) { return (a.drive == null ? 999 : a.drive) - (b.drive == null ? 999 : b.drive); });
    if (UI.sort === "profit") rows = rows.slice().sort(function (a, b) { return (b.est.likely ? b.est.likely.profit : -1) - (a.est.likely ? a.est.likely.profit : -1); });
    if (UI.sort === "follow") rows = rows.slice().sort(function (a, b) { return (a.spot.followUp || "9") < (b.spot.followUp || "9") ? -1 : 1; });
    return rows;
  }
  function opt(v, label, cur) { return '<option value="' + esc(v) + '"' + (String(cur) === String(v) ? " selected" : "") + ">" + esc(label) + "</option>"; }
  function opts(map, cur) { return Object.keys(map).map(function (k) { return opt(k, map[k].label || map[k], cur); }).join(""); }

  var FILTERS = [["open", "Open"], ["visit", "Visit next"], ["move", "Your move"], ["call", "Call list"], ["new", "Not contacted"], ["progress", "In progress"], ["placed", "Placed"], ["closed", "No"], ["all", "All"]];
  function vSpots() {
    var rows = filtered();
    var h = '<div class="searchrow"><input type="search" id="f-q" value="' + esc(UI.q) + '" placeholder="Search name or street" aria-label="Search"><button class="btn primary round" data-act="new-spot" aria-label="Add a spot" title="Add a spot">+</button></div>';
    h += '<div class="chips" role="group" aria-label="Show">' + FILTERS.map(function (f) { return '<button class="chip' + (UI.filter === f[0] ? " on" : "") + '" data-act="set-filter" data-v="' + f[0] + '" aria-pressed="' + (UI.filter === f[0]) + '">' + f[1] + "</button>"; }).join("") + "</div>";
    h += '<div class="toolbar"><select id="f-cat" class="mini" aria-label="Type of place"><option value="">All types</option>' + opts(M.DEFAULTS.cat, UI.cat) + '</select><select id="f-sort" class="mini" aria-label="Sort">' + opt("rank", "By rank", UI.sort) + opt("near", "Nearest", UI.sort) + opt("profit", "By profit", UI.sort) + opt("follow", "By follow-up", UI.sort) + '</select><span class="grow"></span><div class="seg" role="group" aria-label="View"><button data-act="set-view" data-v="list" class="' + (UI.view === "map" ? "" : "on") + '">List</button><button data-act="set-view" data-v="map" class="' + (UI.view === "map" ? "on" : "") + '">Map</button></div></div>';
    h += UI.view === "map" ? vMap(rows) : '<div class="list" id="list">' + (rows.length ? rows.map(function (r, i) { return UI.filter === "call" ? callRow(r) : spotRow(r, UI.sort === "follow", UI.filter === "visit" && UI.sort === "rank" ? i + 1 : 0); }).join("") : empty()) + "</div>";
    if (UI.filter === "call") h += '<p class="foot">' + rows.length + " places you have not contacted and have no visit planned for, best first. Call, then tap what happened. It saves a dated note and moves on. Ask: who decides on placing machines, and what is their name and email?</p>"; else
    if (UI.filter === "visit") h += '<p class="foot">' + rows.length + " places worth driving to, in order. A visit that is due today comes first. After that it is profit times the chance of a yes, marked down for the drive. Nothing past " + Math.round(R.S.maxDrive) + " minutes is on this list, and no store where a head office decides.</p>"; else
    h += '<p class="foot">' + rows.length + " spots, best first: middle-case profit times the chance of a yes, marked down for the drive. Call first means a head office decides, so phone before you drive. Far means past " + Math.round(R.S.maxDrive) + " minutes. All numbers are estimates.</p>";
    return h;
  }
  var LMAP = null;
  function vMap(rows) {
    if (window.L) return '<div class="mapwrap"><div id="lmap" role="application" aria-label="Map of spots"></div></div><p class="foot">Blue: open lead. Green: placed. Gray: closed. Bigger pin: more middle-case profit. Numbers are ranks. Tap a pin for details. Map data from OpenStreetMap, loaded over the internet.</p>';
    return vMapSvg(rows);
  }
  function initMap() {
    var el = $("lmap"); if (!el || !window.L) { if (LMAP) { LMAP.remove(); LMAP = null; } return; }
    if (LMAP) { try { UI.mapView = { c: LMAP.getCenter(), z: LMAP.getZoom() }; } catch (x) {} LMAP.remove(); LMAP = null; }
    var S = R.S, L = window.L, map = L.map(el, { zoomControl: false, attributionControl: true });
    LMAP = map; map.attributionControl.setPrefix(false);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    var pts = [[S.home.lat, S.home.lng]];
    L.marker([S.home.lat, S.home.lng], { interactive: false, icon: L.divIcon({ className: "", html: '<div class="pin home"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(map);
    filtered().filter(function (r) { return M.hasGeo(r.spot); }).slice().reverse().forEach(function (r) {
      var sz = r.est.likely ? Math.round(24 + Math.min(16, Math.sqrt(Math.max(0, r.est.likely.profit)) / 3.5)) : 22, cls = r.open ? "open" : (r.spot.status === "placed" ? "placed" : "closed");
      var m = L.marker([r.spot.lat, r.spot.lng], { title: r.spot.name, zIndexOffset: r.open ? 1000 - (r.rank || 999) : -1000, icon: L.divIcon({ className: "", html: '<div class="pin ' + cls + '" style="width:' + sz + "px;height:" + sz + 'px">' + (r.rank || "") + "</div>", iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] }) }).addTo(map);
      m.on("click", function () { UI.open = r.spot.id; render(); $("sheet").scrollTop = 0; });
      pts.push([r.spot.lat, r.spot.lng]);
    });
    if (UI.mapView) map.setView(UI.mapView.c, UI.mapView.z); else map.fitBounds(pts, { padding: [24, 24], maxZoom: 13 });
  }
  function vMapSvg(rows) {
    var S = R.S, W = 340, H = 340, c = W / 2, mi = 14, k = (W / 2 - 14) / mi, cos = Math.cos(S.home.lat * Math.PI / 180), svg = "";
    [5, 10].forEach(function (m) { svg += '<circle cx="' + c + '" cy="' + c + '" r="' + (m * k) + '" fill="none" stroke="var(--line)"/><text x="' + (c + 3) + '" y="' + (c - m * k + 11) + '" font-size="9" fill="var(--muted)">' + m + " mi</text>"; });
    svg += '<circle cx="' + c + '" cy="' + c + '" r="' + (mi * k) + '" fill="none" stroke="var(--line)" stroke-dasharray="3 3"/>';
    rows.filter(function (r) { return M.hasGeo(r.spot); }).slice().reverse().forEach(function (r) {
      var x = c + (r.spot.lng - S.home.lng) * 69.17 * cos * k, y = c - (r.spot.lat - S.home.lat) * 69.05 * k;
      if (x < 4 || y < 4 || x > W - 4 || y > H - 4) return;
      var rad = r.est.likely ? 4 + Math.min(9, Math.sqrt(Math.max(0, r.est.likely.profit)) / 4) : 4, col = r.open ? "var(--accent)" : (r.spot.status === "placed" ? "var(--good)" : "var(--muted)");
      svg += '<g data-act="open" data-id="' + esc(r.spot.id) + '" style="cursor:pointer"><circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + rad.toFixed(1) + '" fill="' + col + '" fill-opacity="' + (r.open ? Math.min(0.9, 0.2 + 1.6 * r.pYes).toFixed(2) : 0.3) + '" stroke="' + col + '"/>' + (r.rank && r.rank <= 12 ? '<text x="' + x.toFixed(1) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="middle" font-size="9" font-weight="700" fill="var(--ink)">' + r.rank + "</text>" : "") + "<title>" + esc(r.spot.name) + "</title></g>";
    });
    svg += '<rect x="' + (c - 4) + '" y="' + (c - 4) + '" width="8" height="8" fill="var(--ink)"/><text x="' + (c + 7) + '" y="' + (c + 14) + '" font-size="10" fill="var(--ink)">Home</text>';
    return '<div class="card"><svg viewBox="0 0 ' + W + " " + H + '" style="width:100%;max-width:520px;align-self:center" role="img" aria-label="Spots plotted by distance and direction from home">' + svg + '</svg><span class="small muted">North is up. Bigger dot: more likely profit. Darker dot: better chance of a yes. Numbers are ranks 1 to 12. Tap a dot to open it. Not a street map. The square is your start point.</span></div>';
  }

  /* ---------- spot detail sheet ---------- */
  var CHECKS = { sells: "Already sells Pokémon packs", machine: "Already has a card machine", stairs: "Needs stairs", fee: "Wants 20% or more", adults: "21+ only", space: "Has outlet, WiFi and floor space" };
  function vSheet(s) {
    var r = R.byId[s.id], e = r.est, t = e.traffic || {}, ro = D.canWrite ? "" : " disabled";
    var h = '<div class="row"><button class="btn" data-act="close">Back</button><span class="grow"></span>' + (r.rank ? '<span class="pill">Rank ' + r.rank + "</span>" : "") + "</div>";
    h += '<div class="head"><span class="st s-' + esc(s.status) + '">' + esc(M.STATUSES[s.status] || s.status) + "</span><h2>" + esc(s.name) + '</h2><div class="muted">' + esc(s.address || "Address not recorded") + (r.drive != null ? " · about " + Math.round(r.drive) + " min from home" : "") + "</div>" + (vAt(s) ? '<div class="pills"><span class="pill warn wrap">Be there at ' + vAt(s) + (s.visitWhy ? ": " + esc(s.visitWhy) : "") + "</span></div>" : "") + "</div>";
    var breaks = []; var ck = s.checks || {};
    if (ck.sells === "yes") breaks.push("sells Pokémon"); if (ck.machine === "yes") breaks.push("has a card machine"); if (ck.stairs === "yes") breaks.push("stairs"); if (ck.fee === "yes") breaks.push("fee of 20%+"); if (ck.adults === "yes") breaks.push("21+ only");
    if (s.cat === "gas") breaks.push("gas station: starter spot only");
    if (breaks.length) h += '<div class="pills"><span class="pill bad">Breaks your rules: ' + esc(breaks.join(", ")) + "</span></div>";
    var onRoute = UI.routeSel && UI.routeSel.indexOf(s.id) >= 0;
    h += '<div class="quick">' + (httpsOnly(s.maps) ? '<a class="qa" href="' + esc(s.maps) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>Maps</a>' : "") + (s.phone ? '<a class="qa" href="tel:' + esc(String(s.phone).replace(/[^0-9+]/g, "")) + '" aria-label="Call store ' + esc(s.phone) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h3l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16.5 16.5 0 0 1 4.5 5.5a2 2 0 0 1 2-2z"/></svg>Call</a>' : "") + '<button class="qa' + (onRoute ? " on" : "") + '" data-act="to-route" data-id="' + esc(s.id) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8"/></svg>' + (onRoute ? "On route" : "Add to route") + "</button></div>";
    if (s.phone) h += '<div class="small muted">Store phone: ' + esc(s.phone) + "</div>";
    var ask = UI.askNext === s.id, cph = phoneOf(s);
    h += '<div class="card next' + (ask ? " ask" : "") + '"><h3>' + (ask ? "Saved. What is the next step here?" : "Next step") + '</h3><div class="row"><label class="f" style="flex-basis:100%">What you need to do<textarea id="todo-in" class="one" rows="2" data-f="todo" placeholder="Example: text the manager the photo"' + ro + '>' + esc(s.todo || "") + '</textarea></label><label class="f">Do it by<input type="date" data-f="followUp" value="' + esc(s.followUp || "") + '"' + ro + "></label></div>" + (s.followUpSuggested ? '<span class="small muted">This date is a suggestion. Change it if you agreed on another day.</span>' : "") + ((s.todo || cph || s.email) ? '<div class="row">' + (s.todo ? '<button class="btn primary" data-act="todo-done" data-id="' + esc(s.id) + '"' + ro + ">Mark done</button>" : "") + (cph ? '<a class="btn" href="' + esc(smsHref(s)) + '">Text contact</a><a class="btn" href="tel:' + cph + '">Call contact</a>' : "") + (s.email ? '<a class="btn" href="' + esc(mailHref(s)) + '">Write email</a>' : "") + "</div>" : "") + ((s.draft || cph || s.email) ? '<label class="f">Message to send (opens in Messages or Mail when you tap the button)<textarea data-f="draft"' + ro + ">" + esc(s.draft || "") + "</textarea></label>" : "") + '<span class="small muted">Leave this empty when you are waiting on them. Anything written here shows at the top of Today.</span></div>';
    if (s.status !== "placed") h += '<div class="card"><h3>Just visited or called? Tap what happened</h3><div class="outs">' + [["talked", "Talked, waiting on them"], ["interested", "Interested"], ["yes", "They said yes"], ["later", "Not now"], ["no", "They said no"]].map(function (o) { return '<button class="chip" data-act="outcome" data-v="' + o[0] + '" data-id="' + esc(s.id) + '"' + ro + ">" + o[1] + "</button>"; }).join("") + '</div><span class="small muted">One tap sets the status and adds a dated note. Then write the next step above.</span></div>';
    var pitch = window.LJStore ? clean(window.LJStore.page("pitch")) : ""; if (pitch && r.open) h += pitch;
    if (e.likely) h += '<div class="card hero2"><div class="grow"><span class="small muted">Middle-case profit a month</span><b class="big num">' + money(e.likely.profit) + '</b><span class="small muted num">' + money(e.low.profit) + " cautious to " + money(e.high.profit) + " strong</span></div>" + (r.open ? '<div class="yes"><b class="num">' + pct(r.pYes) + '</b><span class="small muted">chance of a yes</span></div>' : "") + "</div>";
    // estimates
    h += '<div class="card"><h3>Estimate per month</h3>';
    if (e.likely) {
      h += '<div class="est"><span></span><span class="h">Cautious</span><span class="h">Middle</span><span class="h">Strong</span>';
      [["Packs a day", function (x) { return n1(x.packs); }], ["Sales", function (x) { return money(x.sales); }], ["Your profit", function (x) { return money(x.profit); }], ["Store's 10%", function (x) { return money(x.share); }]].forEach(function (row) {
        h += '<span class="small muted">' + row[0] + '</span><span class="v">' + row[1](e.low) + '</span><span class="v mid">' + row[1](e.likely) + '</span><span class="v">' + row[1](e.high) + "</span>";
      });
      h += "</div>";
      var why = e.basis === "sales" ? "From your real sales here: " + e.actual.packs + " packs over " + e.actual.days + " days." : e.basis === "day" ? "From about " + Math.round(t.perDay).toLocaleString("en-US") + " customers a day, the number saved under Tracker. Not everyone walks past the machine, so expect less than the middle case until real sales say otherwise." : e.basis === "count" ? "From your count of about " + Math.round(t.per5) + " people per 5 minutes" + (t.weather ? ", taken in bad weather, so it may run low." : ".") : e.basis === "weather" ? "Your count (" + Math.round(t.count) + " per 5 minutes) was taken in bad weather. Using the review-based guess of " + t.per5 + " instead because it is higher." : "No door count yet. Rough guess from " + (s.reviews || 0).toLocaleString("en-US") + " Google reviews. Count the door to firm this up.";
      h += '<span class="small muted">' + esc(why) + " Confidence: " + esc(e.conf) + ".</span>" + (e.basis === "sales" ? "" : '<span class="small muted">Middle assumes 1 buyer in ' + Math.round(1 / R.cal.capture) + " people who walk in. Cautious and strong divide and multiply that by about " + R.cal.factor.toFixed(1) + ".</span>");
    } else h += '<span class="muted">No estimate yet. Add a door count below.</span>';
    if (s.reviews != null) h += '<span class="small muted">Google: ' + esc(s.rating) + " stars, " + Number(s.reviews).toLocaleString("en-US") + " reviews (" + esc(s.gDate || "") + ").</span>";
    h += "</div>";
    // tracker
    h += '<div class="card"><h3>Tracker</h3><div class="row"><label class="f">Status<select data-f="status"' + ro + ">" + opts(M.STATUSES, s.status) + "</select></label></div>";
    h += '<div class="row"><label class="f" style="flex-basis:100%">Name<input type="text" data-f="name" value="' + esc(s.name || "") + '"' + ro + "></label></div>";
    h += '<div class="row"><label class="f" style="flex:2">Address<input type="text" data-f="address" value="' + esc(s.address || "") + '"' + ro + '></label><label class="f">Map pin (lat, lng)<input type="text" data-pin="1" value="' + (M.hasGeo(s) ? esc(s.lat.toFixed(5) + ", " + s.lng.toFixed(5)) : "") + '" placeholder="33.85, -84.21"' + ro + '></label></div>' + (M.hasGeo(s) ? "" : '<span class="small muted">No map pin yet, so this spot cannot go on a route. In Google Maps, press and hold the place, copy the two numbers, and paste them here.</span>');
    h += '<div class="row"><label class="f">Who to ask for<input type="text" data-f="contact" value="' + esc(s.contact || "") + '"' + ro + '></label></div><div class="row"><label class="f">Their phone / notes on numbers<input type="text" data-f="phone2" value="' + esc(s.phone2 || "") + '"' + ro + '></label><label class="f">Email<input type="email" data-f="email" value="' + esc(s.email || "") + '"' + ro + "></label></div>";
    h += '<div class="row"><label class="f">Who decides<select data-f="decision"' + ro + ">" + opts(M.DECISIONS, s.decision) + '</select></label><label class="f">Type of place<select data-f="cat"' + ro + ">" + opts(M.DEFAULTS.cat, s.cat) + '</select></label></div><div class="row"><label class="f">Other stores a yes opens<input type="number" min="0" max="20" data-f="unlocks" data-num="1" value="' + esc(s.unlocks || 0) + '"' + ro + '></label><label class="f">Hours open per day<input type="number" min="1" max="24" data-f="hrs" data-num="1" value="' + esc(s.hrs || 12) + '"' + ro + "></label></div>";
    h += '<div class="row"><label class="f">Customers a day, if known<input type="number" min="0" step="100" data-f="perDay" data-num="1" value="' + esc(s.perDay || "") + '" placeholder="From the store or a news story"' + ro + '></label><label class="f">Best time to be there<input type="time" data-f="visitAt" value="' + esc(s.visitAt || "") + '"' + ro + '></label></div><div class="row"><label class="f" style="flex-basis:100%">Why that time<input type="text" data-f="visitWhy" value="' + esc(s.visitWhy || "") + '" placeholder="Example: opens at 9, packed by 10"' + ro + '></label></div><span class="small muted">A route puts timed stops first and tells you when to leave.</span>';
    if (s.decisionConfirmed === false) h += '<span class="small muted">Who decides here is my guess from public listings, not confirmed.</span>';
    h += "</div>";
    // notes
    h += '<div class="card"><h3>Notes</h3>' + (s.notes || []).slice().reverse().map(function (n) { return '<div class="note"><div class="small muted">' + esc(n.d) + " · " + esc(n.by || "") + "</div>" + esc(n.t) + "</div>"; }).join("") + '<textarea id="note-text" placeholder="What happened, who you spoke with, what they asked for"' + ro + '></textarea><div class="row"><button class="btn primary" data-act="add-note" data-id="' + esc(s.id) + '"' + ro + ">Save note</button>" + (D.sample ? '<button class="btn" data-act="draft" data-id="' + esc(s.id) + '">Draft a follow-up with Claude</button>' : "") + '</div><div id="draft-out"></div></div>';
    // counts
    h += '<div class="card"><h3>Door counts</h3>' + ((s.counts || []).length ? (s.counts || []).map(function (c) { return '<div class="note">' + esc(c.n) + " people in " + esc(c.min) + " min · " + esc(c.when || "") + (c.cond && c.cond !== "clear" ? " · " + esc(c.cond) : "") + (c.note ? '<div class="small muted">' + esc(c.note) + "</div>" : "") + "</div>"; }).join("") : '<span class="muted">None yet. A 5-minute count at a busy hour is the best data you can add.</span>');
    if (UI.counter && UI.counter.id === s.id) h += '<div class="row"><button class="btn primary" data-act="tap" style="flex:1;min-height:84px;font-size:20px">Tap for each person: <span id="tap-n">' + UI.counter.n + '</span></button></div><div class="row"><span class="grow num" id="tap-t"></span><button class="btn" data-act="tap-undo">Undo one</button><button class="btn" data-act="tap-save">Stop and save</button></div>';
    else h += '<div class="row"><button class="btn primary" data-act="tap-start" data-id="' + esc(s.id) + '"' + ro + '>Start a 5-minute tap count</button></div><div class="row"><label class="f">People<input type="number" id="c-n" min="1"></label><label class="f">Minutes<input type="number" id="c-min" value="5" min="1"></label><label class="f">Weather<select id="c-cond"><option value="clear">Clear</option><option value="rain">Rain</option><option value="storm">Storm</option><option value="cold">Very cold</option></select></label></div><div class="row"><label class="f">Day and time<input type="text" id="c-when" placeholder="Sat 2pm"></label><button class="btn" data-act="add-count" data-id="' + esc(s.id) + '"' + ro + ">Save count</button></div>";
    h += "</div>";
    // checks
    h += '<div class="card"><h3>Your rules, checked on the visit</h3><div class="checks">' + Object.keys(CHECKS).map(function (k) { return "<span>" + CHECKS[k] + '</span><select data-check="' + k + '"' + ro + ">" + opt("", "Not checked", ck[k] || "") + opt("yes", "Yes", ck[k] || "") + opt("no", "No", ck[k] || "") + "</select>"; }).join("") + "</div></div>";
    // sources
    var src = (s.sources || []).filter(function (x) { return httpsOnly(x.u); });
    if (src.length || httpsOnly(s.maps)) h += '<div class="card"><h3>Sources</h3>' + (httpsOnly(s.maps) ? '<a href="' + esc(s.maps) + '">Google Maps listing</a>' : "") + src.map(function (x) { return '<a href="' + esc(x.u) + '">' + esc(x.t || x.u) + "</a>"; }).join("") + (s.fromSearch ? '<span class="small muted">Found by a web search from this app. Not verified.</span>' : "") + "</div>";
    if (!s.seed) h += '<button class="btn danger" data-act="del-spot" data-id="' + esc(s.id) + '"' + ro + ">Delete this spot</button>";
    return h;
  }

  /* ---------- visit mode: one stop at a time ---------- */
  var VOUT = { yes: ["yes", "They said yes.", "Text to set the install day, then get the agreement signed", 1, "Hi [name], this is LJ Card Vending. Thank you for saying yes to the trading card machine at [store]. What day works best for us to bring it in?"], interested: ["interested", "They are interested.", "Text the packet and video, then check in", 2, "Hi [name], this is LJ Card Vending. Thank you for talking with us today at [store]. Here is the info packet and a short video of the machine. What questions can I answer?"], talked: ["contacted", "Talked to them. Waiting to hear back.", "Text a check-in and ask for a decision date", 2, "Hi [name], this is LJ Card Vending. Thank you for your time today at [store]. Here is the info packet and a short video of the machine. Is there anything else you need from us to decide?"], away: [null, "Visited. The person who decides was not in.", "Go back when the person who decides is in", 2, ""], later: ["not_now", "Not now. Come back later.", "Come back and ask again", 30, ""], no: ["no", "They said no.", "", 0, ""] };
  var VLAB = [["yes", "They said yes"], ["interested", "Interested"], ["talked", "Talked, waiting"], ["away", "Decider not in"], ["later", "Not now"], ["no", "They said no"]];
  function visitSave() { try { if (UI.visit) localStorage.setItem("lj-visit", JSON.stringify(UI.visit)); else localStorage.removeItem("lj-visit"); } catch (x) {} }
  function visitStart(ids) { UI.visit = { ids: ids, i: 0, step: "arrive", out: null, log: {}, day: today() }; visitSave(); }
  function vVisit() {
    var V = UI.visit, n = V.ids.length, s = D.spots[V.ids[V.i]], ro = D.canWrite ? "" : " disabled";
    var h = '<div class="vhead"><button class="btn" data-act="visit-end">End visits</button><span class="grow"></span><span class="small muted num">' + (V.step === "done" ? "All stops done" : "Stop " + (V.i + 1) + " of " + n) + '</span></div><div class="vdots" aria-hidden="true">' + V.ids.map(function (id, i) { return '<i class="' + (V.log[id] ? "d " + V.log[id] : i === V.i && V.step !== "done" ? "cur" : "") + '"></i>'; }).join("") + "</div>";
    if (V.step === "done" || !s) {
      var cnt = {}; Object.keys(V.log).forEach(function (k) { cnt[V.log[k]] = (cnt[V.log[k]] || 0) + 1; });
      h += '<div class="card"><h2>Visits done</h2><span class="muted">' + Object.keys(V.log).length + " of " + n + " stops logged. " + VLAB.filter(function (o) { return cnt[o[0]]; }).map(function (o) { return o[1] + ": " + cnt[o[0]]; }).join(". ") + (cnt.skip ? ". Skipped: " + cnt.skip : "") + '.</span><span class="small muted">Every stop has its note and next step saved. Copy the report and paste it to Claude to get tomorrow\'s plan.</span><div class="row"><button class="btn primary" data-act="copy-report">Copy today\'s report for Claude</button><button class="btn" data-act="visit-end">Close</button></div><span class="small muted" id="rep-msg"></span><textarea id="rep-box" class="hide" readonly rows="8" aria-label="Report text"></textarea></div>';
      return h;
    }
    var store = String(s.phone || "").replace(/[^0-9+]/g, ""), last = (s.notes || []).filter(function (x) { return x && x.by !== "Claude"; }).slice(-1)[0];
    if (V.step === "arrive") {
      h += '<div class="card vcard"><span class="st s-' + esc(s.status) + '">' + esc(M.STATUSES[s.status] || s.status) + "</span><h2>" + esc(s.name) + '</h2><span class="muted">' + esc(s.address || "") + '</span><div class="row">' + (httpsOnly(s.maps) ? '<a class="btn primary" href="' + esc(s.maps) + '">Directions</a>' : "") + (store ? '<a class="btn" href="tel:' + esc(store) + '">Call store</a>' : "") + '<button class="btn" data-act="open" data-id="' + esc(s.id) + '">Full page</button></div></div>';
      h += '<div class="card"><h3>When you walk in</h3><p class="say">' + (s.contact ? (/^ask for/i.test(s.contact) ? "" : "Ask for ") + esc(String(s.contact).split(/[.(]/)[0].slice(0, 70)) + "." : "“Who decides on placing machines here, and are they in right now?”") + "</p>" + (s.todo ? '<span class="small"><b>Your step here:</b> ' + esc(s.todo) + "</span>" : "") + (last ? '<span class="small muted">Last note, ' + esc(last.d) + ": " + esc(String(last.t).slice(0, 220)) + "</span>" : "") + '<span class="small muted">Leave with three things: a name, a number and a day.</span></div>';
      var pitch = window.LJStore ? clean(window.LJStore.page("pitch")) : ""; if (pitch) h += fold("pitch", "What to say", null, pitch);
      h += '<div class="card"><h3>What happened?</h3><div class="vouts">' + VLAB.map(function (o) { return '<button class="vo v-' + o[0] + '" data-act="visit-out" data-v="' + o[0] + '"' + ro + ">" + o[1] + "</button>"; }).join("") + '</div><span class="small muted">One tap saves the result with today\'s date. The next screen writes the follow-up for you.</span></div><button class="btn" data-act="visit-skip">Skip this stop</button>';
      return h;
    }
    var O = VOUT[V.out] || VOUT.talked, lab = (VLAB.filter(function (o) { return o[0] === V.out; })[0] || ["", ""])[1], cn = s.contact && !/^ask for|decides/i.test(s.contact) ? String(s.contact).split(/[,(]/)[0].trim() : "";
    h += '<div class="card"><span class="pill s-' + esc(O[0] || "contacted") + '" style="align-self:flex-start">Saved: ' + esc(lab) + "</span><h2>" + esc(s.name) + "</h2>";
    h += '<div class="row"><label class="f">Who did you talk to?<input type="text" id="v-contact" value="' + esc(cn) + '" placeholder="Name and role"' + ro + '></label><label class="f">Their phone<input type="tel" id="v-phone" value="' + esc(phoneOf(s)) + '" placeholder="Cell number"' + ro + "></label></div>";
    if (V.out !== "no") h += '<label class="f">Next step<textarea id="v-todo" class="one" rows="2"' + ro + ">" + esc(O[2]) + '</textarea></label><div class="row"><label class="f">Do it by<input type="date" id="v-due" value="' + esc(plusDays(O[3])) + '"' + ro + "></label></div>";
    h += '<label class="f">' + (V.out === "no" ? "Why did they say no? (optional)" : V.out === "away" ? "When are they in? Anything else?" : "Anything to remember? (optional)") + '<textarea id="v-note" class="one" rows="2"' + ro + "></textarea></label>";
    if (O[4]) h += '<label class="f">Follow-up text, written for you. It opens in Messages from the spot\'s Text button.<textarea id="v-draft" rows="5"' + ro + ">" + esc(O[4].replace("[store]", s.name)) + "</textarea></label>";
    h += '<button class="btn primary wide" data-act="visit-save"' + ro + ">" + (V.i + 1 < n ? "Save and go to the next stop" : "Save and finish") + "</button></div>";
    return h;
  }

  /* ---------- route ---------- */
  function routeCands() { return R.rows.filter(function (r) { return r.open && M.hasGeo(r.spot); }); }
  function autoPick() {
    var S = Object.assign({}, R.S), budget = UI.routeHours * 60, picked = [], cands = visitNext().filter(function (r) { return !(visitDue(r.spot) && r.spot.followUp && r.spot.followUp > UI.routeDate); }).sort(function (a, b) {
      var ad = visitDue(a.spot) && a.spot.followUp && a.spot.followUp <= UI.routeDate ? 1 : 0, bd = visitDue(b.spot) && b.spot.followUp && b.spot.followUp <= UI.routeDate ? 1 : 0; return (bd - ad) || (b.go - a.go);
    });
    cands.forEach(function (r) { if (picked.length >= 12) return; var trial = picked.concat([r.spot]); if (M.route(trial, S, 0).totalMin <= budget) picked = trial; });
    UI.routeSel = picked.map(function (s) { return s.id; });
  }
  function vRoute() {
    if (!R.rows.length) return empty();
    if (UI.visit) return vVisit();
    if (!UI.routeSel) autoPick();
    var S = R.S, sel = UI.routeSel.map(function (id) { return D.spots[id]; }).filter(function (s) { return s && M.hasGeo(s); });
    var st = UI.routeStart.split(":"), startMin = (+st[0]) * 60 + (+st[1] || 0), rt = M.route(sel, S, startMin), links = M.mapsLinks(rt.legs, S);
    var dow = new Date(UI.routeDate + "T12:00:00").getDay();
    var h = '<div class="card"><div class="row"><label class="f">Day<input type="date" id="r-date" value="' + esc(UI.routeDate) + '"></label><label class="f">Leave at<input type="time" id="r-start" value="' + esc(UI.routeStart) + '"></label><label class="f">Hours you have<input type="number" id="r-hours" min="1" max="12" step="0.5" value="' + esc(UI.routeHours) + '"></label></div>' + (dow === 0 ? '<span class="pill bad" style="align-self:flex-start">That is a Sunday. You said never Sundays.</span>' : "") + '<div class="row"><button class="btn primary" data-act="auto-route">Pick the best stops for me</button><button class="btn" data-act="clear-route">Clear</button></div>' + (D.cfg.route && D.cfg.route.date >= today() && Array.isArray(D.cfg.route.sel) ? '<div class="row"><button class="btn" data-act="plan-route">Use the ' + esc(fmtDate(D.cfg.route.date)) + " plan (" + D.cfg.route.sel.length + " stops)</button></div>" : "") + "</div>";
    if (rt.legs.length) {
      if (rt.leaveBy != null && Math.abs(startMin - rt.leaveBy) > 4) { var lb = Math.floor(rt.leaveBy), lv = (lb < 600 ? "0" : "") + Math.floor(lb / 60) + ":" + (lb % 60 < 10 ? "0" : "") + (lb % 60); h += '<div class="card"><b>Leave at ' + clock(lb) + " to reach " + esc(rt.legs[0].spot.name) + " at " + vAt(rt.legs[0].spot) + '</b><span class="small muted">' + esc(rt.legs[0].spot.visitWhy || "That stop has a best time saved.") + '</span><div class="row"><button class="btn primary" data-act="leave-fix" data-v="' + lv + '">Set leave time to ' + clock(lb) + "</button></div></div>"; }
      h += '<div class="card"><h3>' + esc(fmtDate(UI.routeDate)) + " · " + rt.legs.length + " stops · " + (rt.totalMin / 60).toFixed(1) + " hours · " + Math.round(rt.miles) + ' miles</h3><div class="list">' + rt.legs.map(function (l, i) {
        var r = R.byId[l.spot.id];
        return '<button class="spot" data-act="open" data-id="' + esc(l.spot.id) + '"><span class="rk num">' + (i + 1) + '</span><span class="grow"><span class="nm">' + esc(l.spot.name) + '</span><span class="meta"><span><b>' + clock(l.arrive) + "</b></span><span>" + Math.round(l.driveMin) + ' min drive</span><span class="st s-' + esc(l.spot.status) + '">' + esc(M.STATUSES[l.spot.status]) + "</span></span>" + (l.fixed ? '<span class="small" style="display:block;margin-top:3px"><b>Timed stop' + (l.late ? ", running late" : "") + ":</b> be there at " + vAt(l.spot) + (l.spot.visitWhy ? ". " + esc(l.spot.visitWhy) : "") + "</span>" : "") + (l.spot.todo ? '<span class="small" style="display:block;margin-top:3px"><b>To do:</b> ' + esc(l.spot.todo) + "</span>" : "") + (l.spot.contact ? '<span class="small muted" style="display:block;margin-top:2px">Ask for: ' + esc(String(l.spot.contact).slice(0, 80)) + "</span>" : "") + '</span><span class="rt"><b class="num">' + (r && r.est.likely ? money(r.est.likely.profit) : "") + '</b></span><span class="chev" aria-hidden="true"></span></button>';
      }).join("") + '</div><span class="small muted">Home by about ' + clock(startMin + rt.totalMin) + ". " + S.stopMin + " minutes allowed per stop. Drive times are estimates from distance, not live traffic. Check each store's hours before you go.</span><div class=\"row\"><button class=\"btn primary\" data-act=\"visit-start\">Start visits, one stop at a time</button></div><div class=\"row\">" + links.map(function (u, i) { return '<a class="btn" href="' + esc(u) + '">Open in Google Maps' + (links.length > 1 ? " (part " + (i + 1) + ")" : "") + "</a>"; }).join("") + "</div></div>";
    } else h += '<div class="card"><span class="muted">No stops picked. Tick spots below or use the button above.</span></div>';
    h += '<h3>Pick stops</h3><div class="list">' + routeCands().slice(0, 40).map(function (r) {
      var on = UI.routeSel.indexOf(r.spot.id) >= 0;
      return '<label class="spot" style="grid-template-columns:28px 1fr auto;cursor:pointer;align-items:start"><input type="checkbox" data-route="' + esc(r.spot.id) + '"' + (on ? " checked" : "") + ' style="width:20px;height:20px;margin-top:2px"><span class="grow"><span class="nm">' + esc(r.spot.name) + '</span><span class="meta"><span>Rank ' + r.rank + "</span><span>" + Math.round(r.drive) + ' min from home</span>' + (r.how === "call" ? "<span>Call first</span>" : "") + (r.far ? "<span>Far</span>" : "") + '<span class="st s-' + esc(r.spot.status) + '">' + esc(M.STATUSES[r.spot.status]) + '</span></span></span><span class="rt small muted num">' + pct(r.pYes) + " yes</span></label>";
    }).join("") + "</div>";
    return h;
  }

  /* ---------- sales ---------- */
  function spotOptions(cur) {
    var rows = R.rows.slice().sort(function (a, b) { var ap = a.spot.status === "placed" ? 0 : 1, bp = b.spot.status === "placed" ? 0 : 1; return (ap - bp) || (a.spot.name < b.spot.name ? -1 : 1); });
    return '<option value="">Choose a spot</option>' + rows.map(function (r) { return opt(r.spot.id, (r.spot.status === "placed" ? "● " : "") + r.spot.name, cur); }).join("");
  }
  function vSales() {
    var l30 = last30(), ro = D.canWrite ? "" : " disabled";
    var h = '<div class="card"><div class="row"><span class="grow"><b class="num" style="font:700 24px var(--display)">' + money(l30.gross) + '</b><div class="small muted">Sales in the last 30 days, before tax · ' + Math.round(l30.packs) + ' packs</div></span><span class="num">' + pct(Math.max(0, Math.min(1, profit30(l30, placedN()) / goalCfg().profit))) + ' of profit goal</span></div><div class="bar"><i style="width:' + Math.max(0, Math.min(100, profit30(l30, placedN()) / goalCfg().profit * 100)) + '%"></i></div><span class="small muted">' + calText() + "</span></div>";
    h += '<div class="card"><h3>Log sales</h3><div class="row"><label class="f" style="flex:2">Spot<select id="s-spot"' + ro + ">" + spotOptions("") + '</select></label></div><div class="row"><label class="f">From<input type="date" id="s-from"></label><label class="f">To<input type="date" id="s-to" value="' + today() + '"></label></div><div class="row"><label class="f">Packs sold<input type="number" id="s-packs" min="0"></label><label class="f">Sales before tax ($)<input type="number" id="s-gross" min="0" step="0.01"></label></div><div class="row"><button class="btn primary" data-act="add-sale"' + ro + '>Save sales</button></div><span class="small muted">Use the totals from the Nayax report for those dates. Weekly entries teach the app fastest.</span></div>';
    h += '<div class="card"><h3>Import a Nayax or Awish export</h3><span class="small muted">Export a sales report as CSV or Excel, then choose the file here. The app reads dates and amounts, shows you the totals, and saves one entry. Nothing is sent anywhere else.</span><input type="file" id="imp-file" accept=".csv,.xlsx,.xls,.txt"' + ro + ">" + vImport() + "</div>";
    var bySpot = {}; D.sales.forEach(function (e) { bySpot[e.spotId] = 1; });
    var ids = Object.keys(bySpot).filter(function (id) { return D.spots[id]; });
    if (ids.length) h += '<div class="card"><h3>Estimate against real sales</h3><div class="scroll"><table><tr><th>Spot</th><th>Days</th><th>Real / day</th><th>First guess / day</th></tr>' + ids.map(function (id) { var a = M.actual(id, D.sales), g = M.estimate(D.spots[id], R.S, null, []); return "<tr><td>" + esc(D.spots[id].name) + "</td><td>" + a.days + "</td><td>" + n1(a.perDay) + "</td><td>" + (g.likely ? n1(g.likely.packs) : "") + "</td></tr>"; }).join("") + "</table></div></div>";
    h += '<div class="card"><h3>Entries</h3>' + (D.sales.length ? '<div class="scroll"><table><tr><th>Spot</th><th>From</th><th>To</th><th>Packs</th><th>Sales</th><th></th></tr>' + D.sales.slice().sort(function (a, b) { return a.to < b.to ? 1 : -1; }).map(function (e) { return "<tr><td>" + esc((D.spots[e.spotId] || {}).name || "Removed spot") + "</td><td>" + esc(e.from) + "</td><td>" + esc(e.to) + "</td><td>" + esc(e.packs) + "</td><td>" + money(e.gross) + '</td><td><button class="btn danger" style="min-height:30px;padding:3px 8px" data-act="del-sale" data-id="' + esc(e.id) + '"' + ro + ">Delete</button></td></tr>"; }).join("") + "</table></div>" : '<span class="muted">No sales logged yet.</span>') + "</div>";
    return h;
  }
  function vImport() {
    var I = UI.imp; if (!I) return "";
    if (I.error) return '<span class="pill bad" style="align-self:flex-start">' + esc(I.error) + "</span>";
    var cols = I.header.map(function (c, i) { return [i, c || "Column " + (i + 1)]; });
    function sel(k, label, allowNone) { return '<label class="f">' + label + '<select data-imp="' + k + '">' + (allowNone ? opt(-1, "None", I.map[k]) : "") + cols.map(function (c) { return opt(c[0], c[1], I.map[k]); }).join("") + "</select></label>"; }
    var s = M.summarizeRows(I.rows, I.map);
    return '<div class="row">' + sel("date", "Date column") + sel("amount", "Amount column") + sel("qty", "Quantity column", true) + '</div><div class="note">' + s.used + " rows read, " + s.skipped + " skipped. " + Math.round(s.packs) + " packs, " + money(s.gross) + ", " + esc(s.from || "?") + " to " + esc(s.to || "?") + '.<div class="small muted">If the amount column includes sales tax, the total here does too. Pick a before-tax column if the report has one.</div></div><div class="row"><label class="f" style="flex:2">Save to spot<select id="imp-spot">' + spotOptions("") + '</select></label><button class="btn primary" data-act="imp-save">Save as one entry</button></div>';
  }
  function readImport(file) {
    function use(rows) {
      try {
        var hi = 0; for (var i = 0; i < Math.min(rows.length, 15); i++) if (rows[i].filter(function (c) { return String(c).trim(); }).length >= 3) { hi = i; break; }
        var header = (rows[hi] || []).map(String), body = rows.slice(hi + 1), g = M.guessColumns(header);
        if (!body.length) throw new Error("empty");
        UI.imp = { header: header, rows: body, map: { date: g.date < 0 ? 0 : g.date, amount: g.amount < 0 ? Math.min(1, header.length - 1) : g.amount, qty: g.qty, machine: g.machine } };
      } catch (e) { UI.imp = { error: "That file could not be read. Export it as CSV and try again." }; }
      render();
    }
    var rd = new FileReader();
    if (!/\.xlsx?$/i.test(file.name)) { rd.onload = function () { use(M.parseCSV(String(rd.result))); }; rd.readAsText(file); return; }
    function excel() { rd.onload = function () { try { var wb = window.XLSX.read(rd.result, { type: "array", cellDates: true }); use(window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" })); } catch (e) { use([]); } }; rd.readAsArrayBuffer(file); }
    if (window.XLSX) return excel();
    var sc = document.createElement("script"); sc.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    sc.onload = excel; sc.onerror = function () { UI.imp = { error: "Excel files could not be opened here. Export the report as CSV and choose that file." }; render(); };
    document.head.appendChild(sc);
  }

  /* ---------- plan ---------- */
  function simDefaults() {
    var top = R.rows.filter(function (r) { return r.open && r.est.likely; }).slice().sort(function (a, b) { return b.est.likely.profit - a.est.likely.profit; }).slice(0, 10);
    function avg(k) { if (!top.length) return 0; var v = top.map(function (r) { return r.est[k].packs; }).sort(function (x, y) { return x - y; }), md = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; return Math.round(md * 2) / 2; }
    var placed = R.rows.filter(function (r) { return r.spot.status === "placed"; }).length;
    return { machines: Math.max(1, placed), cash: 0, low: Math.max(0.5, avg("low")), likely: Math.max(1, avg("likely")), high: Math.max(1.5, avg("high")), place: 2, reinvest: 100, lead: 2 };
  }
  function vPlan() {
    var d = simDefaults(), s = Object.assign({}, d, UI.sim), pp = R.perPack.avg, price = R.cal.avgPrice || pp.price, profitPack = pp.profit * price / pp.price, stock = Math.round(120 * pp.cost);
    var G = goalCfg(), now = new Date();
    function mon(m) { return new Date(now.getFullYear(), now.getMonth() + m, 1).toLocaleDateString("en-US", { month: "short", year: "2-digit" }); }
    function run(ppd) { return M.simulate({ startMachines: +s.machines, startCash: +s.cash, ppd: +ppd, price: price, profitPack: profitPack, fixed: R.S.nayaxMonthly + R.S.otherMonthly, machineCost: R.S.machineCost, stock: stock, lead: +s.lead, maxPlace: +s.place, reinvest: s.reinvest / 100, months: 24, target: G.profit * price / profitPack }); }
    var sc = [["Cautious", s.low, "var(--muted)"], ["Middle", s.likely, "var(--accent)"], ["Strong", s.high, "var(--good)"]].map(function (x) { return { name: x[0], ppd: +x[1], col: x[2], sim: run(x[1]) }; });
    function inp(k, label, step) { return '<label class="f">' + label + '<input type="number" data-sim="' + k + '" value="' + esc(s[k]) + '" min="0" step="' + (step || 1) + '"></label>'; }
    var h = '<div class="card"><h3>Growth calculator</h3><span class="small muted">Every machine is bought from profit. A machine is ordered when its full price ($' + R.S.machineCost.toFixed(2) + ") plus $" + stock + " of stock is in hand, and starts selling " + esc(s.lead) + ' months later.</span><div class="row">' + inp("machines", "Machines selling at the start") + inp("cash", "Cash set aside for machines ($)", 100) + '</div><div class="row">' + inp("low", "Packs a day per machine: cautious", 0.5) + inp("likely", "Middle", 0.5) + inp("high", "Strong", 0.5) + '</div><div class="row">' + inp("place", "New locations won per month") + inp("reinvest", "Profit put back in (%)", 5) + inp("lead", "Months from order to selling") + '</div><span class="small muted">Packs a day start from the middle of your 10 best open spots in this app. Replace them with your real number once a machine has a month of sales.</span></div>';
    h += '<div class="tiles" style="grid-template-columns:repeat(3,1fr)">' + sc.map(function (x) { return '<div class="tile"><span class="small muted">' + x.name + " · " + x.ppd + ' a day</span><b class="num">' + (x.sim.hit ? mon(x.sim.hit) : "2+ years") + '</b><span class="small muted num">' + x.sim.need + " machines for " + money(G.profit) + "</span></div>"; }).join("") + "</div>";
    // chart
    var W = 340, H = 170, pl = 34, pb = 18, mx = 24, top = Math.max(G.stretch, G.profit) * 1.2, path = "";
    sc.forEach(function (x) { var dd = x.sim.rows.map(function (r, i) { return (i ? "L" : "M") + (pl + (r.m / mx) * (W - pl - 4)).toFixed(1) + " " + (H - pb - Math.max(0, Math.min(1, r.profit / top)) * (H - pb - 6)).toFixed(1); }).join(""); path += '<path d="' + dd + '" fill="none" stroke="' + x.col + '" stroke-width="2"/>'; });
    var grid = "";
    [0, G.profit, G.stretch].forEach(function (v) { var y = H - pb - (v / top) * (H - pb - 6); grid += '<line x1="' + pl + '" x2="' + (W - 4) + '" y1="' + y + '" y2="' + y + '" stroke="var(--line)"' + (v === G.profit ? ' stroke-dasharray="4 3" stroke="var(--warn)"' : "") + '/><text x="' + (pl - 4) + '" y="' + (y + 3) + '" text-anchor="end" font-size="9" fill="var(--muted)">$' + Math.round(v / 1000) + "k</text>"; });
    [3, 6, 9, 12, 15, 18, 21, 24].forEach(function (m) { grid += '<text x="' + (pl + (m / mx) * (W - pl - 4)) + '" y="' + (H - 4) + '" text-anchor="middle" font-size="9" fill="var(--muted)">' + mon(m).split(" ")[0] + "</text>"; });
    h += '<div class="card"><h3>Monthly profit, next 24 months</h3><svg viewBox="0 0 ' + W + " " + H + '" style="width:100%" role="img" aria-label="Projected monthly profit for cautious, middle and strong cases against the ' + money(G.profit) + ' goal">' + grid + path + '</svg><div class="pills">' + sc.map(function (x) { return '<span class="pill" style="color:' + x.col + ";border-color:" + x.col + '">' + x.name + "</span>"; }).join("") + '<span class="pill warn">Goal ' + money(G.profit) + "</span></div>";
    var lk = sc[1].sim.rows;
    h += '<div class="scroll"><table><tr><th>Month (middle)</th><th>Machines</th><th>Sales</th><th>Profit</th><th>Ordered</th></tr>' + lk.filter(function (r) { return r.m === 1 || r.m % 3 === 0; }).slice(0, 9).map(function (r) { var ord = lk.slice(Math.max(0, r.m - 3), r.m).reduce(function (t, x) { return t + x.ordered; }, 0); return "<tr><td>" + mon(r.m) + "</td><td>" + r.active + "</td><td>" + money(r.sales) + "</td><td>" + money(r.profit) + "</td><td>" + ord + "</td></tr>"; }).join("") + '</table></div><span class="small muted">Ordered = machines ordered in the 3 months up to that row. This calculator buys machines only from profit, so it shows the slow path. Cash from outside moves every date earlier. Profit is before your time, gas, insurance and income tax.</span></div>';
    var fw = window.LJStore ? clean(window.LJStore.page("framework")) : ""; if (fw) h = "<h3>Plan to " + money(goalCfg().profit) + " a month</h3>" + fw + h;
    var pb = window.LJStore ? clean(window.LJStore.page("playbook")) : ""; if (pb) h += "<h3>Playbook</h3>" + pb;
    var rs = window.LJStore ? clean(window.LJStore.page("research")) : ""; if (rs) h += "<h3>Research</h3>" + rs;
    return h;
  }

  /* ---------- tools ---------- */
  var FIND = { market: "international, Asian, Hispanic or Indian supermarkets and farmers markets", entertainment: "independent family entertainment venues such as bowling alleys, skating rinks, arcades and indoor play parks", restaurant: "very busy all-ages restaurants with waits, such as Korean barbecue, hot pot and dim sum", cafe: "busy late-night bubble tea shops, bakeries and dessert cafes popular with teens and college students", mall: "ethnic indoor malls, food courts and food halls", newopen: "supermarkets, food halls and family entertainment venues that opened recently or are about to open" };
  var FINDL = { market: "Markets", entertainment: "Family entertainment", restaurant: "Restaurants with waits", cafe: "Cafes and dessert", mall: "Malls and food courts", newopen: "New and coming soon" };
  function vTools() {
    var S = R.S, pp = R.perPack, h = !D.sample ? "" : '<div class="card"><h3>Find new spots with Claude</h3><span class="small muted">Runs a live web search for places near Tucker that are not on your list yet. Results come from the web and are not verified. Visit before you trust them.</span>';
    if (D.sample) {
      h += '<div class="row"><label class="f">Look for<select id="find-cat">' + opts(FINDL, UI.findCat || "market") + '</select></label><label class="f">Around<select id="find-area">' + ["Tucker and Stone Mountain", "Duluth and Norcross", "Doraville and Chamblee", "Decatur and Clarkston", "Lilburn and Lawrenceville", "Brookhaven and Buckhead", "Dunwoody and Sandy Springs"].map(function (a) { return opt(a, a, UI.findArea || ""); }).join("") + '</select></label></div><div class="row"><button class="btn primary" data-act="find"' + (UI.finding ? " disabled" : "") + ">" + (UI.finding ? "Searching, about a minute…" : "Search") + "</button></div>";
      if (UI.findErr) h += '<span class="pill bad" style="align-self:flex-start">' + esc(UI.findErr) + "</span>";
      h += UI.found.map(function (f, i) { return '<div class="note"><b>' + esc(f.name) + "</b> · " + esc(f.address || "address not found") + '<div class="small">' + esc(f.why || "") + "</div>" + (httpsOnly(f.sourceUrl) ? '<a class="small" href="' + esc(f.sourceUrl) + '">Source</a> ' : '<span class="small muted">No source link. </span>') + (f.added ? '<span class="pill s-placed">Added</span>' : '<button class="btn" style="min-height:32px;padding:4px 10px" data-act="find-add" data-i="' + i + '">Add to my spots</button>') + "</div>"; }).join("");
      h += "</div>";
    }
    h += $("tpl-official").innerHTML;
    h += '<div class="card"><h3>Your numbers</h3><div class="scroll"><table><tr><th>Pack</th><th>Price</th><th>Cost</th><th>Card fee</th><th>Store 10%</th><th>You keep</th></tr>' + [["Japanese / Chinese", "jp"], ["English", "en"], ["151", "p151"], ["Average at your mix", "avg"]].map(function (x) { var p = pp[x[1]]; return "<tr><td>" + x[0] + "</td><td>$" + p.price.toFixed(2) + "</td><td>$" + p.cost.toFixed(2) + "</td><td>$" + p.fee.toFixed(2) + "</td><td>$" + p.share.toFixed(2) + "</td><td><b>$" + p.profit.toFixed(2) + "</b></td></tr>"; }).join("") + '</table></div><span class="small muted">Store share is 10% of the price after the card fee, as your agreement says. Mix assumed: ' + pct(S.mix.jp) + " $8 packs, " + pct(S.mix.en) + " English, " + pct(S.mix.p151) + ' 151. Once you log sales, the real average price replaces this.</span><div class="row"><label class="f">Share of people who buy, middle case (%)<input type="number" data-cfg="capture" step="0.01" min="0.01" value="' + (S.capture * 100).toFixed(2) + '"></label><label class="f">Minutes per visit stop<input type="number" data-cfg="stopMin" min="5" value="' + esc(S.stopMin) + '"></label><label class="f">Farthest drive worth making (minutes)<input type="number" data-cfg="maxDrive" min="5" max="120" value="' + esc(S.maxDrive) + '"></label><label class="f">Other monthly cost per machine ($)<input type="number" data-cfg="otherMonthly" min="0" value="' + esc(S.otherMonthly) + '"></label></div></div>';
    h += $("tpl-how").innerHTML;
    h += '<div class="card"><h3>This device</h3><div class="row"><label class="f">Your name on notes<input type="text" id="me" value="' + esc(me) + '" placeholder="LJ or Lane"></label></div><div class="row"><button class="btn" data-act="copy-csv">Copy all spots as a spreadsheet</button>' + (D.downloads ? '<button class="btn" data-act="dl-csv">Download spreadsheet</button>' : "") + '</div><span class="small muted" id="copy-msg"></span></div>';
    var gc = goalCfg();
    h += '<div class="card"><h3>Goal and daily targets</h3><div class="row"><label class="f">Profit goal a month ($)<input type="number" min="0" step="500" data-goal="profit" value="' + gc.profit + '"></label><label class="f">Stretch goal ($)<input type="number" min="0" step="500" data-goal="stretch" value="' + gc.stretch + '"></label></div><div class="row"><label class="f">Machines planned<input type="number" min="1" max="200" data-goal="machines" value="' + gc.machines + '"></label><label class="f">Machines you own now<input type="number" min="0" max="200" data-goal="owned" value="' + gc.owned + '"></label></div><div class="row"><label class="f">Goal date<input type="date" data-goal="by" value="' + esc(gc.by) + '"></label><label class="f">Contacts a day<input type="number" min="1" max="50" data-goal="touches" value="' + gc.touches + '"></label><label class="f">Days before a lead is quiet<input type="number" min="1" max="30" data-goal="quiet" value="' + gc.quiet + '"></label></div><span class="small muted">These drive the goal card, the daily check and the check-in reminders on Today.</span></div>';
    h += '<div class="card"><h3>Start point for drive times</h3><span class="small muted">Drive times and routes are measured from here' + (S.home && S.home.label ? " (now: " + esc(S.home.label) + ")" : "") + '. It is kept in your data on this phone, not on the website.</span><div class="row"><label class="f">Start point (lat, lng)<input type="text" id="home-pin" value="' + esc(S.home.lat.toFixed(5) + ", " + S.home.lng.toFixed(5)) + '" placeholder="33.87, -84.22"></label></div><span class="small muted">To change it: in Google Maps, press and hold the place, copy the two numbers, and paste them here.</span></div>';
    if (window.LJStore) h += '<div class="card"><h3>Add an update file</h3><span class="small muted">Use this for a newer data file from Claude. It adds new spots, next steps and research, and keeps the notes and changes already on this phone.</span><div class="row"><label class="btn">Add update<input type="file" id="merge-file" accept=".json,application/json" class="hide"></label></div></div>';
    if (window.LJStore) h += '<div class="card"><h3>Backup and move to another phone</h3><span class="small muted">Everything is saved in this browser only. To give your dad your latest list, tap Back up, AirDrop or text him the file, and he taps Restore on his phone. Restore replaces what is on that phone.</span><div class="row"><button class="btn primary" data-act="backup">Back up</button><label class="btn">Restore<input type="file" id="restore-file" accept=".json,application/json" class="hide"></label></div><span class="small muted" id="bk-msg"></span></div>';
    return h;
  }
  function csv() {
    var cols = ["rank", "name", "address", "status", "followUp", "contact", "phone", "phone2", "email", "decision", "cat", "pYes", "packsLow", "packsLikely", "packsHigh", "profitLikely", "reviews", "lastNote"];
    function q(v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; }
    return cols.join(",") + "\n" + R.rows.map(function (r) { var s = r.spot, e = r.est, n = (s.notes || []).slice(-1)[0]; return [r.rank || "", s.name, s.address, M.STATUSES[s.status], s.followUp, s.contact, s.phone, s.phone2, s.email, M.DECISIONS[s.decision], catLabel(s.cat), r.open ? Math.round(r.pYes * 100) + "%" : "", e.low ? n1(e.low.packs) : "", e.likely ? n1(e.likely.packs) : "", e.high ? n1(e.high.packs) : "", e.likely ? Math.round(e.likely.profit) : "", s.reviews, n ? n.t : ""].map(q).join(","); }).join("\n");
  }

  /* ---------- events ---------- */
  function onClick(ev) {
    var el = ev.target.closest("[data-act]"); if (!el) return;
    var act = el.dataset.act, id = el.dataset.id, s = id && D.spots[id];
    if (act === "open") { UI.open = id; render(); $("sheet").scrollTop = 0; }
    else if (act === "close") { stopCounter(); UI.open = null; UI.askNext = null; render(); }
    else if (act === "todo-done" && s) { saveSpot(id, { todo: "", followUp: "", followUpSuggested: false, notes: (s.notes || []).concat([{ d: today(), by: me || "You", t: "Done: " + (s.todo || "Follow up") }]).slice(-60) }); UI.open = id; UI.askNext = id; render(); $("sheet").scrollTop = 0; var ti = $("todo-in"); if (ti) ti.focus(); }
    else if (act === "outcome" && s) { var O = { talked: ["contacted", "Talked to them. Waiting to hear back."], interested: ["interested", "They are interested."], yes: ["yes", "They said yes."], later: ["not_now", "Not now. Come back later."], no: ["no", "They said no."] }[el.dataset.v]; if (!O) return; var op = { status: O[0], notes: (s.notes || []).concat([{ d: today(), by: me || "You", t: O[1] }]).slice(-60) }; if (el.dataset.v === "yes" && !s.todo) op.todo = "Set the install day and get the agreement signed"; if (el.dataset.v === "no") { op.todo = ""; op.followUp = ""; } saveSpot(id, op); if (el.dataset.stay) { banner("Saved: " + s.name + " is now " + M.STATUSES[O[0]] + "."); setTimeout(function () { if ($("banner").textContent.indexOf("Saved: ") === 0) banner(""); }, 3000); render(); return; } UI.askNext = el.dataset.v === "no" ? null : id; render(); $("sheet").scrollTop = 0; }
    else if (act === "copy-report") { var rt = reportText(), okc = function () { var e1 = $("rep-msg"); if (e1) e1.textContent = "Copied. Paste it into your chat with Claude."; }, bad = function () { var e2 = $("rep-msg"); if (!e2) return; e2.textContent = "Copy was blocked. Press and hold the text below, choose Select All, then Copy."; var bx = $("rep-box"); if (bx) { bx.value = rt; bx.className = ""; bx.focus(); bx.select(); } }; if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(rt).then(okc, bad); else bad(); }
    else if (act === "call-list") { UI.filter = "call"; UI.view = "list"; }
    else if (act === "leave-fix") { UI.routeStart = el.dataset.v; render(); }
    else if (act === "visit-start") { var vs = UI.routeSel.map(function (x) { return D.spots[x]; }).filter(function (x) { return x && M.hasGeo(x); }), vst = UI.routeStart.split(":"), vr = M.route(vs, R.S, (+vst[0]) * 60 + (+vst[1] || 0)); if (!vr.legs.length) return; visitStart(vr.legs.map(function (l) { return l.spot.id; })); render(); scrollTo(0, 0); }
    else if (act === "visit-end") { UI.visit = null; visitSave(); render(); }
    else if (act === "visit-skip" && UI.visit) { var V1 = UI.visit; V1.log[V1.ids[V1.i]] = "skip"; V1.i++; V1.step = V1.i >= V1.ids.length ? "done" : "arrive"; V1.out = null; visitSave(); render(); scrollTo(0, 0); }
    else if (act === "visit-out" && UI.visit) { var V2 = UI.visit, vid = V2.ids[V2.i], vsp = D.spots[vid], VO = VOUT[el.dataset.v]; if (!vsp || !VO) return; var vp = { notes: (vsp.notes || []).concat([{ d: today(), by: me || "You", t: VO[1] }]).slice(-60) }; if (VO[0]) vp.status = VO[0]; if (el.dataset.v === "no") { vp.todo = ""; vp.followUp = ""; } saveSpot(vid, vp); V2.out = el.dataset.v; V2.step = "after"; V2.log[vid] = el.dataset.v; visitSave(); render(); scrollTo(0, 0); }
    else if (act === "visit-save" && UI.visit) {
      var V3 = UI.visit, sid = V3.ids[V3.i], ss = D.spots[sid], gv = function (k) { var e = $(k); return e ? e.value.trim() : ""; }, sp3 = {}, nm = gv("v-contact"), phn = gv("v-phone"), nt = gv("v-note"), dr = gv("v-draft");
      if (ss) {
        if (nm) sp3.contact = nm;
        if (phn && phn.replace(/[^0-9]/g, "") !== phoneOf(ss)) sp3.phone2 = phn + (ss.phone2 ? " · earlier: " + ss.phone2 : "");
        if ($("v-todo")) { sp3.todo = gv("v-todo"); sp3.followUp = sp3.todo ? gv("v-due") : ""; sp3.followUpSuggested = false; }
        if (dr) sp3.draft = dr.replace(/ ?\[name\]/g, nm ? " " + nm.split(/[\s,]/)[0] : "");
        if (nt) sp3.notes = (ss.notes || []).concat([{ d: today(), by: me || "You", t: nt }]).slice(-60);
        saveSpot(sid, sp3);
      }
      V3.i++; V3.step = V3.i >= V3.ids.length ? "done" : "arrive"; V3.out = null; visitSave(); render(); scrollTo(0, 0);
    }
    else if (act === "fold") { var fk = el.dataset.v; UI.fold[fk] = el.dataset.open ? true : !UI.fold[fk]; render(); if (el.dataset.open) { var fe = $("fold-" + fk); if (fe && fe.scrollIntoView) fe.scrollIntoView({ block: "start", behavior: "smooth" }); } }
    else if (act === "help-off") { try { localStorage.setItem("lj-help-off", "1"); } catch (x) {} render(); }
    else if (act === "merge-go") { var mf = $("merge-file"); if (mf) mf.click(); }
    else if (act === "set-view") { UI.view = el.dataset.v === "map" ? "map" : "list"; UI.mapView = null; render(); }
    else if (act === "set-filter") { UI.filter = el.dataset.v; UI.mapView = null; if (el.dataset.go) { UI.sort = "rank"; UI.view = "list"; UI.cat = ""; UI.q = ""; location.hash = el.dataset.go; } render(); }
    else if (act === "plan-visits") { var pd = today(); if (new Date(pd + "T12:00:00").getDay() === 0) pd = plusDays(1); var pv = visitNext().filter(function (r) { return !(visitDue(r.spot) && r.spot.followUp && r.spot.followUp > pd); }).slice(0, 5); UI.routeSel = pv.map(function (r) { return r.spot.id; }); UI.routeDate = pd; location.hash = "route"; render(); }
    else if (act === "new-spot") { var name = ($("f-q").value || "").trim(); if (!name) { name = (window.prompt("Name of the new spot") || "").trim(); if (!name) return; } banner(""); UI.q = ""; UI.open = addSpot({ name: name, address: "", notes: [{ d: today(), by: me || "You", t: "Added by hand." }] }); render(); }
    else if (act === "del-spot" && s) { if (el.dataset.sure) { UI.open = null; delete D.spots[id]; recompute(); render(); chain("s:" + id, function () { return D.db.doc("spots/" + id).delete(); }); } else { el.dataset.sure = "1"; el.textContent = "Tap again to delete"; } }
    else if (act === "add-note" && s) { var t = $("note-text").value.trim(); if (!t) return; saveSpot(id, { notes: (s.notes || []).concat([{ d: today(), by: me || "You", t: t }]).slice(-60) }); render(); }
    else if (act === "add-count" && s) { var n = +$("c-n").value, m = +$("c-min").value; if (!(n > 0 && m > 0)) return; saveSpot(id, { counts: (s.counts || []).concat([{ n: n, min: m, cond: $("c-cond").value, when: $("c-when").value || fmtDate(today()), note: "" }]).slice(-30) }); render(); }
    else if (act === "tap-start") { UI.counter = { id: id, n: 0, t0: Date.now() }; UI.counter.timer = setInterval(tick, 500); render(); tick(); }
    else if (act === "tap" && UI.counter) { UI.counter.n++; $("tap-n").textContent = UI.counter.n; }
    else if (act === "tap-undo" && UI.counter) { UI.counter.n = Math.max(0, UI.counter.n - 1); $("tap-n").textContent = UI.counter.n; }
    else if (act === "tap-save") saveCounter();
    else if (act === "to-route") { if (!UI.routeSel) autoPick(); var i = UI.routeSel.indexOf(id); if (i >= 0) UI.routeSel.splice(i, 1); else UI.routeSel.push(id); render(); }
    else if (act === "auto-route") { autoPick(); render(); }
    else if (act === "plan-route" && D.cfg.route) { UI.routeSel = D.cfg.route.sel.filter(function (x) { return D.spots[x]; }); UI.routeDate = D.cfg.route.date; UI.routeStart = D.cfg.route.start || "09:00"; if (el.dataset.go) location.hash = "route"; else render(); }
    else if (act === "clear-route") { UI.routeSel = []; render(); }
    else if (act === "add-sale") { var sp = $("s-spot").value, f = $("s-from").value, to = $("s-to").value, pk = +$("s-packs").value, gr = +$("s-gross").value; if (!sp || !f || !to || f > to || !(pk >= 0) || $("s-packs").value === "") { banner("Pick a spot, both dates, and the number of packs."); return; } banner(""); D.db.collection("sales").add({ spotId: sp, from: f, to: to, packs: pk, gross: gr || 0, by: me || "", src: "manual", added: today() }).catch(writeFailed); }
    else if (act === "del-sale") { D.db.doc("sales/" + id).delete().catch(writeFailed); }
    else if (act === "imp-save" && UI.imp) { var sp2 = $("imp-spot").value, sum = M.summarizeRows(UI.imp.rows, UI.imp.map); if (!sp2 || !sum.used) { banner("Pick the spot this report belongs to."); return; } banner(""); D.db.collection("sales").add({ spotId: sp2, from: sum.from, to: sum.to, packs: Math.round(sum.packs), gross: Math.round(sum.gross * 100) / 100, by: me || "", src: "import", added: today() }).catch(writeFailed); UI.imp = null; render(); }
    else if (act === "find") find();
    else if (act === "find-add") { var fnd = UI.found[+el.dataset.i]; if (!fnd || fnd.added) return; fnd.added = true; addSpot({ name: String(fnd.name).slice(0, 120), address: String(fnd.address || "").slice(0, 200), cat: UI.findCat === "newopen" ? "market" : (UI.findCat || "market"), decision: M.DECISIONS[fnd.decision] ? fnd.decision : "unknown", decisionConfirmed: false, fromSearch: true, sources: httpsOnly(fnd.sourceUrl) ? [{ t: "Web source", u: fnd.sourceUrl }] : [], notes: [{ d: today(), by: "Claude search", t: String(fnd.why || "").slice(0, 400) + " (From a web search. Not verified.)" }] }); render(); }
    else if (act === "draft" && s) draft(s);
    else if (act === "copy-csv") { navigator.clipboard.writeText(csv()).then(function () { $("copy-msg").textContent = "Copied. Paste into a spreadsheet."; }, function () { $("copy-msg").textContent = "Copy was blocked by the browser."; }); }
    else if (act === "backup" && window.LJStore) { D.downloads.save({ filename: "lj-backup-" + today() + ".json", data: window.LJStore.backup() }).then(function () { $("bk-msg").textContent = "Backup saved to your downloads."; }); }
    else if (act === "dl-csv" && D.downloads) { D.downloads.save({ filename: "lj-spots-" + today() + ".csv", data: csv() }).catch(function () {}); }
  }
  function onChange(ev) {
    var el = ev.target, id = UI.open;
    if (el.dataset.f && id) { var v = el.dataset.num ? +el.value : el.value, p = {}; if (el.dataset.f === "name" && !String(v).trim()) { render(); return; } p[el.dataset.f] = v; if (el.dataset.f === "followUp") p.followUpSuggested = false; if (el.dataset.f === "decision") p.decisionConfirmed = true; saveSpot(id, p); if (el.dataset.f === "todo") UI.askNext = null; if (/status|decision|cat|unlocks|hrs|perDay|visitAt|todo|followUp|name|draft/.test(el.dataset.f)) render(); }
    else if (el.dataset.pin && id) { var mm = String(el.value).match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/); if (mm && Math.abs(+mm[1]) <= 90 && Math.abs(+mm[2]) <= 180) { saveSpot(id, { lat: +mm[1], lng: +mm[2] }); render(); } }
    else if (el.dataset.check && id) { var ck = Object.assign({}, D.spots[id].checks || {}); ck[el.dataset.check] = el.value; saveSpot(id, { checks: ck }); render(); }
    else if (el.id === "f-filter") { UI.filter = el.value; render(); } else if (el.id === "f-cat") { UI.cat = el.value; render(); } else if (el.id === "f-sort") { UI.sort = el.value; render(); }
    else if (el.dataset.route) { if (!UI.routeSel) UI.routeSel = []; var i = UI.routeSel.indexOf(el.dataset.route); if (el.checked && i < 0) UI.routeSel.push(el.dataset.route); if (!el.checked && i >= 0) UI.routeSel.splice(i, 1); render(); }
    else if (el.id === "r-date") { UI.routeDate = el.value || nextSaturday(); render(); } else if (el.id === "r-start") { UI.routeStart = el.value || "09:00"; render(); } else if (el.id === "r-hours") { UI.routeHours = Math.max(1, +el.value || 5); render(); }
    else if (el.dataset.goal) { var gg = Object.assign({}, D.cfg.goal || {}); gg[el.dataset.goal] = el.type === "date" ? el.value : +el.value; saveCfg({ goal: gg }); }
    else if (el.dataset.sim) { UI.sim[el.dataset.sim] = +el.value; render(); }
    else if (el.dataset.cfg) { var mdl = Object.assign({}, D.cfg.model || {}), val = +el.value; if (!(val >= 0)) return; mdl[el.dataset.cfg] = el.dataset.cfg === "capture" ? val / 100 : val; saveCfg({ model: mdl }); }
    else if (el.dataset.imp && UI.imp) { UI.imp.map[el.dataset.imp] = +el.value; render(); }
    else if (el.id === "imp-file" && el.files && el.files[0]) readImport(el.files[0]);
    else if (el.id === "restore-file" && el.files && el.files[0] && window.LJStore) { var fr = new FileReader(); fr.onload = function () { try { var n = window.LJStore.restore(String(fr.result)); banner("Restored " + n + " spots from the backup."); setTimeout(function () { if ($("banner").textContent.indexOf("Restored") === 0) banner(""); }, 4000); } catch (x) { banner(x.message || "That file could not be read."); } }; fr.readAsText(el.files[0]); }
    else if (el.id === "home-pin") { var hm = String(el.value).match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/); if (hm && Math.abs(+hm[1]) <= 90 && Math.abs(+hm[2]) <= 180) saveCfg({ model: Object.assign({}, D.cfg.model || {}, { home: { lat: +hm[1], lng: +hm[2], label: "Your start point" } }) }); else banner("Paste two numbers like 33.87, -84.22."); }
    else if (el.id === "merge-file" && el.files && el.files[0] && window.LJStore) { var fm = new FileReader(); fm.onload = function () { try { var res = window.LJStore.merge(String(fm.result)); banner("Update added: " + res.added + " new spots, " + res.filled + " details filled in. Your notes were kept."); setTimeout(function () { if ($("banner").textContent.indexOf("Update added") === 0) banner(""); }, 5000); } catch (x) { banner(x.message || "That file could not be read."); } }; fm.readAsText(el.files[0]); }
    else if (el.id === "me") { me = el.value.trim(); try { localStorage.setItem("lj-name", me); } catch (e) {} }
    else if (el.id === "find-cat") UI.findCat = el.value; else if (el.id === "find-area") UI.findArea = el.value;
  }
  var qT = null;
  function onInput(ev) { if (ev.target.id === "f-q") { UI.q = ev.target.value; clearTimeout(qT); qT = setTimeout(function () { var l = $("list"); if (l) { var rows = filtered(); l.innerHTML = rows.length ? rows.map(function (r) { return spotRow(r); }).join("") : '<div class="card"><span class="muted">No match. Press Add a spot to create "' + esc(UI.q) + '".</span></div>'; } }, 150); } }

  function tick() { var c = UI.counter, el = $("tap-t"); if (!c) return; var left = 300 - (Date.now() - c.t0) / 1000; if (el) el.textContent = left > 0 ? Math.floor(left / 60) + ":" + ("0" + Math.floor(left % 60)).slice(-2) + " left" : "5 minutes done"; if (left <= 0) saveCounter(); }
  function stopCounter() { if (UI.counter) { clearInterval(UI.counter.timer); UI.counter = null; } }
  function saveCounter() {
    var c = UI.counter; if (!c) return; var mins = Math.min(5, Math.max(0.5, (Date.now() - c.t0) / 60000)), s = D.spots[c.id]; stopCounter();
    if (s && c.n > 0) saveSpot(s.id, { counts: (s.counts || []).concat([{ n: c.n, min: Math.round(mins * 10) / 10, cond: "clear", when: new Date().toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }), note: mins < 2 ? "Tap count under 2 minutes: too short to use in the estimate." : "Tap count." }]).slice(-30) });
    render();
  }

  function find() {
    if (!D.sample || UI.finding) return; UI.finding = true; UI.findErr = ""; UI.findCat = $("find-cat").value; UI.findArea = $("find-area").value; render();
    var have = spotsArr().map(function (s) { return s.name; }).join("; ");
    var prompt = "You are scouting locations for a trading card pack vending machine. Search the web for " + FIND[UI.findCat] + " in or near " + UI.findArea + ", Georgia, within about a 30-minute drive of Tucker, GA 30084. Return up to 8 real places that are currently open (or have an announced opening) and that are NOT in this list: " + have + ". Only include places you found in search results. Skip national big-box chains, laundromats and 21+ bars. Reply with ONLY a JSON array. Each item: {\"name\":string,\"address\":string (street address and city, or \"\" if not found),\"why\":string (one plain sentence, from what the source says, on why foot traffic could be good),\"decision\":one of \"owner\",\"local_chain\",\"corporate\",\"leasing\",\"unknown\",\"sourceUrl\":string (https link to the page you found it on)}. Use \"\" for anything you could not find. Do not invent names, addresses or links.";
    D.sample.json(prompt, { webSearch: true }).then(function (val) {
      var arr = Array.isArray(val) ? val : (val && Array.isArray(val.results) ? val.results : []);
      UI.found = arr.filter(function (x) { return x && typeof x.name === "string" && x.name.trim(); }).slice(0, 8); if (!UI.found.length) UI.findErr = "Nothing new found. Try another area or type.";
    }).catch(function (e) { UI.findErr = e && e.code === "rate_limited" ? "Claude is busy. Try again in a few minutes." : e && e.code === "not_granted" ? "Search was not allowed for this page." : "The search did not finish. Try again."; }).then(function () { UI.finding = false; render(); });
  }
  function draft(s) {
    var out = $("draft-out"); out.textContent = "Writing…";
    var notes = (s.notes || []).map(function (n) { return n.d + ": " + n.t; }).join("\n");
    D.sample("Write a short, friendly follow-up message from LJ Card Vending, LLC (a family business in Tucker, Georgia) to " + (s.contact || "the decision maker") + " at " + s.name + ". We want to place a trading card pack vending machine in their store: no cost to them, 10% of net sales paid monthly with a report, we stock and clean it and handle refunds, 3-month trial, removed within 3 days if they need the space. Status: " + M.STATUSES[s.status] + ". Our notes so far:\n" + notes + "\n\nWrite two versions: a text message under 60 words and a 20-second phone script. Plain words, no hype, no sales estimates or dollar promises. Do not invent facts that are not in the notes.").then(function (r) {
      out.innerHTML = '<div class="note" style="white-space:pre-wrap">' + esc(r.text) + '</div><span class="small muted">Draft only. Read it before you send it.</span>';
    }).catch(function () { out.textContent = "The draft could not be written. Try again."; });
  }
  addEventListener("claude:export", function (e) { try { e.detail.setRows("#list", R.rows.map(function (r) { return { Rank: r.rank || "", Name: r.spot.name, Address: r.spot.address || "", Status: M.STATUSES[r.spot.status], "Follow up": r.spot.followUp || "", Contact: r.spot.contact || "", "Likely profit": r.est.likely ? money(r.est.likely.profit) : "", "Chance of yes": r.open ? pct(r.pYes) : "" }; })); } catch (x) {} });

  var hot = window.claude && window.claude.hot;
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
})();
