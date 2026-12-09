// Runs INSIDE the Nuvio TV app (via the TV web inspector). Applies addons and TMDB language.
// Plain ES2017 on purpose: Tizen 4 TVs run Chromium 56 (no ?., ??, object spread, Object.fromEntries).
// Signed in to a Nuvio account: changes are pushed to the account (same RPCs the app uses) and mirrored locally.
// Signed out: changes are stored only on this TV.
async function nuvioApplyConfig(cfg) {
  var out = { signedIn: false, addons: [], warnings: [] };
  var g = typeof globalThis !== "undefined" ? globalThis : window;
  var env = g.__NUVIO_ENV__ || {};
  var base = String(env.NUVIO_SUPABASE_URL || "").trim();
  var key = String(env.NUVIO_SUPABASE_ANON_KEY || "").trim();
  var token = localStorage.getItem("access_token") || "";
  function tokenExp(tk) {
    try { return JSON.parse(atob(tk.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp * 1000; } catch (e) { return 0; }
  }
  // Logo depois de abrir, o app renova a sessão se ela venceu; espera até 30 s por um token novo.
  if (token && tokenExp(token) <= Date.now() + 60000) {
    for (var w = 0; w < 30; w++) {
      await new Promise(function (r) { setTimeout(r, 1000); });
      token = localStorage.getItem("access_token") || "";
      if (tokenExp(token) > Date.now() + 60000) break;
    }
  }
  var sub = null;
  if (token && base && key) {
    try {
      var payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (payload.exp * 1000 > Date.now() + 60000) sub = payload.sub;
      else out.warnings.push("Sessão da conta expirada: aplicado só nesta TV.");
    } catch (e) {}
  }
  out.signedIn = !!sub;
  var headers = { apikey: key, Authorization: "Bearer " + token, "Content-Type": "application/json" };
  function rpc(name, body) {
    return fetch(base + "/rest/v1/rpc/" + name, { method: "POST", headers: headers, body: JSON.stringify(body) });
  }

  var profileId = "1";
  try { profileId = String(JSON.parse(localStorage.getItem("activeProfileId") || '"1"') || "1"); } catch (e) {}
  var profileNum = Number(profileId) > 0 ? Math.trunc(Number(profileId)) : 1;

  function toBase(u) { return String(u || "").trim().replace(/\/manifest\.json$/, "").replace(/\/+$/, ""); }
  function host(u) { try { return new URL(toBase(u)).host; } catch (e) { return ""; } }
  function readScoped(k) {
    try {
      var v = JSON.parse(localStorage.getItem(k) || "null");
      if (v && v.__profileScoped && v.profiles) return v;
    } catch (e) {}
    return { __profileScoped: true, version: 1, profiles: {} };
  }
  function writeScoped(k, value) {
    var cur = readScoped(k);
    cur.profiles[profileId] = value;
    localStorage.setItem(k, JSON.stringify(cur));
  }
  async function manifestId(u) {
    try {
      var r = await fetch(toBase(u) + "/manifest.json");
      var j = await r.json();
      return r.ok && j && j.id ? String(j.id) : null;
    } catch (e) { return null; }
  }

  // 1) Desired addons. An addon that is down right now is still installed (with a warning);
  //    abort only when none respond, which means the TV has no internet.
  var desired = [];
  for (var i = 0; i < cfg.addons.length; i++) {
    var a = cfg.addons[i];
    if (a.optional && !cfg.includeOptional) continue;
    var id = await manifestId(a.url);
    if (!id) out.warnings.push(a.name + " não respondeu agora nesta TV (fora do ar ou bloqueio de DNS). Instalado mesmo assim.");
    desired.push({ url: a.url, name: a.name, enabled: true, id: id, host: host(a.url) });
  }
  if (!desired.some(function (d) { return !!d.id; })) return JSON.stringify({ aborted: "Nenhum addon respondeu. A TV está sem internet?" });

  // 2) Current addons (account first, local as fallback).
  var current = [];
  if (sub) {
    try {
      var q = "user_id=eq." + encodeURIComponent(sub) + "&profile_id=eq." + profileNum + "&select=url,sort_order,enabled,name&order=sort_order.asc";
      var rr = await fetch(base + "/rest/v1/addons?" + q, { headers: headers });
      if (rr.ok) current = (await rr.json()).map(function (x) { return { url: x.url, name: x.name, enabled: x.enabled !== false }; });
    } catch (e) {}
  }
  if (!current.length) {
    var localUrls = readScoped("installedAddonUrls").profiles[profileId] || ["https://v3-cinemeta.strem.io", "https://opensubtitles-v3.strem.io"];
    current = localUrls.map(function (u) { return { url: u, name: "", enabled: true }; });
  }
  out.before = current.map(function (x) { return x.url; });

  // 3) Merge: desired first, then extras the TV already had (unless --replace), minus the "remove" list and duplicates.
  var removeBases = (cfg.remove || []).map(function (r) { return toBase(r.url); });
  var final = desired.slice();
  if (!cfg.replace) {
    for (var c = 0; c < current.length; c++) {
      var cur = current[c];
      var cb = toBase(cur.url);
      if (removeBases.indexOf(cb) >= 0) continue;
      var cid = await manifestId(cur.url);
      var dup = desired.some(function (d) { return toBase(d.url) === cb || (cid && d.id === cid) || (!d.id && d.host === host(cur.url)); });
      if (!dup) final.push({ url: cur.url, name: cur.name, enabled: cur.enabled });
    }
  }
  out.addons = final.map(function (x) { return x.url; });

  // 4) Save addons.
  if (sub) {
    var pushA = await rpc("sync_push_addons", {
      p_profile_id: profileNum,
      p_addons: final.map(function (x, idx) { var row = { url: x.url, sort_order: idx, enabled: x.enabled !== false }; if (x.name) row.name = x.name; return row; }),
      p_origin_client_id: localStorage.getItem("nuvio_web_installation_id") || ""
    });
    out.accountAddons = pushA.status;
    if (!pushA.ok) return JSON.stringify({ aborted: "A conta recusou a lista de addons: " + (await pushA.text()).slice(0, 300) });
  }
  var enabledMap = {}, namesMap = {};
  final.forEach(function (x) { enabledMap[toBase(x.url)] = x.enabled !== false; if (x.name) namesMap[toBase(x.url)] = x.name; });
  writeScoped("installedAddonUrls", final.map(function (x) { return toBase(x.url); }));
  writeScoped("installedAddonEnabledStates", enabledMap);
  writeScoped("installedAddonDisplayNames", namesMap);

  // 5) TMDB metadata language (descriptions in PT-BR).
  var tmdbLocal = readScoped("tmdbSettings");
  var t = tmdbLocal.profiles[profileId] || {};
  t.enabled = !!cfg.tmdb.enabled;
  t.language = cfg.tmdb.language;
  writeScoped("tmdbSettings", t);
  if (sub) {
    var blob = null;
    try {
      var pulled = await (await rpc("sync_pull_profile_settings_blob", { p_profile_id: profileNum, p_platform: "tv" })).json();
      var row = Array.isArray(pulled) ? pulled[0] : pulled;
      blob = row ? (row.settings_json || row.settingsJson || null) : null;
    } catch (e) {}
    if (blob && blob.features) {
      blob.features.tmdb_settings = blob.features.tmdb_settings || {};
      blob.features.tmdb_settings.tmdb_enabled = { type: "boolean", value: !!cfg.tmdb.enabled };
      blob.features.tmdb_settings.tmdb_language = { type: "string", value: cfg.tmdb.language };
      var pushS = await rpc("sync_push_profile_settings_blob", { p_profile_id: profileNum, p_settings_json: blob, p_platform: "tv" });
      out.accountSettings = pushS.status;
      if (pushS.ok) {
        var cache = {};
        try { cache = JSON.parse(localStorage.getItem("profileSettingsSyncCache") || "{}") || {}; } catch (e) {}
        cache[profileId] = blob;
        localStorage.setItem("profileSettingsSyncCache", JSON.stringify(cache));
      }
    }
    if (!blob || out.accountSettings !== 204) {
      // Keep the local TMDB change from being overwritten by the next pull; the app pushes it on its next settings sync.
      var pending = {};
      try { pending = JSON.parse(localStorage.getItem("profileSettingsSyncPendingProfiles") || "{}") || {}; } catch (e) {}
      pending[profileId] = Date.now();
      localStorage.setItem("profileSettingsSyncPendingProfiles", JSON.stringify(pending));
      out.warnings.push("Idioma salvo nesta TV; a conta recebe na próxima sincronização do app.");
    }
  }
  out.tmdb = { enabled: t.enabled, language: t.language };

  setTimeout(function () { location.reload(); }, 800);
  return JSON.stringify(out, null, 2);
}
