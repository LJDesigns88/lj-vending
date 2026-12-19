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
      data = { spots: d.spots || {}, sales: d.sales || {}, config: d.config || {}, pages: d.pages || {} }; persist();
      return Object.keys(data.spots).length;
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
