/* LJ Card Vending location model. Pure functions, no DOM. Loaded by index.html and testable in Node. */
(function (root) {
  "use strict";

  var DEFAULTS = {
    home: { lat: 33.8545, lng: -84.2171, label: "Tucker, GA 30084" },
    prices: { jp: 8, en: 16, p151: 40 },
    costs: { jp: 1.45, en: 4.64, p151: 16.25 },
    mix: { jp: 0.8, en: 0.15, p151: 0.05 },
    feePct: 0.03, feeFixed: 0.2, packsPerTxn: 1,
    locShare: 0.1, nayaxMonthly: 9.99, otherMonthly: 0,
    capture: 0.004, rangeFactor: 2, priorDays: 30, peakToAvg: 0.35,
    cat: {
      market: { label: "Market", fit: 1, week: 0.8 },
      mall: { label: "Mall / food court", fit: 0.8, week: 0.7 },
      entertainment: { label: "Entertainment", fit: 4, week: 0.5 },
      restaurant: { label: "Restaurant", fit: 1.5, week: 0.7 },
      cafe: { label: "Cafe", fit: 1.5, week: 0.7 },
      spa: { label: "Spa", fit: 1.5, week: 0.7 },
      theater: { label: "Theater", fit: 1.5, week: 0.6 },
      gas: { label: "Gas station", fit: 0.5, week: 0.9 },
      other: { label: "Other", fit: 1, week: 0.7 }
    },
    yesPrior: { owner: [2, 6], local_chain: [1.2, 6.8], corporate: [0.4, 7.6], leasing: [0.8, 7.2], unknown: [1.2, 6.8] },
    stageOdds: { "new": 1, contacted: 1, interested: 2.5, deciding: 3, not_now: 0.3 },
    machineCost: 2181.6, mph: 28, roadFactor: 1.3, stopMin: 20, nearMin: 12, maxDrive: 20
  };

  var DECISIONS = { owner: "Owner decides on site", local_chain: "Local chain office", corporate: "Corporate / HQ", leasing: "Mall leasing office", unknown: "Not known yet" };
  var STATUSES = { "new": "Not contacted", contacted: "Contacted", interested: "Interested", deciding: "Deciding", yes: "Yes, install pending", placed: "Machine placed", not_now: "Not now", no: "Said no", ruled_out: "Ruled out" };
  var OPEN = { "new": 1, contacted: 1, interested: 1, deciding: 1, not_now: 1 };

  function merge(base, over) {
    var out = {}, k;
    for (k in base) out[k] = base[k];
    if (over) for (k in over) {
      if (over[k] && typeof over[k] === "object" && !Array.isArray(over[k]) && base[k] && typeof base[k] === "object" && !Array.isArray(base[k])) out[k] = merge(base[k], over[k]);
      else if (over[k] !== undefined && over[k] !== null && over[k] !== "") out[k] = over[k];
    }
    return out;
  }
  function settings(over) { return merge(DEFAULTS, over || {}); }

  function hav(a, b) {
    var R = 3958.8, r = Math.PI / 180;
    var dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r;
    var h = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function hasGeo(s) { return s && typeof s.lat === "number" && typeof s.lng === "number"; }
  function driveMin(a, b, S) { return hav(a, b) * S.roadFactor / S.mph * 60; }

  /* Money per pack for each price tier and the blended average. Location share follows the
     placement agreement: 10% of (price minus card fee). */
  function perPack(S) {
    var out = {}, avg = { price: 0, cost: 0, fee: 0, share: 0, profit: 0 };
    ["jp", "en", "p151"].forEach(function (k) {
      var price = S.prices[k], fee = price * S.feePct + S.feeFixed / (S.packsPerTxn || 1);
      var share = (price - fee) * S.locShare, profit = price - S.costs[k] - fee - share;
      out[k] = { price: price, cost: S.costs[k], fee: fee, share: share, profit: profit };
      for (var f in avg) avg[f] += out[k][f] * S.mix[k];
    });
    out.avg = avg;
    return out;
  }

  /* Rough peak traffic guess (people entering per 5 minutes) from Google review count.
     Weak signal: used only when there is no door count. */
  function reviewPrior(cat, reviews) {
    var r = reviews || 0, t;
    if (cat === "market") t = [[7000, 45], [3000, 35], [1500, 28], [500, 18], [0, 8]];
    else if (cat === "mall") t = [[7000, 40], [3000, 30], [1000, 20], [0, 10]];
    else if (cat === "entertainment") t = [[4000, 15], [1500, 10], [500, 6], [0, 3]];
    else if (cat === "restaurant") t = [[4000, 12], [1500, 8], [0, 5]];
    else if (cat === "cafe") t = [[3000, 10], [500, 6], [0, 3]];
    else if (cat === "spa") t = [[4000, 8], [0, 5]];
    else if (cat === "theater") t = [[0, 12]];
    else if (cat === "gas") t = [[0, 10]];
    else t = [[3000, 15], [500, 8], [0, 4]];
    for (var i = 0; i < t.length; i++) if (r >= t[i][0]) return t[i][1];
    return 4;
  }

  /* Best available traffic number for a spot. Your own counts win. A count taken in rain or a
     storm is not scaled up; the review guess is used instead only if it is higher. */
  function traffic(spot) {
    if (spot.perDay > 0) return { per5: spot.perDay / 12 / (spot.hrs || 12), basis: "day", perDay: +spot.perDay };
    var counts = (spot.counts || []).filter(function (c) { return c && c.n > 0 && c.min >= 2; });
    var prior = spot.reviews != null ? reviewPrior(spot.cat, spot.reviews) : null;
    if (counts.length) {
      var clear = counts.filter(function (c) { return !c.cond || c.cond === "clear"; });
      var pool = clear.length ? clear : counts;
      var best = Math.max.apply(null, pool.map(function (c) { return c.n * 5 / c.min; }));
      if (!clear.length && prior != null && prior > best) return { per5: prior, basis: "weather", count: best };
      return { per5: best, basis: "count", weather: !clear.length };
    }
    if (prior != null) return { per5: prior, basis: "reviews" };
    return { per5: null, basis: "none" };
  }

  function dailyEntries(spot, S) {
    if (spot.perDay > 0) return +spot.perDay;
    var t = traffic(spot); if (t.per5 == null) return null;
    var c = S.cat[spot.cat] || S.cat.other;
    return t.per5 * 12 * (spot.hrs || 12) * S.peakToAvg * c.week;
  }

  /* Actual packs per day for a spot from logged sales, or null. */
  function actual(spotId, sales) {
    var packs = 0, gross = 0, days = 0;
    (sales || []).forEach(function (e) {
      if (e.spotId !== spotId) return;
      var d = Math.round((Date.parse(e.to) - Date.parse(e.from)) / 864e5) + 1;
      if (!(d > 0) || !(e.packs >= 0)) return;
      packs += e.packs; gross += e.gross || 0; days += d;
    });
    return days ? { packs: packs, gross: gross, days: days, perDay: packs / days } : null;
  }

  /* Learn from real sales: the share of people who buy (capture rate), and real price per pack. */
  function calibrate(spots, sales, S) {
    var wSum = 0, days = 0, n = 0, packs = 0, gross = 0;
    (spots || []).forEach(function (s) {
      var a = actual(s.id, sales), e = dailyEntries(s, S);
      if (!a) return;
      packs += a.packs; gross += a.gross;
      if (!e) return;
      var c = S.cat[s.cat] || S.cat.other;
      wSum += (a.perDay / (e * c.fit)) * a.days; days += a.days; n++;
    });
    var cap = (S.capture * S.priorDays + wSum) / (S.priorDays + days);
    var f = S.rangeFactor - Math.min(1, days / 120) * (S.rangeFactor - 1.25);
    return { capture: cap, factor: f, days: days, machines: n, avgPrice: packs > 0 && gross > 0 ? gross / packs : null, packs: packs, gross: gross };
  }

  function estimate(spot, S, cal, sales) {
    var pp = perPack(S).avg, price = (cal && cal.avgPrice) || pp.price;
    var profitPack = pp.profit * (price / pp.price);
    var a = actual(spot.id, sales), t = traffic(spot), low, likely, high, basis, conf;
    if (a && a.days >= 14) { likely = a.perDay; low = likely * 0.75; high = likely * 1.25; basis = "sales"; conf = "high"; }
    else {
      var e = dailyEntries(spot, S); if (e == null) return { basis: "none", conf: "none", traffic: t };
      var c = S.cat[spot.cat] || S.cat.other, f = cal ? cal.factor : S.rangeFactor, cap = cal ? cal.capture : S.capture;
      likely = e * cap * c.fit;
      var wide = t.basis === "count" && !t.weather ? 1 : t.basis === "day" ? 2 : 1.4;
      low = likely / (f * wide); high = likely * f * (t.basis === "count" ? 1 : 1.15);
      basis = t.basis; conf = t.basis === "count" ? (t.weather ? "low" : "medium") : "low";
    }
    function money(p) {
      var sales = p * 30.4 * price;
      return { packs: p, sales: sales, profit: p * 30.4 * profitPack - S.nayaxMonthly - S.otherMonthly, share: p * 30.4 * pp.share * (price / pp.price) };
    }
    return { low: money(low), likely: money(likely), high: money(high), basis: basis, conf: conf, traffic: t, entries: dailyEntries(spot, S), actual: a };
  }

  /* Chance of a yes: your own history by who decides (starting from cautious priors), then
     adjusted for how far the conversation has gone. */
  function pYes(spot, spots, S) {
    if (spot.status === "placed" || spot.status === "yes") return 1;
    if (spot.status === "no" || spot.status === "ruled_out") return 0;
    var d = S.yesPrior[spot.decision] ? spot.decision : "unknown", ab = S.yesPrior[d], a = ab[0], b = ab[1];
    (spots || []).forEach(function (s) {
      if ((S.yesPrior[s.decision] ? s.decision : "unknown") !== d) return;
      if (s.status === "placed" || s.status === "yes") a += 1; else if (s.status === "no") b += 1;
    });
    var base = a / (a + b), odds = base / (1 - base) * (S.stageOdds[spot.status] || 1);
    return Math.min(0.9, odds / (1 + odds));
  }

  /* How a spot moves forward. "walk": someone on site can say yes. "office": a mall management
     or leasing desk. "call": a head office decides, so a store visit cannot get a yes. */
  function reach(spot) {
    if (spot.reach === "walk" || spot.reach === "office" || spot.reach === "call") return spot.reach;
    return spot.decision === "corporate" || spot.decision === "local_chain" ? "call" : spot.decision === "leasing" ? "office" : "walk";
  }
  /* Far drives cost time on every pitch visit and every restock, so they are marked down. */
  function distFactor(drive, S) {
    if (drive == null || drive <= S.nearMin) return 1;
    if (drive <= S.maxDrive) return 1 - 0.4 * (drive - S.nearMin) / Math.max(1, S.maxDrive - S.nearMin);
    return Math.max(0.2, 0.45 - 0.25 * (drive - S.maxDrive) / 10);
  }

  function rank(spots, sales, over) {
    var S = settings(over), cal = calibrate(spots, sales, S), idx = {};
    (spots || []).forEach(function (s) { idx[s.id] = s; });
    var rows = (spots || []).map(function (s) {
      /* A head office has no shoppers of its own. It is valued by the store it decides for. */
      var src = s.standsFor && idx[s.standsFor] && idx[s.standsFor] !== s ? idx[s.standsFor] : s;
      var est = estimate(src, S, cal, sales), p = pYes(s, spots, S);
      var profit = est.likely ? Math.max(0, est.likely.profit) : 0;
      var ev = p * profit * (1 + 0.25 * Math.min(s.unlocks || 0, 4));
      var drive = hasGeo(s) ? driveMin(S.home, s, S) : null;
      return { spot: s, est: est, pYes: p, ev: ev, go: ev * distFactor(drive, S), far: drive != null && drive > S.maxDrive, how: reach(s), open: !!OPEN[s.status], drive: drive };
    });
    rows.sort(function (x, y) { return (y.open - x.open) || (y.go - x.go) || (y.ev - x.ev); });
    var r = 0; rows.forEach(function (x) { x.rank = x.open ? ++r : null; });
    return { rows: rows, cal: cal, S: S, perPack: perPack(S) };
  }

  /* Visit order: nearest neighbour then 2-opt, starting and ending at home. Straight-line
     distance with a road factor, not live traffic. */
  function visitMin(p) { var x = /^(\d{1,2}):(\d{2})$/.exec((p && p.visitAt) || ""); return x ? (+x[1]) * 60 + (+x[2]) : null; }
  function route(stops, S, startMin) {
    var pts = stops.filter(hasGeo), home = S.home;
    var fixed = pts.filter(function (p) { return visitMin(p) != null; }).sort(function (a, b) { return visitMin(a) - visitMin(b); });
    var left = pts.filter(function (p) { return visitMin(p) == null; }), order = fixed.slice(), k = fixed.length, cur = k ? fixed[k - 1] : home;
    while (left.length) {
      var bi = 0, bd = Infinity;
      left.forEach(function (p, i) { var d = hav(cur, p); if (d < bd) { bd = d; bi = i; } });
      cur = left.splice(bi, 1)[0]; order.push(cur);
    }
    function len(o) { var t = 0, c = home; o.forEach(function (p) { t += hav(c, p); c = p; }); return t + hav(c, home); }
    var improved = true, guard = 0;
    while (improved && guard++ < 50) {
      improved = false;
      for (var i = k; i < order.length - 1; i++) for (var j = i + 1; j < order.length; j++) {
        var cand = order.slice(0, i).concat(order.slice(i, j + 1).reverse(), order.slice(j + 1));
        if (len(cand) + 1e-9 < len(order)) { order = cand; improved = true; }
      }
    }
    var t = startMin || 0, c = home, legs = [], drive = 0;
    order.forEach(function (p) {
      var mn = driveMin(c, p, S), v = visitMin(p), wait = 0; t += mn; drive += mn;
      if (startMin && v != null && t < v) { wait = v - t; t = v; }
      legs.push({ spot: p, driveMin: mn, arrive: t, wait: wait, fixed: v != null, late: !!(startMin && v != null && t > v + 5) }); t += S.stopMin; c = p;
    });
    var back = order.length ? driveMin(c, home, S) : 0;
    return { legs: legs, backMin: back, driveMin: drive + back, totalMin: (t - (startMin || 0)) + back, miles: len(order) * S.roadFactor, leaveBy: k ? visitMin(fixed[0]) - driveMin(home, fixed[0], S) : null };
  }
  function mapsLinks(legs, S) {
    var out = [], chunk = 9;
    function pt(p) { return p.lat.toFixed(6) + "," + p.lng.toFixed(6); }
    for (var i = 0; i < legs.length; i += chunk) {
      var part = legs.slice(i, i + chunk).map(function (l) { return l.spot; });
      var origin = i === 0 ? pt(S.home) : pt(legs[i - 1].spot), last = i + chunk >= legs.length;
      var dest = last ? pt(S.home) : pt(part[part.length - 1]);
      var way = (last ? part : part.slice(0, -1)).map(pt).join("%7C");
      out.push("https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=" + origin + "&destination=" + dest + (way ? "&waypoints=" + way : ""));
    }
    return out;
  }

  /* Month-by-month growth when every machine is paid for out of profit. Conservative: a machine
     is ordered only when its full price plus a first fill of stock is in hand. */
  function simulate(p) {
    var cash = p.startCash || 0, active = p.startMachines || 0, waiting = 0, inbound = [], rows = [], hit = null;
    for (var m = 1; m <= (p.months || 60); m++) {
      var arrive = inbound.filter(function (x) { return x <= m; }).length;
      inbound = inbound.filter(function (x) { return x > m; });
      waiting += arrive;
      var place = Math.min(waiting, p.maxPlace || 2); waiting -= place; active += place;
      var sales = active * p.ppd * 30.4 * p.price;
      var profit = active * (p.ppd * 30.4 * p.profitPack - (p.fixed || 0));
      cash += profit * (p.reinvest == null ? 1 : p.reinvest);
      var need = p.machineCost + (p.stock || 0), ordered = 0;
      while (cash >= need && ordered < (p.maxOrder || 10) && active + waiting + inbound.length < (p.cap || 200)) {
        cash -= need; ordered++;
        inbound.push(m + (p.lead || 2) + (p.pauseMonths && p.pauseMonths.indexOf(m) >= 0 ? 1 : 0));
      }
      rows.push({ m: m, active: active, sales: sales, profit: profit, cash: cash, ordered: ordered, inbound: inbound.length + waiting });
      if (hit == null && sales >= (p.target || 100000)) hit = m;
    }
    return { rows: rows, hit: hit, need: Math.ceil((p.target || 100000) / (p.ppd * 30.4 * p.price)) };
  }

  /* Guess which columns of a sales export hold the date, amount, quantity and machine. */
  function guessColumns(header) {
    function find(re) { for (var i = 0; i < header.length; i++) if (re.test(String(header[i] || ""))) return i; return -1; }
    return {
      date: find(/date|time|settle/i), amount: find(/amount|total|price|value|sum|sale/i),
      qty: find(/qty|quantity|units|count/i), machine: find(/machine|device|terminal|unit name|operator/i), product: find(/product|item|selection/i)
    };
  }
  function parseCSV(text) {
    var first = String(text).split(/\r?\n/)[0] || "", delim = [",", ";", "\t"].sort(function (a, b) { return first.split(b).length - first.split(a).length; })[0];
    var rows = [], row = [], cur = "", q = false, t = String(text).replace(/^\uFEFF/, "");
    for (var i = 0; i < t.length; i++) {
      var ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cur); cur = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; row.push(cur); cur = ""; if (row.length > 1 || row[0] !== "") rows.push(row); row = []; }
      else cur += ch;
    }
    row.push(cur); if (row.length > 1 || row[0] !== "") rows.push(row);
    return rows;
  }
  function parseDate(v) {
    if (v instanceof Date) return isNaN(v) ? null : v;
    if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5));
    var t = Date.parse(String(v || "")); return isNaN(t) ? null : new Date(t);
  }
  function parseMoney(v) {
    if (typeof v === "number") return v;
    var n = parseFloat(String(v || "").replace(/[^0-9.\-]/g, "")); return isNaN(n) ? null : n;
  }
  function summarizeRows(rows, map) {
    var out = { packs: 0, gross: 0, from: null, to: null, used: 0, skipped: 0, machines: {} };
    rows.forEach(function (r) {
      var d = map.date >= 0 ? parseDate(r[map.date]) : null, amt = map.amount >= 0 ? parseMoney(r[map.amount]) : null;
      if (!d || amt == null) { out.skipped++; return; }
      var q = map.qty >= 0 ? parseMoney(r[map.qty]) : 1; if (!(q > 0)) q = 1;
      out.used++; out.packs += q; out.gross += amt;
      var iso = d.toISOString().slice(0, 10);
      if (!out.from || iso < out.from) out.from = iso; if (!out.to || iso > out.to) out.to = iso;
      if (map.machine >= 0) { var k = String(r[map.machine] || ""); out.machines[k] = (out.machines[k] || 0) + 1; }
    });
    return out;
  }

  var api = { DEFAULTS: DEFAULTS, DECISIONS: DECISIONS, STATUSES: STATUSES, OPEN: OPEN, settings: settings, hav: hav, hasGeo: hasGeo, driveMin: driveMin, perPack: perPack, reviewPrior: reviewPrior, traffic: traffic, dailyEntries: dailyEntries, actual: actual, calibrate: calibrate, estimate: estimate, pYes: pYes, reach: reach, distFactor: distFactor, rank: rank, route: route, mapsLinks: mapsLinks, simulate: simulate, guessColumns: guessColumns, parseCSV: parseCSV, summarizeRows: summarizeRows, parseDate: parseDate, parseMoney: parseMoney };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.LJModel = api;
})(typeof self !== "undefined" ? self : this);
