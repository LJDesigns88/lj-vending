/* Local storage for the GitHub Pages version.
   Gives app.js the same small database interface it used inside Claude,
   but keeps everything in this browser's localStorage. The site itself holds no spots,
   contacts or notes: those come from your data file. Data stays on this device;
   use Backup and Restore in Tools to move it to another phone. */
(function () {
  "use strict";
  var KEY = "lj-data-v1", listeners = [];
  function load() {
    try { var raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch (e) {}
    return { spots: {}, sales: {}, config: {}, pages: {} };
  }
  var data = load();
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); }
    catch (e) { var err = new Error("Storage full"); err.code = "quota_exceeded"; throw err; }
    listeners.forEach(function (l) { try { l(); } catch (e) {} });
  }
  persist();
  function bucket(name) { if (!data[name]) data[name] = {}; return data[name]; }
  function snapOf(name) {
    var b = bucket(name);
    return { metadata: { fromCache: false }, docs: Object.keys(b).map(function (id) { return { id: id, data: function () { return JSON.parse(JSON.stringify(b[id])); } }; }) };
  }
  function split(path) { var p = path.split("/"); return { col: p[0], id: p.slice(1).join("/") }; }
  function later(fn) { return new Promise(function (res, rej) { setTimeout(function () { try { res(fn()); } catch (e) { rej(e); } }, 0); }); }
  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  var db = {
    collection: function (name) {
      var api = {
        limit: function () { return api; },
        onSnapshot: function (cb) { function fire() { cb(snapOf(name)); } listeners.push(fire); setTimeout(fire, 0); return function () {}; },
        add: function (doc) { return later(function () { var id = newId(); bucket(name)[id] = doc; persist(); return { id: id }; }); }
      };
      return api;
    },
    doc: function (path) {
      var p = split(path);
      return {
        set: function (doc) { return later(function () { if (p.col === "config") data.config[p.id] = doc; else bucket(p.col)[p.id] = doc; persist(); }); },
        update: function (patch) { return later(function () { var b = bucket(p.col); b[p.id] = Object.assign({}, b[p.id] || {}, patch); persist(); }); },
        "delete": function () { return later(function () { delete bucket(p.col)[p.id]; persist(); }); },
        onSnapshot: function (cb) {
          function fire() { var v = bucket(p.col)[p.id]; cb({ exists: !!v, data: function () { return v ? JSON.parse(JSON.stringify(v)) : undefined; } }); }
          listeners.push(fire); setTimeout(fire, 0); return function () {};
        }
      };
    }
  };

  var downloads = {
    save: function (o) {
      return later(function () {
        var type = /\.json$/.test(o.filename) ? "application/json" : "text/csv";
        var url = URL.createObjectURL(new Blob([o.data], { type: type }));
        var a = document.createElement("a"); a.href = url; a.download = o.filename; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
      });
    }
  };

  window.LJStore = {
    backup: function () { return JSON.stringify({ app: "lj-card-vending", saved: new Date().toISOString(), data: data }, null, 1); },
    restore: function (text) {
      var o = JSON.parse(text), d = o && o.data;
      if (!d || typeof d.spots !== "object") throw new Error("That file is not an LJ Card Vending backup.");
      data = { spots: d.spots || {}, sales: d.sales || {}, config: d.config || {}, pages: d.pages || {}, applied: (d.applied || []).concat(o.saved && !d.applied ? [o.saved] : []) }; persist();
      return Object.keys(data.spots).length;
    },
    /* Add a newer data file without losing what is on this phone: new spots are added,
       empty fields are filled in, new notes are appended, text pages are replaced, and nothing
       already written is overwritten except the listed corrections, which apply only to untouched values. */
    merge: function (text) {
      var o = JSON.parse(text), d = o && o.data, added = 0, filled = 0;
      if (!d || typeof d.spots !== "object") throw new Error("That file is not an LJ Card Vending data file.");
      if (o.saved && (data.applied || []).indexOf(o.saved) >= 0) throw new Error("This update is already on this phone.");
      function empty(v) { return v === undefined || v === null || v === ""; }
      /* Next steps and dates belong to the phone. An update never puts back one you finished. */
      var KEEP = { todo: 1, followUp: 1, followUpSuggested: 1, draft: 1, draftSubj: 1, visitAt: 1, visitWhy: 1 };
      function fill(cur, inc, skip) { Object.keys(inc).forEach(function (k) { if (skip && skip[k]) return; if (empty(cur[k])) { if (!empty(inc[k])) { cur[k] = inc[k]; filled++; } } else if (cur[k] && inc[k] && typeof cur[k] === "object" && typeof inc[k] === "object" && !Array.isArray(cur[k]) && !Array.isArray(inc[k])) fill(cur[k], inc[k]); }); }
      function addNew(cur, inc, key) { if (!Array.isArray(inc)) return cur; cur = Array.isArray(cur) ? cur : []; inc.forEach(function (n) { var k = key(n); if (!cur.some(function (c) { return key(c) === k; })) { cur.push(n); filled++; } }); return cur; }
      Object.keys(d.spots).forEach(function (id) {
        var cur = data.spots[id], inc = d.spots[id];
        if (!cur) { data.spots[id] = inc; added++; return; }
        fill(cur, inc, KEEP);
        cur.notes = addNew(cur.notes, inc.notes, function (n) { return (n.d || "") + "|" + (n.t || ""); });
        cur.sources = addNew(cur.sources, inc.sources, function (n) { return n.u || ""; });
      });
      /* Corrections: applied only where this phone still holds the old value. */
      if (d.changes) Object.keys(d.changes).forEach(function (id) { var cur = data.spots[id]; if (!cur) return; Object.keys(d.changes[id]).forEach(function (k) { var c = d.changes[id][k]; if (c && cur[k] === c.from) { cur[k] = c.to; filled++; } }); });
      if (!data.config) data.config = {};
      if (d.config) fill(data.config, d.config);
      /* Settings an update is meant to replace, such as the next planned route. */
      if (d.configSet && typeof d.configSet === "object") { if (!data.config.main) data.config.main = {}; Object.keys(d.configSet).forEach(function (k) { data.config.main[k] = d.configSet[k]; filled++; }); }
      if (d.pages) { if (!data.pages) data.pages = {}; Object.keys(d.pages).forEach(function (k) { data.pages[k] = d.pages[k]; }); }
      if (o.saved) data.applied = (data.applied || []).concat([o.saved]).slice(-20);
      persist();
      return { added: added, filled: filled };
    },
    page: function (name) { return (data.pages && data.pages[name]) || ""; },
    reset: function () { localStorage.removeItem(KEY); location.reload(); }
  };
  window.claude = {
    use: function (what) {
      if (what === "db") return Promise.resolve(db);
      if (what === "downloads") return Promise.resolve(downloads);
      return Promise.resolve(null);
    }
  };
})();
