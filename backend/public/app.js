"use strict";
/* TrustFix public SPA. Real API data only — no simulated payments. */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var LAUNCH_TRADES = ["air-conditioning-technician", "plumber", "residential-electrician", "furniture-carpenter"];
  var state = {
    lang: localStorage.getItem("tf_lang") || ((navigator.language || "").toLowerCase().indexOf("ar") === 0 ? "ar" : "en"),
    view: "home",
    settings: { commission: 10, guaranteeDays: 14, acceptHours: 24, autoReleaseHours: 72 },
    payments: { configured: false, appNetwork: null },
    trades: LAUNCH_TRADES.slice(),
    countries: [], cities: [],
    me: null, myTech: null, permissions: [],
    filters: { country: "", city: "", trade: "", q: "", area: "", sort: "earliest", minRate: "", maxRate: "", minRating: "", minYears: "", availWithin: "" },
    compare: [], compareData: {},
    techs: [], techsLoading: false, techsError: "",
    bookings: [], bookingsLoading: false, bookingsError: "", disputes: [],
    notifications: [], notifLoaded: false,
    adminTab: "dashboard", adminCache: {}, pendingBookTech: null, pendingBookPrefill: null,
    adminDenied: false, locate: { status: "", lat: null, lon: null, country: "", city: "", district: "", msg: "" },
    piReady: false, bootstrapDone: false, walletReauthTried: false, formDirty: false, techMode: null, calDraft: {}, calBooked: {}
  };
  try {
    var savedFilters = JSON.parse(localStorage.getItem("tf_filters") || "null");
    if (savedFilters && typeof savedFilters === "object")
      ["country","city","trade","q","area","sort","minRate","maxRate","minRating","minYears","availWithin"].forEach(function (k) {
        if (typeof savedFilters[k] === "string") state.filters[k] = savedFilters[k];
      });
  } catch (e) {}
  function saveFilters() { try { localStorage.setItem("tf_filters", JSON.stringify(state.filters)); } catch (e) {} }
  if (!window.TF_I18N[state.lang]) state.lang = "en";

  function t(k) {
    var d = window.TF_I18N[state.lang] || {};
    return d[k] || window.TF_I18N.en[k] || k;
  }
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function num(v, fallback) { var n = Number(v); return isFinite(n) ? n : fallback; }
  function fmtPi(v) {
    var n = Number(v);
    if (!isFinite(n)) return "—";
    return (Math.round(n * 10000) / 10000).toString() + " Pi";
  }
  function pick(o) {
    if (!o) return undefined;
    for (var i = 1; i < arguments.length; i++) {
      if (o[arguments[i]] !== undefined && o[arguments[i]] !== null && o[arguments[i]] !== "") return o[arguments[i]];
    }
    return undefined;
  }
  function unwrap(d) {
    if (d && typeof d === "object" && d.data && typeof d.data === "object" &&
        (d.ok !== undefined || d.success !== undefined)) return d.data;
    return d;
  }
  function asArray(d, keys) {
    d = unwrap(d);
    if (Array.isArray(d)) return d;
    if (d && typeof d === "object") {
      var ks = keys.concat(["items", "results", "data"]);
      for (var i = 0; i < ks.length; i++) if (Array.isArray(d[ks[i]])) return d[ks[i]];
    }
    return [];
  }
  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || "GET", credentials: "same-origin", headers: {} };
    var sessionToken = null;
    try { sessionToken = localStorage.getItem("tf_session_token"); } catch (e) {}
    if (sessionToken) init.headers["Authorization"] = "Bearer " + sessionToken;
    if (opts.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    return fetch(path, init).then(function (res) {
      return res.text().then(function (txt) {
        var body = {};
        try { body = txt ? JSON.parse(txt) : {}; } catch (e) { body = {}; }
        if (!res.ok) {
          var code = body.error || "";
          var mapped = code ? t("err_" + code) : "";
          var msg = (body.message && body.message !== code) ? body.message
            : (mapped && mapped !== "err_" + code ? mapped : t("errorGeneric"));
          var err = new Error(msg);
          err.status = res.status; err.code = code;
          throw err;
        }
        return unwrap(body);
      });
    });
  }
  var toastTimer = null;
  function toast(msg, isErr) {
    var el = $("#toast");
    el.textContent = msg;
    el.className = "toast" + (isErr ? " err" : "");
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 5200);
  }
  function statusLabel(s) {
    var key = "st_" + String(s || "").toLowerCase().replace(/[\s-]+/g, "_");
    var v = t(key);
    return v === key ? String(s || "—") : v;
  }
  function tradeLabel(id, fallbackName) {
    var tr = tradesList().filter(function (x) { return x.id === id; })[0];
    if (tr && (tr.name_ar || tr.name_en)) return tradeName(tr);
    var key = "trade_" + String(id || "").toLowerCase();
    var v = t(key);
    return v === key ? (fallbackName || String(id || "")) : v;
  }
  function tradeName(tr) {
    if (!tr) return "";
    if (state.lang === "ar") return tr.name_ar || tr.name || tr.id || "";
    return tr.name_en || tr.name || tr.id || "";
  }
  function tradeOptions(selected, placeholder) {
    var groups = {}, order = [];
    tradesList().forEach(function (tr) {
      var cat = state.lang === "ar" ? (tr.category_ar || tr.category_en || "") : (tr.category_en || tr.category_ar || "");
      if (!groups[cat]) { groups[cat] = []; order.push(cat); }
      groups[cat].push(tr);
    });
    var html = '<option value="">' + esc(placeholder) + "</option>";
    order.forEach(function (cat) {
      var items = groups[cat].slice().sort(function (a, b) {
        return tradeName(a).localeCompare(tradeName(b), state.lang === "ar" ? "ar" : "en"); });
      var opts = items.map(function (tr) {
        return '<option value="' + esc(tr.id) + '"' + (selected === tr.id ? " selected" : "") +
          ' data-search="' + esc(((tr.name_en || "") + " " + (tr.name_ar || "")).toLowerCase()) + '">' +
          esc(tradeName(tr)) + "</option>";
      }).join("");
      html += cat ? '<optgroup label="' + esc(cat) + '">' + opts + "</optgroup>" : opts;
    });
    return html;
  }
  function tradeSearchBox(targetId) {
    return '<input class="in" type="search" data-trade-search="' + targetId + '" placeholder="' +
      esc(state.lang === "ar" ? "ابحث عن مهنة…" : "Search trades…") + '" aria-label="' +
      esc(state.lang === "ar" ? "ابحث عن مهنة" : "Search trades") + '" />';
  }

  function isAdmin() {
    if (!state.me) return false;
    return state.me.is_owner_admin === true || state.me.username === "motasemhamed" ||
      (Array.isArray(state.permissions) && state.permissions.length > 0);
  }
  function actionsNeeded() {
    return state.bookings.filter(function (b) {
      var st = normStatus(b), role = bookingRole(b);
      return (role === "technician" && st === "requested") ||
        (role === "customer" && st === "accepted");
    }).length;
  }
  function myUid() { return state.me ? pick(state.me, "uid", "pi_uid", "id", "user_uid") : null; }

  /* ---------- modal ---------- */
  function openModal(title, html) {
    $("#modalTitle").textContent = title;
    $("#modalBody").innerHTML = html;
    var d = $("#modal");
    if (typeof d.showModal === "function") { if (!d.open) d.showModal(); }
    else d.setAttribute("open", "");
  }
  function closeModal() {
    var d = $("#modal");
    if (typeof d.close === "function" && d.open) d.close();
    else d.removeAttribute("open");
  }

  /* ---------- header / chrome ---------- */
  function renderChrome() {
    applyPrefs(); renderDrawer();
    var meta = window.TF_LANGS.filter(function (l) { return l.code === state.lang; })[0] || window.TF_LANGS[0];
    document.documentElement.lang = state.lang;
    document.documentElement.dir = meta.dir;
    $("#slogan").textContent = t("slogan");
    $("#footerSlogan").textContent = t("slogan");
    var fp = $("#footerPrivacy"); if (fp) fp.textContent = t("privacyPolicy");
    var ft = $("#footerTerms"); if (ft) ft.textContent = t("termsOfService");
    $("#langLabel").textContent = t("language");
    $("#langSelect").value = state.lang;
    $$("[data-set-lang]").forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-set-lang") === state.lang);
    });
    $("#langSelect").setAttribute("aria-label", t("language"));
    $("#modalClose").setAttribute("aria-label", t("close"));

    var banner = $("#paymentsBanner");
    banner.hidden = true;

    var wb = $("#walletBanner");
    if (wb) {
      if (state.payments.configured && state.me && !state.me.wallet_address) {
        wb.innerHTML = "<strong>" + esc(t("walletPermTitle")) + "</strong>" +
          esc(t("walletPermDetail")) + " " +
          '<button id="walletApproveBtn" class="btn primary small" type="button" style="margin-top:8px">' + esc(t("walletPermBtn")) + "</button>";
        wb.hidden = false;
        var wbtn = $("#walletApproveBtn");
        if (wbtn) wbtn.addEventListener("click", function () {
          state.walletReauthTried = false; signIn(true);
        });
      } else wb.hidden = true;
    }

    var chip = $("#userChip");
    if (state.me) {
      chip.textContent = "@" + (pick(state.me, "username", "full_name", "name") || "");
      chip.hidden = false;
      $("#signInBtn").hidden = true;
      $("#signOutBtn").hidden = false;
      $("#signOutBtn").textContent = t("signOut");
    } else {
      chip.hidden = true;
      $("#signInBtn").hidden = false;
      $("#signInBtn").disabled = !state.bootstrapDone;
      $("#signInBtn").textContent = t("signIn");
      $("#signOutBtn").hidden = true;
    }

    var tabs = [
      ["home", t("navHome")], ["bookings", t("navBookings")]
    ];
    if (state.me) tabs.push(["notifications", t("navNotifications")]);
    if (isAdmin()) tabs.push(["admin", t("navAdmin")]);
    $("#mainNav").innerHTML = tabs.map(function (tb) {
      var badge = tb[0] === "bookings" && actionsNeeded() > 0
        ? ' <span class="pill amber">' + actionsNeeded() + "</span>"
        : tb[0] === "notifications" && unseenNotifications() > 0
        ? ' <span class="pill amber">' + unseenNotifications() + "</span>" : "";
      return '<button type="button" class="nav-tab' + (state.view === tb[0] ? " on" : "") +
        '" data-nav="' + tb[0] + '">' + esc(tb[1]) + badge + "</button>";
    }).join("");
    $$("#mainNav [data-nav]").forEach(function (b) {
      b.addEventListener("click", function () { go(b.getAttribute("data-nav")); });
    });
  }
  document.addEventListener("input", function (ev) {
    if (ev.target && ev.target.closest && ev.target.closest("#app form")) state.formDirty = true;
  }, true);
  document.addEventListener("change", function (ev) {
    if (ev.target && ev.target.closest && ev.target.closest("#app form")) state.formDirty = true;
  }, true);
  function snapshotForm() {
    ["rg", "ed", "vt"].forEach(function (prefix) {
      var h = document.getElementById(prefix + "Avail");
      if (h && h.value) { try { state.calDraft[prefix] = JSON.parse(h.value); } catch (e) {} }
    });
    if (!state.formDirty) return null;
    var vals = {};
    $$("#app form input, #app form textarea, #app form select").forEach(function (el) {
      if (!el.id || el.type === "file") return;
      vals[el.id] = el.type === "checkbox" || el.type === "radio" ? el.checked : el.value;
    });
    return vals;
  }
  function restoreForm(vals) {
    if (!vals) return;
    Object.keys(vals).forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      if (el.type === "checkbox" || el.type === "radio") el.checked = !!vals[id];
      else el.value = vals[id];
    });
  }
  function go(view) {
    state.view = view;
    state.formDirty = false;
    render();
    if (view === "bookings") { loadBookings(); loadDisputes(); }
    if (view === "history") { loadBookings(); loadDisputes(); }
    if (view === "profile" && state.me) loadMe().then(render);
    if (view === "notifications") { loadNotifications().then(markNotificationsSeen); }
    if (view === "tech") { state.techMode = null; loadMyTech(); loadBookings(true); }
    if (view === "admin") loadAdminTab(state.adminTab);
    window.scrollTo({ top: 0 });
  }
  function render() {
    var saved = snapshotForm();
    var scrollY = window.scrollY;
    renderChrome();
    var app = $("#app");
    if (state.view === "home") { app.innerHTML = roleHTML(); bindRole(); }
    else if (state.view === "customer") { app.innerHTML = customerHTML(); bindCustomer(); }
    else if (state.view === "bookings") { app.innerHTML = bookingsHTML(); bindBookings(); }
    else if (state.view === "notifications") { app.innerHTML = notificationsHTML(); bindNotifications(); }
    else if (state.view === "tech") { app.innerHTML = techHTML(); bindTech(); }
    else if (state.view === "admin") { app.innerHTML = adminHTML(); bindAdmin(); }
    else if (state.view === "profile") { app.innerHTML = profileViewHTML(); bindProfileForm(); }
    else if (state.view === "preferences") { app.innerHTML = preferencesHTML(); bindPreferences(); }
    else if (state.view === "history") { app.innerHTML = historyHTML(); bindHistory(); }
    else if (state.view === "help") { app.innerHTML = helpHTML(); }
    else if (state.view === "support") { app.innerHTML = supportHTML(); bindSupport(); }
    restoreForm(saved);
    if (saved) window.scrollTo({ top: scrollY });
  }


  /* ---------- side menu / profile / preferences / history / help / support ---------- */
  function prefs() {
    try {
      var p = JSON.parse(localStorage.getItem("tf_prefs") || "null") || {};
      return { theme: ["system","light","dark"].indexOf(p.theme) >= 0 ? p.theme : "system",
               accent: ["teal","amber","navy","purple"].indexOf(p.accent) >= 0 ? p.accent : "teal",
               sound: p.sound !== false };
    } catch (e) { return { theme: "system", accent: "teal", sound: true }; }
  }
  function applyPrefs() {
    var p = prefs(), root = document.documentElement;
    if (p.theme === "system") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", p.theme);
    if (p.accent === "teal") root.removeAttribute("data-accent"); else root.setAttribute("data-accent", p.accent);
  }
  function savePrefs(p) { try { localStorage.setItem("tf_prefs", JSON.stringify(p)); } catch (e) {} applyPrefs(); }
  /* click sound: sample 10 gentle chime, chosen by owner 2026-12-31, exact file embedded */
  var CLICK_SOUND = "data:audio/wav;base64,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BgEMAQQB7wDOAKMAcAA3AP3/wv+K/1j/Lv8P//z+9v79/hH/Mf9b/47/xv8AADoAcgCkAM4A7QABAQgBAgHvANAApgB1AD4AAwDK/5L/YP82/xb/Av/6/v/+Ev8w/1j/if+///n/MgBqAJwAxgDnAPwABAEAAe4A0QCqAHoARAAKANL/mv9o/z3/HP8H//7+Av8S/y7/Vf+E/7n/8v8rAGIAlAC/AOAA9gAAAf0A7gDSAK0AfgBKABEA2f+i/3D/Rf8j/wz/Av8E/xP/Lf9S/4D/tP/r/yMAWgCMALcA2gDxAPwA+wDtANMArwCDAE8AGADh/6r/eP9M/yr/Ev8G/wf/E/8s/0//e/+u/+X/GwBSAIQAsADTAOsA+AD4AOwA1ACyAIcAVQAfAOj/sv+A/1T/MP8Y/wr/Cf8V/yv/Tf93/6n/3v8UAEoAfQCpAMwA5gDzAPUA6wDVALQAigBaACUA7/+6/4f/W/83/x3/D/8M/xb/K/9L/3T/o//Y/w0AQwB1AKEAxQDgAO8A8gDqANUAtgCOAF8AKwD2/8H/j/9i/z7/I/8T/w//F/8r/0n/cP+f/9L/BgA7AG0AmgC/ANoA6gDvAOgA1QC4AJEAZAAxAP3/yP+W/2r/Rf8p/xj/Ev8Z/yv/R/9t/5r/zP8AADQAZgCTALgA1ADmAOwA5gDVALoAlQBoADcAAwDQ/57/cf9L/y//Hf8W/xv/K/9G/2r/lf/G//r/LQBfAIsAsQDOAOEA6ADkANUAuwCYAG0APAAJANf/pf94/1L/Nf8h/xn/Hf8r/0X/Z/+R/8H/9P8mAFcAhACrAMgA3ADlAOIA1AC8AJoAcQBCAA8A3f+s/3//Wf87/yb/Hf8f/yz/RP9l/43/vP/t/x8AUAB9AKQAwgDXAOEA4ADUAL0AnQB1AEcAFgDk/7P/hv9f/0H/K/8h/yH/Lf9D/2L/iv+3/+f/GABJAHYAnQC8ANIA3QDeANMAvgCfAHgATAAbAOv/uv+N/2b/R/8w/yT/JP8u/0L/YP+G/7L/4v8SAEIAbwCXALYAzQDaANsA0gC+AKEAfABQACEA8f/B/5T/bf9N/zX/KP8m/y//Qv9e/4P/rf/c/wwAPABoAJAAsADIANYA2QDRAL4AowB/AFUAJwD3/8j/m/9z/1P/O/8s/yn/MP9B/1z/gP+p/9f/BgA1AGIAigCqAMMA0QDWAM8AvwCkAIIAWQAsAP7/zv+i/3r/Wf9A/zH/LP8x/0H/W/99/6X/0v8AAC4AWwCDAKQAvgDNANMAzgC+AKYAhQBdADEAAgDV/6j/gP9f/0X/Nf8v/zP/Qv9a/3r/of/M//v/KABUAH0AngC4AMkA0ADMAL4ApwCHAGEANgAIANv/r/+H/2X/Sv85/zL/Nf9C/1n/d/+d/8j/9f8iAE4AdgCYALMAxQDNAMoAvgCoAIoAZQA7AA4A4f+1/43/a/9Q/z3/Nf83/0L/WP91/5r/w//v/xwASABwAJIArgDAAMkAyAC9AKkAjABoAD8AEwDn/7z/k/9x/1X/Qv84/zn/Q/9X/3P/lv+//+r/FgBBAGoAjQCoALwAxgDGALwAqQCOAGsARAAYAO3/wv+a/3b/Wv9G/zz/O/9E/1b/cf+T/7r/5f8QADsAYwCHAKMAtwDCAMQAvACqAJAAbwBIAB4A8//I/6D/fP9g/0v/P/89/0X/Vv9v/5D/tv/g/woANQBdAIEAngCzAL8AwQC6AKoAkQBxAEwAIgD4/87/pv+C/2X/UP9D/0D/Rv9W/27/jf+y/9v/BQAvAFcAewCYAK4AuwC/ALkAqgCTAHQAUAAnAP7/1P+s/4j/av9U/0f/Qv9H/1b/bf+L/6//1v8AACkAUQB1AJMAqQC3ALwAuACqAJQAdwBTACwAAgDZ/7L/jv9w/1n/Sv9F/0n/Vv9r/4j/q//S//v/JABLAG8AjgClALQAugC2AKoAlQB5AFcAMAAHAN//t/+U/3X/Xv9O/0j/Sv9W/2r/hv+o/87/9v8eAEYAagCIAKAAsAC3ALUAqgCWAHsAWgA0AAwA5f+9/5n/ev9i/1L/S/9M/1f/av+E/6T/yv/x/xkAQABkAIMAmwCsALQAswCpAJcAfQBdADgAEQDq/8P/n/+A/2f/Vv9O/07/V/9p/4L/of/G/+3/EwA6AF4AfgCWAKgAsQCxAKgAlwB/AGAAPAAWAO//yP+k/4X/bP9a/1H/UP9Y/2j/gP+f/8L/6P8OADUAWQB4AJIApACuAK8AqACYAIAAYwBAABoA9P/O/6r/iv9x/17/VP9S/1n/aP9//5z/vv/j/wkALwBTAHMAjQCgAKsArQCnAJgAggBlAEQAHwD5/9P/r/+Q/3b/Yv9X/1T/Wv9o/33/mf+7/9//BAAqAE4AbgCIAJwApwCrAKYAmACDAGgARwAjAP7/2P+1/5X/ev9n/1r/V/9b/2j/fP+X/7f/2/8AACUASQBpAIMAlwCkAKgApACYAIQAagBKACcAAgDe/7r/mv9//2v/Xv9Z/1z/aP97/5X/tP/X//z/IABDAGMAfgCTAKEApgCjAJgAhQBsAE0AKwAGAOP/v/+f/4T/b/9h/1v/Xv9o/3r/k/+x/9P/9/8bAD4AXgB6AI8AnQCjAKEAmACGAG4AUAAvAAsA5//E/6T/if9z/2X/Xv9f/2n/ev+R/67/z//z/xYAOQBZAHUAiwCaAKEAoACXAIcAcABTADIADwDs/8n/qf+N/3f/aP9h/2H/af95/4//rP/M/+//EQA0AFQAcACGAJYAngCeAJYAhwBxAFYANgATAPH/zv+u/5L/fP9s/2P/Y/9q/3n/jv+p/8j/6/8NAC8ATwBrAIIAkgCbAJwAlgCIAHMAWAA5ABcA9v/T/7P/l/+A/2//Zv9l/2v/eP+N/6f/xf/n/wgAKgBKAGcAfgCPAJgAmgCVAIgAdABbADwAGwD6/9j/uP+c/4T/c/9p/2f/bP94/4v/pP/C/+P/BAAmAEYAYgB6AIsAlQCYAJQAiAB1AF0AQAAfAP7/3f+9/6D/if93/2z/af9t/3j/iv+i/7//3/8AACEAQQBdAHUAhwCSAJYAkwCIAHYAXwBCACMAAgDh/8H/pf+N/3v/b/9r/27/eP+J/6D/vP/b//z/HAA8AFkAcQCDAI8AlACSAIgAdwBhAEUAJgAGAOb/xv+p/5H/fv9y/23/b/94/4n/n/+5/9j/+P8YADgAVABtAIAAjACSAJAAhwB4AGIASAAqAAoA6v/L/67/lf+C/3X/b/9w/3n/iP+d/7f/1f/0/xQAMwBQAGgAfACJAJAAjwCHAHgAZABKAC0ADgDu/8//s/+a/4b/eP9y/3L/ef+H/5v/tf/R//H/DwAvAEsAZAB4AIYAjQCNAIYAeQBlAE0AMAARAPP/1P+3/57/iv98/3T/c/96/4f/mv+y/87/7f8LACoARwBgAHQAgwCLAIwAhgB5AGcATwAzABUA9//Y/7v/ov+O/3//d/91/3v/h/+Z/7D/y//p/wcAJgBCAFwAcAB/AIgAigCFAHkAaABRADYAGAD7/9z/wP+m/5H/gv95/3f/e/+H/5j/rv/J/+b/AwAiAD4AWABtAHwAhgCIAIQAeQBpAFMAOQAcAP//4P/E/6r/lf+F/3z/ef98/4f/l/+s/8b/4/8AAB0AOgBTAGkAeQCDAIYAgwB5AGoAVQA7AB8AAQDl/8j/r/+Z/4n/fv97/33/h/+W/6v/w//f//3/GQA2AE8AZQB1AIAAhACCAHkAagBWAD4AIgAFAOn/zP+z/53/jP+B/33/f/+H/5X/qf/B/9z/+f8VADIASwBhAHIAfQCCAIEAeQBrAFgAQAAlAAkA7f/Q/7f/of+Q/4T/f/+A/4f/lf+o/7//2f/2/xIALgBHAF0AbwB7AIAAgAB5AGwAWQBCACgADADw/9T/u/+l/5P/h/+B/4H/iP+U/6b/vf/W//L/DgAqAEMAWgBrAHgAfgB+AHgAbABaAEQAKwAPAPT/2P+//6j/lv+K/4P/gv+I/5T/pf+7/9T/7/8KACYAPwBWAGgAdQB8AH0AeABsAFwARgAuABMA+P/c/8P/rP+a/43/hf+E/4n/lP+k/7n/0f/s/wYAIgA7AFIAZAByAHoAewB3AGwAXQBIADAAFgD7/+D/x/+w/53/kP+I/4X/iv+U/6P/t//P/+n/AwAeADgATgBhAG8AdwB6AHYAbQBeAEoAMwAZAP//5P/K/7T/of+T/4r/h/+K/5T/ov+1/8z/5v8AABoANABLAF4AbAB1AHgAdQBsAF4ATAA1ABwAAQDo/87/t/+k/5b/jP+J/4v/lP+h/7T/yv8=";
  var clickAudio = null, lastClickAt = 0;
  function playClick(force) {
    var now = Date.now();
    if (now - lastClickAt < 250) return;
    if (!force && !prefs().sound) return;
    lastClickAt = now;
    try {
      if (!clickAudio) { clickAudio = new Audio(CLICK_SOUND); clickAudio.volume = 0.6; }
      clickAudio.currentTime = 0;
      var pr = clickAudio.play(); if (pr && pr.catch) pr.catch(function () {});
    } catch (e) {}
  }
  document.addEventListener("click", function (ev) {
    var el = ev.target && ev.target.closest
      ? ev.target.closest('button, a, [role="button"], input[type="checkbox"], input[type="radio"], select, summary, label')
      : null;
    if (!el || el.disabled) return;
    var snd = el.getAttribute && el.getAttribute("data-pref-sound");
    if (snd === "off") return;
    playClick(snd === "on");
  }, true);

  function myUid() { return state.me ? String(pick(state.me, "pi_uid", "uid", "id") || "") : ""; }
  function copyUid() {
    var uid = myUid(); if (!uid) return;
    function done() { toast(t("uidCopied")); }
    function fallback() {
      var ta = document.createElement("textarea"); ta.value = uid; document.body.appendChild(ta);
      ta.select(); try { document.execCommand("copy"); done(); }
      catch (e) { toast(t("copyFailed"), true); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(uid).then(done, fallback); else fallback();
  }
  function ensureDrawer() {
    if ($("#sideDrawer")) return;
    var btn = document.createElement("button");
    btn.id = "sideMenuBtn"; btn.type = "button"; btn.textContent = "☰";
    var overlay = document.createElement("div"); overlay.id = "sideOverlay"; overlay.hidden = true;
    var drawer = document.createElement("aside"); drawer.id = "sideDrawer";
    var topIn = document.querySelector(".top-in");
    if (topIn) topIn.insertBefore(btn, topIn.firstChild); else document.body.appendChild(btn);
    document.body.appendChild(overlay); document.body.appendChild(drawer);
    btn.addEventListener("click", function () { setDrawer(true); });
    overlay.addEventListener("click", function () { setDrawer(false); });
    document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") setDrawer(false); });
  }
  function setDrawer(open) {
    ensureDrawer();
    $("#sideDrawer").classList.toggle("open", !!open);
    $("#sideOverlay").hidden = !open;
    $("#sideMenuBtn").setAttribute("aria-expanded", open ? "true" : "false");
    if (open) renderDrawer();
  }
  function renderDrawer() {
    ensureDrawer(); applyPrefs();
    var btn = $("#sideMenuBtn");
    btn.setAttribute("aria-label", t("menu")); btn.title = t("menu");
    var uid = myUid();
    var items = [["profile", t("profile")], ["preferences", t("preferences")],
      ["history", t("history")], ["help", t("help")], ["support", t("support")]];
    $("#sideDrawer").innerHTML =
      '<button type="button" class="btn small ghost side-close" id="sideClose" aria-label="' +
        esc(t("closeMenu")) + '">✕</button>' +
      "<h3>" + esc(t("menu")) + "</h3>" +
      (state.me
        ? '<div class="uid-box"><b>Pi UID</b><span id="sideUid">' + esc(uid) + "</span>" +
          '<div class="actions"><button type="button" class="btn small primary" id="copyUidBtn">' +
          esc(t("copyUid")) + "</button></div>" +
          '<div class="muted">@' + esc(pick(state.me, "username") || "") + "</div></div>"
        : '<div class="uid-box"><b>Pi UID</b>' + esc(t("notSignedIn")) +
          '<div class="actions"><button type="button" class="btn small primary" id="sideSignIn">' +
          esc(t("signIn")) + "</button></div></div>") +
      items.map(function (it) {
        return '<button type="button" class="side-item' + (state.view === it[0] ? " on" : "") +
          '" data-side-view="' + it[0] + '">' + esc(it[1]) + "</button>";
      }).join("");
    $("#sideClose").addEventListener("click", function () { setDrawer(false); });
    var cb = $("#copyUidBtn"); if (cb) cb.addEventListener("click", copyUid);
    var sb = $("#sideSignIn"); if (sb) sb.addEventListener("click", function () { setDrawer(false); signIn(); });
    $$("[data-side-view]").forEach(function (b) {
      b.addEventListener("click", function () { setDrawer(false); go(b.getAttribute("data-side-view")); });
    });
  }
  function signInCardHTML(id) {
    return '<section class="view"><div class="card empty"><h3>' + esc(t("signInFirst")) + "</h3>" +
      '<button type="button" class="btn primary" id="' + id + '"' +
      (state.bootstrapDone ? "" : " disabled") + ">" + esc(t("signIn")) + "</button></div></section>";
  }
  function profileViewHTML() {
    if (!state.me) return signInCardHTML("pfSignIn");
    var uid = myUid();
    return '<section class="view"><h2>' + esc(t("profile")) + '</h2><div class="card">' +
      '<div class="kv"><span>Pi UID</span><b id="profileUid">' + esc(uid) + "</b></div>" +
      '<div class="kv"><span>@</span><b>' + esc(pick(state.me, "username") || "") + "</b></div>" +
      '<div class="actions"><button type="button" class="btn small primary" id="copyUidBtn2">' +
        esc(t("copyUid")) + "</button></div>" +
      '<p class="muted">' + esc((window.TF_LOCAL_ONLY || /trustfix4873/.test(location.hostname)) ? t("profileNoteDevice") : t("profileNoteServer")) + "</p>" +
      '<form id="profileForm"><div class="row2">' +
      '<div><label class="f" for="pName">' + esc(t("fullName")) + '</label>' +
        '<input class="in" id="pName" value="' + esc(pick(state.me, "full_name", "name") || "") + '" /></div>' +
      '<div><label class="f" for="pPhone">' + esc(t("phone")) + '</label>' +
        '<input class="in" id="pPhone" value="' + esc(pick(state.me, "phone") || "") + '" /></div>' +
      '<div><label class="f" for="pCountry">' + esc(t("country")) + '</label>' +
        '<input class="in" id="pCountry" value="' + esc(pick(state.me, "country") || "") + '" /></div>' +
      '<div><label class="f" for="pCity">' + esc(t("city")) + '</label>' +
        '<input class="in" id="pCity" value="' + esc(pick(state.me, "city") || "") + '" /></div></div>' +
      '<div class="actions"><button type="submit" class="btn primary">' + esc(t("saveProfile")) +
      "</button></div></form></div></section>";
  }
  function bindProfileForm() {
    var si = $("#pfSignIn"); if (si) si.addEventListener("click", signIn);
    var cb = $("#copyUidBtn2"); if (cb) cb.addEventListener("click", copyUid);
    var pf = $("#profileForm");
    if (pf) pf.addEventListener("submit", function (ev) {
      ev.preventDefault();
      api("/api/auth?action=update-profile", { method: "POST", body: {
        full_name: $("#pName").value.trim(), phone: $("#pPhone").value.trim(),
        country: $("#pCountry").value.trim(), city: $("#pCity").value.trim(),
        language: state.lang
      }}).then(function (d) {
        if (d && d.user) state.me = d.user;
        toast(t("saveProfile")); return loadMe().then(render);
      }).catch(function (e) { toast(e.message || t("errorGeneric"), true); });
    });
  }
  function preferencesHTML() {
    var p = prefs();
    function themeBtn(v, label) {
      return '<button type="button" class="chip' + (p.theme === v ? " on" : "") +
        '" data-pref-theme="' + v + '">' + esc(label) + "</button>";
    }
    var accents = [["teal", "#0F766E", t("accentTeal")], ["amber", "#F59E0B", t("accentAmber")],
      ["navy", "#16294D", t("accentNavy")], ["purple", "#6D28D9", t("accentPurple")]];
    return '<section class="view"><h2>' + esc(t("preferences")) + '</h2><div class="card">' +
      "<h3>" + esc(t("themeMode")) + '</h3><div class="chips">' +
      themeBtn("system", t("themeSystem")) + themeBtn("light", t("themeLight")) +
      themeBtn("dark", t("themeDark")) + "</div>" +
      "<h3>" + esc(t("accentColor")) + '</h3><div class="swatch-row">' +
      accents.map(function (a) {
        return '<button type="button" class="swatch' + (p.accent === a[0] ? " on" : "") +
          '" data-pref-accent="' + a[0] + '" title="' + esc(a[2]) + '" aria-label="' + esc(a[2]) +
          '" style="background:' + a[1] + '"></button>';
      }).join("") + "</div>" +
      "<h3>" + esc(t("language")) + '</h3><div class="chips">' +
      '<button type="button" class="chip' + (state.lang === "ar" ? " on" : "") +
        '" data-pref-lang="ar">عربي</button>' +
      '<button type="button" class="chip' + (state.lang === "en" ? " on" : "") +
        '" data-pref-lang="en">English</button></div>' +
      '<h3>' + esc(t("clickSound")) + '</h3><div class="chips">' +
      '<button type="button" class="chip' + (p.sound ? " on" : "") +
        '" data-pref-sound="on">' + esc(t("soundOn")) + '</button>' +
      '<button type="button" class="chip' + (!p.sound ? " on" : "") +
        '" data-pref-sound="off">' + esc(t("soundOff")) + '</button></div>' +
      '<p class="muted">' + esc(t("prefsSaved")) + "</p></div></section>";
  }
  function bindPreferences() {
    $$("[data-pref-theme]").forEach(function (b) { b.addEventListener("click", function () {
      var p = prefs(); p.theme = b.getAttribute("data-pref-theme"); savePrefs(p); render(); }); });
    $$("[data-pref-accent]").forEach(function (b) { b.addEventListener("click", function () {
      var p = prefs(); p.accent = b.getAttribute("data-pref-accent"); savePrefs(p); render(); }); });
    $$("[data-pref-sound]").forEach(function (b) { b.addEventListener("click", function () {
      var p = prefs(); p.sound = b.getAttribute("data-pref-sound") === "on"; savePrefs(p); render(); }); });
    $$("[data-pref-lang]").forEach(function (b) { b.addEventListener("click", function () {
      state.lang = b.getAttribute("data-pref-lang");
      try { localStorage.setItem("tf_lang", state.lang); } catch (e) {}
      render(); }); });
  }
  function historyCardHTML(b) {
    var role = bookingRole(b), st = normStatus(b);
    var other = role === "customer"
      ? pick(b, "technician_name", "tech_name", "technician_username")
      : pick(b, "customer_name", "customer_username");
    var when = pick(b, "scheduled_at", "scheduledAt"), created = pick(b, "created_at", "createdAt");
    function dt(v) { return v ? new Date(v).toLocaleString(state.lang) : "—"; }
    var result = statusLabel(st) + " · " + escrowText(st) +
      (pick(b, "dispute_status") ? " · " + statusLabel(b.dispute_status) +
        (b.dispute_decision ? " · " + statusLabel(b.dispute_decision) : "") : "") +
      (b.my_rating_stars ? " · ★ " + b.my_rating_stars : "");
    return '<article class="card"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      "<h3>#" + esc(pick(b, "id", "booking_id")) + "</h3>" +
      '<span class="pill">' + esc(statusLabel(st)) + "</span>" +
      '<span class="pill amber">' + esc(role === "customer" ? t("asCustomer") : t("asTechnician")) + "</span></div>" +
      '<div class="muted">' + esc(tradeLabel(pick(b, "trade"), pick(b, "trade_name"))) +
        (other ? " · " + esc(other) : "") + "</div>" +
      '<div class="kv"><span>' + esc(t("scheduled")) + "</span><b>" + esc(dt(when)) + "</b></div>" +
      '<div class="kv"><span>' + esc(t("bookedAt")) + "</span><b>" + esc(dt(created)) + "</b></div>" +
      '<div class="kv"><span>' + esc(t("hours")) + "</span><b>" + esc(pick(b, "hours") || "—") + "</b></div>" +
      '<div class="kv"><span>' + esc(t("total")) + "</span><b>" +
        esc(fmtPi(pick(b, "total_pi", "amount_pi", "total"))) + "</b></div>" +
      ((pick(b, "city") || pick(b, "district") || pick(b, "address"))
        ? '<div class="kv"><span>' + esc(t("address")) + "</span><b>" +
          esc([pick(b, "customer_name"), pick(b, "address"), pick(b, "building_no"),
            pick(b, "floor_apartment"), pick(b, "district"),
            pick(b, "customer_city") || pick(b, "city"), pick(b, "customer_country"),
            pick(b, "extra_instructions")].filter(Boolean).join(" · ")) +
          "</b></div>" : "") +
      (pick(b, "description") ? '<p class="muted">' + esc(b.description) + "</p>" : "") +
      '<div class="kv"><span>' + esc(t("result")) + "</span><b>" + esc(result) + "</b></div></article>";
  }
  function historyHTML() {
    if (!state.me) return signInCardHTML("histSignIn");
    if (state.bookingsLoading)
      return '<section class="view"><h2>' + esc(t("historyTitle")) +
        '</h2><div class="card empty"><span class="spinner"></span> ' + esc(t("loading")) + "</div></section>";
    if (state.bookingsError)
      return '<section class="view"><h2>' + esc(t("historyTitle")) +
        '</h2><div class="card empty"><p class="error">' + esc(state.bookingsError) +
        '</p><button type="button" class="btn" id="histRetry">' + esc(t("retry")) + "</button></div></section>";
    var all = state.bookings.slice().sort(function (a, b) {
      return String(pick(b, "scheduled_at", "created_at") || "")
        .localeCompare(String(pick(a, "scheduled_at", "created_at") || "")); });
    if (!all.length)
      return '<section class="view"><h2>' + esc(t("historyTitle")) +
        '</h2><div class="card empty"><p class="muted">' + esc(t("noHistory")) + "</p></div></section>";
    var done = ["released", "partially_refunded", "refunded", "completed", "work_done"];
    var maint = all.filter(function (b) { return done.indexOf(normStatus(b)) >= 0; });
    return '<section class="view"><h2>' + esc(t("historyTitle")) + "</h2>" +
      "<h3>" + esc(t("previousBookings")) + " (" + all.length + ')</h3><div class="grid">' +
      all.map(historyCardHTML).join("") + "</div>" +
      "<h3 style=\"margin-top:22px\">" + esc(t("previousMaintenances")) + " (" + maint.length + ")</h3>" +
      (maint.length ? '<div class="grid">' + maint.map(historyCardHTML).join("") + "</div>"
                    : '<div class="card empty"><p class="muted">' + esc(t("noMaintenances")) + "</p></div>") +
      "</section>";
  }
  function bindHistory() {
    var si = $("#histSignIn"); if (si) si.addEventListener("click", signIn);
    var r = $("#histRetry"); if (r) r.addEventListener("click", function () { loadBookings(); });
  }
  function helpHTML() {
    return '<section class="view"><h2>' + esc(t("helpTitle")) + '</h2><div class="card">' +
      "<p>" + esc(t("helpSteps")) + "</p><p>" + esc(t("helpGuarantee")) + "</p><p>" +
      esc(t("helpDispute")) + "</p></div></section>";
  }
  function supportHTML() {
    var me = state.me || {};
    return '<section class="view"><h2>' + esc(t("supportTitle")) + '</h2><div class="card">' +
      '<p class="muted">' + esc((window.TF_LOCAL_ONLY || /trustfix4873/.test(location.hostname)) ? t("supportNoteDevice") : t("supportNoteServer")) + "</p>" +
      '<form id="supportForm" novalidate>' +
      '<label class="f" for="supName">' + esc(t("supportName")) + '</label>' +
      '<input class="in" id="supName" maxlength="80" required value="' +
        esc(pick(me, "full_name", "name", "username") || "") + '" />' +
      '<label class="f" for="supPhone">' + esc(t("supportPhone")) + '</label>' +
      '<input class="in" id="supPhone" maxlength="20" inputmode="tel" required value="' +
        esc(pick(me, "phone") || "") + '" />' +
      '<label class="f" for="supEmail">' + esc(t("supportEmail")) + '</label>' +
      '<input class="in" id="supEmail" type="email" maxlength="120" required />' +
      '<label class="f" for="supSubject">' + esc(t("supportSubject")) + '</label>' +
      '<input class="in" id="supSubject" maxlength="140" required />' +
      '<div class="char-count"><span id="supSubjectCount">0</span>/140</div>' +
      '<label class="f" for="supDetails">' + esc(t("supportDetails")) + '</label>' +
      '<textarea class="in" id="supDetails" maxlength="1000" required></textarea>' +
      '<div class="char-count"><span id="supDetailsCount">0</span>/1000</div>' +
      '<p class="error" id="supError" hidden></p>' +
      '<div class="actions"><button type="submit" class="btn primary" id="supSend">' +
      esc(t("supportSend")) + "</button></div></form></div></section>";
  }
  function bindSupport() {
    function counter(input, out) {
      var el = $(input); if (!el) return;
      el.addEventListener("input", function () { $(out).textContent = String(el.value.length); });
    }
    counter("#supSubject", "#supSubjectCount"); counter("#supDetails", "#supDetailsCount");
    var form = $("#supportForm"); if (!form) return;
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var msg = { name: $("#supName").value.trim(), phone: $("#supPhone").value.trim(),
        email: $("#supEmail").value.trim(), subject: $("#supSubject").value.trim(),
        details: $("#supDetails").value.trim() };
      var valid = msg.name.length >= 2 && msg.name.length <= 80 &&
        /^[+0-9][0-9\s-]{6,19}$/.test(msg.phone) &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(msg.email) &&
        msg.subject.length >= 1 && msg.subject.length <= 140 &&
        msg.details.length >= 1 && msg.details.length <= 1000;
      var err = $("#supError");
      if (!valid) { err.textContent = t("supportInvalid"); err.hidden = false; return; }
      err.hidden = true;
      function mailto() {
        var body = msg.details + "\n\n— " + msg.name + "\n" + msg.phone + "\n" + msg.email +
          (myUid() ? "\nPi UID: " + myUid() : "");
        window.location.href = "mailto:motasemhamed@gmail.com?subject=" +
          encodeURIComponent(msg.subject) + "&body=" + encodeURIComponent(body);
      }
      if (window.TF_LOCAL_ONLY || /trustfix4873/.test(location.hostname)) { mailto(); toast(t("supportMailOpened")); return; }
      var btn = $("#supSend"); btn.disabled = true;
      api("/api/auth?action=support-message", { method: "POST", body: msg })
        .then(function () { toast(t("supportSent")); form.reset();
          $("#supSubjectCount").textContent = "0"; $("#supDetailsCount").textContent = "0"; })
        .catch(function (e) {
          if (e && /support_mail_not_configured/.test(e.message || "")) {
            toast(t("supportNotConfigured"), true); mailto();
          } else toast((e && e.message) || t("errorGeneric"), true);
        })
        .then(function () { btn.disabled = false; });
    });
  }

  /* ---------- bootstrap / catalog / me ---------- */
  function applySettings(s) {
    if (!s) return;
    state.settings.commission = num(pick(s, "technician_commission_percent", "commission_percent", "commission"), state.settings.commission);
    state.settings.guaranteeDays = num(pick(s, "guarantee_days", "guaranteeDays"), state.settings.guaranteeDays);
    state.settings.acceptHours = num(pick(s, "accept_window_hours", "accept_hours", "acceptHours"), state.settings.acceptHours);
    state.settings.autoReleaseHours = num(pick(s, "auto_release_hours", "autoReleaseHours"), state.settings.autoReleaseHours);
  }
  function normalizeTrades(list) {
    var out = [];
    asArray(list, ["trades"]).forEach(function (tr) {
      if (typeof tr === "string") out.push({ id: tr, name: tr });
      else if (tr && typeof tr === "object") {
        var id = pick(tr, "id", "code", "slug", "key", "name");
        if (id) out.push({ id: String(id), name: pick(tr, "name_en", "name", "label") || String(id),
          name_en: tr.name_en || null, name_ar: tr.name_ar || null,
          category_en: tr.category_en || null, category_ar: tr.category_ar || null });
      }
    });
    return out;
  }
  function loadBootstrap() {
    return api("/api/auth?action=bootstrap").then(function (b) {
      b = b || {};
      applySettings(b.settings || b);
      var p = b.payments || {};
      state.payments.configured = !!(p.configured !== undefined ? p.configured :
        (p.activated !== undefined ? p.activated : p.enabled));
      state.payments.appNetwork = pick(p, "app_network", "network") ||
        pick(b, "app_network", "network") || pick(b.settings || {}, "app_network", "network") || null;
      var tr = normalizeTrades(b.trades);
      if (tr.length) state.trades = tr;
      /* b.permissions is the catalogue, not mine — never store it as my permissions. */
      if (b.user) { state.me = b.user; state.permissions = Array.isArray(b.user.permissions) ? b.user.permissions : []; }
    }).catch(function () {
      /* Payments stay honestly "not activated" until the server proves otherwise. */
      return api("/api/auth?action=health").then(function (h) {
        var p = (h && h.payments) || {};
        state.payments.configured = !!(p.configured !== undefined ? p.configured : p.activated);
        state.payments.appNetwork = pick(p, "app_network", "network") ||
          pick(h || {}, "app_network", "network") || null;
      }).catch(function () { state.payments.configured = false; });
    }).then(function () {
      state.bootstrapDone = true;
      piInit();
      var b = $("#signInBtn"); if (b) b.disabled = false;
    });
  }
  function normalizeCountries(list) {
    return asArray(list, ["countries", "locations"]).map(function (c) {
      if (typeof c === "string") return { value: c, label: c };
      return { value: String(pick(c, "code", "id", "name") || ""), label: String(pick(c, "name", "label", "code") || "") };
    }).filter(function (c) { return c.value; });
  }
  function loadCatalog() {
    return api("/api/technicians?action=catalog").then(function (c) {
      c = c || {};
      state.countries = normalizeCountries(c.countries || c);
      var tr = normalizeTrades(c.trades);
      if (tr.length) state.trades = tr;
    }).catch(function () { state.countries = []; });
  }
  function loadCities(country) {
    state.cities = [];
    if (!country) return Promise.resolve();
    return api("/api/technicians?action=locations&country=" + encodeURIComponent(country))
      .then(function (d) {
        state.cities = asArray(d, ["cities", "locations"]).map(function (c) {
          return typeof c === "string" ? c : String(pick(c, "name", "city", "label") || "");
        }).filter(Boolean);
      }).catch(function () { state.cities = []; });
  }
  function loadMe() {
    return api("/api/auth?action=me").then(function (d) {
      state.me = (d && (d.user || d.me)) || null;
      state.permissions = state.me && Array.isArray(state.me.permissions) ? state.me.permissions : [];
    }).catch(function () { state.me = null; state.permissions = []; });
  }
  function loadDisputes() {
    if (!state.me) { state.disputes = []; return Promise.resolve(); }
    return api("/api/disputes?action=mine").then(function (d) {
      state.disputes = asArray(d, ["disputes"]);
    }).catch(function () { state.disputes = []; })
      .then(function () { if (state.view === "bookings" && !editingNow()) render(); });
  }
  function editingNow() {
    var d = $("#modal");
    if (d && d.open) return true;
    var a = document.activeElement;
    return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $("#app").contains(a));
  }

  function tradesList() {
    return state.trades.map(function (tr) {
      return typeof tr === "string" ? { id: tr, name: tr } : tr;
    });
  }


  /* ---------- role home screen / Locate Me / admin guard ---------- */
  function locateCardHTML() {
    var loc = state.locate;
    if (!loc.status || loc.status === "locating") return "";
    return '<div class="card locate-card" id="locateCard">' +
      (loc.msg ? '<p class="' + (loc.status === "ok" ? "muted" : "error") + '">' + esc(loc.msg) + "</p>" : "") +
      (loc.lat !== null ? '<div class="kv"><span>' + esc(t("coordinates")) + "</span><b>" +
        esc(loc.lat.toFixed(6) + ", " + loc.lon.toFixed(6)) + "</b></div>" : "") +
      '<label class="f" for="locCountry">' + esc(t("country")) + '</label>' +
      '<input class="in" id="locCountry" value="' + esc(loc.country) + '" />' +
      '<label class="f" for="locCity">' + esc(t("city")) + '</label>' +
      '<input class="in" id="locCity" value="' + esc(loc.city) + '" />' +
      '<label class="f" for="locDistrict">' + esc(t("area")) + '</label>' +
      '<input class="in" id="locDistrict" value="' + esc(loc.district) + '" />' +
      '<div class="actions"><button type="button" class="btn primary block" id="locateApply">' +
        esc(t("locateApply")) + "</button></div></div>";
  }
  function roleHTML() {
    var brand = $(".brand-logo");
    var logoSrc = brand ? brand.getAttribute("src") : "";
    var loc = state.locate;
    return '<section class="view role-screen">' +
      (logoSrc ? '<img class="role-logo" src="' + esc(logoSrc) + '" alt="TrustFix" />' : "") +
      "<h1>TrustFix</h1>" +
      '<p class="muted">' + esc(t("slogan")) + "</p>" +
      '<p class="muted">' + esc(t("chooseRole")) + "</p>" +
      (state.adminDenied ? '<div class="card locate-card"><p class="error">' + esc(t("adminDenied")) + "</p></div>" : "") +
      '<div class="role-btns">' +
        '<button type="button" class="role-btn dark" id="roleAdmin">' + esc(t("roleAdmin")) + "</button>" +
        '<button type="button" class="role-btn" id="roleCustomer">' + esc(t("roleCustomer")) + "</button>" +
        '<button type="button" class="role-btn amber" id="roleTechnician">' + esc(t("roleTechnician")) + "</button>" +
        '<button type="button" class="role-btn locate" id="locateBtn"' +
          (loc.status === "locating" ? " disabled" : "") + ">" +
          esc(loc.status === "locating" ? t("locating") : t("locateMe")) + "</button>" +
      "</div>" +
      '<p class="muted" style="max-width:560px;margin:12px auto 0">' + esc(t("locateNote")) + "</p>" +
      locateCardHTML() + "</section>";
  }
  function openAdmin() {
    state.adminDenied = false;
    if (!state.me) {
      return Promise.resolve(signIn()).then(function () {
        if (state.me) return openAdmin();
        state.adminDenied = true; render();
      });
    }
    toast(t("adminChecking"));
    /* Server-side UID guard: the API decides from the signed-in Pi UID and
       staff permissions. A click or any client value grants nothing. */
    return api("/api/admin?action=dashboard").then(function (d) {
      state.adminCache.dashboard = { data: d };
      go("admin");
    }).catch(function (e) {
      state.adminCache = {};
      if (e && (e.status === 403 || e.status === 401)) {
        state.adminDenied = true; render(); toast(t("adminDenied"), true);
      } else toast((e && e.message) || t("errorGeneric"), true);
    });
  }
  function locateMe() {
    if (!navigator.geolocation) {
      state.locate = { status: "unavailable", lat: null, lon: null, country: "", city: "", district: "", msg: t("locateUnavailable") };
      render(); return;
    }
    state.locate.status = "locating"; state.locate.msg = ""; render();
    navigator.geolocation.getCurrentPosition(function (pos) {
      var lat = pos.coords.latitude, lon = pos.coords.longitude;
      state.locate = { status: "coords", lat: lat, lon: lon, country: "", city: "", district: "", msg: t("locateCoordsOnly") };
      render();
      fetch("https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=" +
        encodeURIComponent(lat) + "&longitude=" + encodeURIComponent(lon) + "&localityLanguage=en")
        .then(function (r) { if (!r.ok) throw new Error("reverse"); return r.json(); })
        .then(function (j) {
          var city = j.city || j.locality || "";
          state.locate.country = j.countryName || "";
          state.locate.city = city;
          state.locate.district = (j.locality && j.locality !== city) ? j.locality : "";
          if (state.locate.country || city) { state.locate.status = "ok"; state.locate.msg = ""; }
          if (state.view === "home" || state.view === "customer") render();
        }).catch(function () { /* coordinates + manual edit stay visible */ });
    }, function () {
      state.locate = { status: "denied", lat: null, lon: null, country: "", city: "", district: "", msg: t("locateDenied") };
      render();
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }
  function applyLocate() {
    var country = ($("#locCountry") || {}).value || "";
    var city = ($("#locCity") || {}).value || "";
    var district = ($("#locDistrict") || {}).value || "";
    country = country.trim(); city = city.trim(); district = district.trim();
    state.locate.country = country; state.locate.city = city; state.locate.district = district;
    var match = state.countries.filter(function (c) {
      return c.value.toLowerCase() === country.toLowerCase() || c.label.toLowerCase() === country.toLowerCase();
    })[0];
    state.filters.country = match ? match.value : "";
    state.filters.city = "";
    state.filters.area = district;
    var done = function () {
      if (city && state.cities.some(function (c) { return c.toLowerCase() === city.toLowerCase(); }))
        state.filters.city = state.cities.filter(function (c) { return c.toLowerCase() === city.toLowerCase(); })[0];
      else if (city && !state.filters.area) state.filters.area = city;
      else if (city && state.filters.city === "" && district && city.toLowerCase() !== district.toLowerCase())
        state.filters.area = district;
      saveFilters(); go("customer"); loadTechs();
    };
    if (state.filters.country) loadCities(state.filters.country).then(done);
    else { state.cities = []; done(); }
  }
  function bindRole() {
    $("#roleCustomer").addEventListener("click", function () { go("customer"); loadTechs(); });
    $("#roleTechnician").addEventListener("click", function () { go("tech"); });
    $("#roleAdmin").addEventListener("click", openAdmin);
    $("#locateBtn").addEventListener("click", locateMe);
    var apply = $("#locateApply"); if (apply) apply.addEventListener("click", applyLocate);
  }

  /* ---------- customer page / finder ---------- */
  function districtOptions() {
    var seen = {}, out = [];
    state.techs.forEach(function (x) {
      [x.area].concat(x.service_areas || []).forEach(function (a) {
        if (a && !seen[a]) { seen[a] = 1; out.push(a); }
      });
    });
    return out.sort().map(function (a) { return '<option value="' + esc(a) + '"></option>'; }).join("");
  }

  /* ---------- compare technicians (phase 3) ---------- */
  function compareTechs() {
    return state.compare.map(function (id) {
      return state.techs.filter(function (x) { return String(pick(x, "id")) === String(id); })[0] ||
        state.compareData[id];
    }).filter(Boolean);
  }
  function earliestTxt(tech) {
    if (tech.schedule_paused) return t("schedulePaused");
    return pick(tech, "next_available_at")
      ? new Date(tech.next_available_at).toLocaleString(state.lang) : t("noEarliest");
  }
  function compareHTML() {
    var list = compareTechs();
    if (!list.length) return "";
    var rows = [
      [t("trade"), function (x) {
        var extra = (x.extra_trades || []).map(function (s) { return tradeLabel(s); });
        return esc(tradeLabel(pick(x, "trade"))) + (extra.length ? "<br>" + esc(extra.join(" · ")) : ""); }],
      [t("city") + " / " + t("district"), function (x) {
        var areas = [x.area].concat(x.service_areas || []).filter(Boolean);
        return esc([x.city, x.country].filter(Boolean).join(", ")) +
          (areas.length ? "<br>" + esc(areas.join(" · ")) : ""); }],
      [t("rate"), function (x) { return esc(fmtPi(pick(x, "rate_pi_per_hour"))) + " " + esc(t("perHour")); }],
      ["★", function (x) {
        var avg = pick(x, "average_rating"), c = num(pick(x, "ratings_count"), 0);
        return avg !== undefined && avg !== null && c > 0
          ? esc(Number(avg).toFixed(1)) + " (" + esc(c) + ")" : esc(t("noRatings")); }],
      [t("yearsExp"), function (x) { return esc(pick(x, "years_experience") == null ? "—" : x.years_experience); }],
      [t("earliestVisit"), function (x) { return esc(earliestTxt(x)); }],
      [t("completedJobs"), function (x) { return esc(num(pick(x, "completed_jobs"), 0)); }]
    ];
    return '<div class="card compare-wrap"><h3>' + esc(t("compareTitle")) + " (" + list.length + "/3)</h3>" +
      '<p class="muted">' + esc(t("compareHint")) + "</p>" +
      (list.length >= 2
        ? '<table class="compare-table"><thead><tr><th></th>' + list.map(function (x) {
            return "<th>" + esc(pick(x, "display_name", "full_name", "name", "username") || "—") +
              '<br><button type="button" class="btn primary" data-book="' + esc(pick(x, "id")) + '">' +
              esc(t("book")) + "</button></th>"; }).join("") + "</tr></thead><tbody>" +
          rows.map(function (r) {
            return "<tr><th>" + esc(r[0]) + "</th>" +
              list.map(function (x) { return "<td>" + r[1](x) + "</td>"; }).join("") + "</tr>";
          }).join("") + "</tbody></table>"
        : "") +
      '<div class="actions">' + list.map(function (x) {
          return '<button type="button" class="btn ghost" data-compare-remove="' + esc(pick(x, "id")) + '">' +
            esc(pick(x, "display_name", "full_name", "name", "username") || "") + " ✕ " +
            esc(t("compareRemove")) + "</button>"; }).join("") +
        '<button type="button" class="btn ghost" id="compareClear">' + esc(t("compareClear")) + "</button></div></div>";
  }

  /* ---------- weekly work schedule editor (phase 4) ---------- */
  function scheduleOf(mt) {
    return (mt && mt.availability && mt.availability.schedule) || null;
  }
  function dowLabel(dow) {
    return new Date(Date.UTC(2023, 0, 1 + dow)).toLocaleDateString(state.lang, { weekday: "long", timeZone: "UTC" });
  }
  function scheduleHTML(mt) {
    var sch = scheduleOf(mt) || { paused: false, weekly: {}, vacations: [] };
    var rows = [0, 1, 2, 3, 4, 5, 6].map(function (dow) {
      var day = sch.weekly[String(dow)] || {};
      var sh = day.shifts || [], br = (day.breaks || [])[0] || {};
      function time(id, val) {
        return '<input class="in" type="time" id="sch' + id + dow + '" value="' + esc(val || "") + '" />';
      }
      return '<div class="sched-row"><span class="dow">' + esc(dowLabel(dow)) + "</span>" +
        '<label class="check"><input type="checkbox" id="schOff' + dow + '"' + (day.off ? " checked" : "") +
          " /><span>" + esc(t("dayOff")) + "</span></label>" +
        "<div><label class=\"f\">" + esc(t("shift1")) + "</label>" + time("S1a", sh[0] && sh[0].start) + time("S1b", sh[0] && sh[0].end) + "</div>" +
        "<div><label class=\"f\">" + esc(t("shift2")) + "</label>" + time("S2a", sh[1] && sh[1].start) + time("S2b", sh[1] && sh[1].end) + "</div>" +
        "<div><label class=\"f\">" + esc(t("breakTime")) + "</label>" + time("Bra", br.start) + time("Brb", br.end) + "</div></div>";
    }).join("");
    var vac = (sch.vacations || []).map(function (v) { return v.from + " " + v.to; }).join("\n");
    return '<h3 style="margin-top:20px">' + esc(t("workSchedule")) + "</h3>" +
      '<p class="muted">' + esc(t("scheduleHint")) + "</p>" + rows +
      '<label class="f" for="schVac">' + esc(t("vacations")) + "</label>" +
      '<textarea class="in" id="schVac" rows="2" placeholder="' + esc(t("vacationsPh")) + '">' + esc(vac) + "</textarea>" +
      '<label class="check"><input type="checkbox" id="schPaused"' + (sch.paused ? " checked" : "") +
        " /><span>" + esc(t("pauseBookings")) + "</span></label>" +
      '<p class="error" id="schErr"></p>' +
      '<div class="actions"><button type="button" class="btn primary" id="saveSchedule">' +
      esc(t("saveSchedule")) + "</button></div>";
  }
  function readSchedule() {
    var weekly = {}, bad = false;
    [0, 1, 2, 3, 4, 5, 6].forEach(function (dow) {
      if ($("#schOff" + dow).checked) { weekly[String(dow)] = { off: true }; return; }
      var shifts = [];
      [["S1a", "S1b"], ["S2a", "S2b"]].forEach(function (pair) {
        var a = $("#sch" + pair[0] + dow).value, b = $("#sch" + pair[1] + dow).value;
        if (!a && !b) return;
        if (!a || !b || b <= a) { bad = true; return; }
        shifts.push({ start: a, end: b });
      });
      if (!shifts.length) { weekly[String(dow)] = { off: true }; return; }
      var breaks = [], ba = $("#schBra" + dow).value, bb = $("#schBrb" + dow).value;
      if (ba || bb) {
        if (!ba || !bb || bb <= ba) bad = true; else breaks.push({ start: ba, end: bb });
      }
      weekly[String(dow)] = { shifts: shifts, breaks: breaks };
    });
    var vacations = [];
    $("#schVac").value.split("\n").map(function (x) { return x.trim(); }).filter(Boolean)
      .forEach(function (line) {
        var p = line.split(/\s+/);
        if (p.length !== 2 || !/^\d{4}-\d{2}-\d{2}$/.test(p[0]) ||
            !/^\d{4}-\d{2}-\d{2}$/.test(p[1]) || p[1] < p[0]) bad = true;
        else vacations.push({ from: p[0], to: p[1] });
      });
    if (bad) return null;
    return { paused: $("#schPaused").checked, weekly: weekly, vacations: vacations };
  }
  function profileExtrasBody(mt) {
    return { facebook_url: mt.facebook_url || "", telegram_url: mt.telegram_url || "",
      extra_trades: mt.extra_trades || [], service_areas: mt.service_areas || [] };
  }

  function customerHTML() {
    var s = state.settings;
    var countryOpts = '<option value="">' + esc(t("allCountries")) + "</option>" +
      state.countries.map(function (c) {
        return '<option value="' + esc(c.value) + '"' +
          (state.filters.country === c.value ? " selected" : "") + ">" + esc(c.label) + "</option>";
      }).join("");
    var cityOpts = '<option value="">' + esc(t("allCities")) + "</option>" +
      state.cities.map(function (c) {
        return '<option value="' + esc(c) + '"' +
          (state.filters.city === c ? " selected" : "") + ">" + esc(c) + "</option>";
      }).join("");
    var tradeOpts = tradeOptions(state.filters.trade, t("allTrades"));

    return '<section class="view customer-view">' +
      "<h1>" + esc(t("roleCustomer")) + "</h1>" +
      '<p class="lede">' + esc(t("finderTitle")) + "</p>" +
      '<div class="actions">' +
        '<button type="button" class="btn primary" id="locateBtn"' +
          (state.locate.status === "locating" ? " disabled" : "") + ">" +
          esc(state.locate.status === "locating" ? t("locating") : t("locateMe")) + "</button>" +
        '<button type="button" class="btn ghost" id="customerBookings">' +
          esc(t("navBookings")) + "</button></div>" +
      '<div class="feats"><span class="pill">' +
        esc(s.guaranteeDays + "d · " + t("guaranteeFact").split(";")[0]) + "</span>" +
        '<span class="pill amber">' + esc(t("commissionFact")) + "</span>" +
        '<span class="pill">' + esc(t("autoReleaseFact")) + "</span></div>" +
      '<p class="muted">' + esc(t("locateNote")) + "</p>" +
      locateCardHTML() +
      '<h2 id="finderTitle">' + esc(t("finderTitle")) + "</h2>" +
      '<form id="finderForm" class="card"><div class="finder">' +
        '<div><label class="f" for="fCountry">' + esc(t("country")) + '</label>' +
          '<select class="in" id="fCountry">' + countryOpts + "</select></div>" +
        '<div><label class="f" for="fCity">' + esc(t("city")) + '</label>' +
          '<select class="in" id="fCity">' + cityOpts + "</select></div>" +
        '<div><label class="f" for="fTrade">' + esc(t("trade")) + '</label>' + tradeSearchBox("fTrade") +
          '<select class="in" id="fTrade">' + tradeOpts + "</select></div>" +
        '<div><label class="f" for="fArea">' + esc(t("district")) + '</label>' +
          '<input class="in" id="fArea" list="districtList" placeholder="' + esc(t("areaPh")) +
          '" value="' + esc(state.filters.area) + '" />' +
          '<datalist id="districtList">' + districtOptions() + "</datalist></div>" +
        '<div><label class="f" for="fMinRate">' + esc(t("minRate")) + '</label>' +
          '<input class="in" id="fMinRate" type="number" min="0" step="0.1" value="' + esc(state.filters.minRate) + '" /></div>' +
        '<div><label class="f" for="fMaxRate">' + esc(t("maxRate")) + '</label>' +
          '<input class="in" id="fMaxRate" type="number" min="0" step="0.1" value="' + esc(state.filters.maxRate) + '" /></div>' +
        '<div><label class="f" for="fMinRating">' + esc(t("minRating")) + '</label>' +
          '<select class="in" id="fMinRating">' +
          [["","anyRating"],["3","3 ★"],["4","4 ★"],["4.5","4.5 ★"]].map(function (o) {
            return '<option value="' + o[0] + '"' + (state.filters.minRating === o[0] ? " selected" : "") +
              ">" + esc(o[0] ? o[1] : t(o[1])) + "</option>"; }).join("") + "</select></div>" +
        '<div><label class="f" for="fMinYears">' + esc(t("minYears")) + '</label>' +
          '<input class="in" id="fMinYears" type="number" min="0" max="80" step="1" value="' + esc(state.filters.minYears) + '" /></div>' +
        '<div><label class="f" for="fAvail">' + esc(t("availWithin")) + '</label>' +
          '<select class="in" id="fAvail">' +
          [["","availAny"],["1","avail1"],["3","avail3"],["7","avail7"]].map(function (o) {
            return '<option value="' + o[0] + '"' + (state.filters.availWithin === o[0] ? " selected" : "") +
              ">" + esc(t(o[1])) + "</option>"; }).join("") + "</select></div>" +
        '<div><label class="f" for="fSort">' + esc(t("sortBy")) + '</label>' +
          '<select class="in" id="fSort">' +
          [["earliest","sortEarliest"],["rating","sortRating"],["price","sortPrice"],["jobs","sortJobs"]]
            .map(function(o){return '<option value="'+o[0]+'"'+(state.filters.sort===o[0]?" selected":"")+">"+esc(t(o[1]))+"</option>";}).join("") +
          "</select></div>" +
        '<div><label class="f" for="fQ">' + esc(t("search")) + '</label>' +
          '<input class="in" id="fQ" type="search" placeholder="' + esc(t("searchPh")) +
          '" value="' + esc(state.filters.q) + '" /></div>' +
        '<button type="submit" class="btn primary">' + esc(t("search")) + "</button>" +
        '<button type="button" class="btn ghost" id="clearFilters">' + esc(t("clearFilters")) + "</button>" +
      "</div></form>" +
      '<div id="techResults" style="margin-top:16px">' + techResultsHTML() + "</div>" +
    "</section>";
  }
  function techResultsHTML() {
    if (state.techsLoading) return '<div class="card empty"><span class="spinner"></span> ' + esc(t("loading")) + "</div>";
    if (state.techsError) return '<div class="card empty"><p class="error">' + esc(state.techsError) +
      '</p><button type="button" class="btn" id="techRetry">' + esc(t("retry")) + "</button></div>";
    if (!state.techs.length) {
      return '<div class="card empty"><img src="assets/trustfix-icon.svg" alt="" />' +
        "<h3>" + esc(t("noTechs")) + '</h3><p class="muted">' + esc(t("noTechsHint")) + "</p>" +
        '<button type="button" class="btn amber" id="emptyBecomeTech">' + esc(t("becomeTech")) + "</button>" +
        ((state.filters.country || state.filters.city || state.filters.trade || state.filters.q || state.filters.area)
          ? ' <button type="button" class="btn ghost" id="emptyClearFilters">' + esc(t("clearFilters")) + "</button>" : "") +
        "</div>";
    }
    return compareHTML() +
      '<p class="muted">' + esc(state.techs.length) + " " + esc(t("resultsCount")) + "</p>" +
      '<div class="grid grid-2">' + state.techs.map(techCardHTML).join("") + "</div>";
  }
  function techCardHTML(tech) {
    var name = pick(tech, "display_name", "full_name", "name", "username") || "—";
    var rate = pick(tech, "rate_pi_per_hour", "rate_pi", "hourly_rate_pi");
    var avg = pick(tech, "average_rating", "rating_average", "avg_rating");
    var count = num(pick(tech, "ratings_count", "rating_count", "reviews_count"), 0);
    var jobs = num(pick(tech, "completed_jobs", "jobs_completed"), 0);
    var years = pick(tech, "years_experience", "experience_years");
    var ratingHTML = (avg !== undefined && count > 0)
      ? '<span class="stars">★ ' + esc(Number(avg).toFixed(1)) + "</span> " +
        '<span class="muted">(' + esc(count) + " " + esc(t("ratingsCount")) + ")</span>"
      : '<span class="pill amber">' + esc(t("noRatings")) + "</span>";
    var id = pick(tech, "id", "technician_id", "user_uid", "uid");
    var photo = pick(tech, "photo_url");
    var avatar = photo ? '<img class="avatar" src="' + esc(photo) + '" alt="" style="object-fit:cover" />'
      : '<div class="avatar" aria-hidden="true">' + esc(String(name).trim().charAt(0).toUpperCase() || "?") + "</div>";
    return '<article class="card tech">' + avatar +
      '<div class="meta"><h3>' + esc(name) + ' <span class="pill">' + esc(t("verified")) + "</span></h3>" +
      '<div class="muted">' + esc(tradeLabel(pick(tech, "trade", "trade_id"), pick(tech, "trade_name"))) +
        (pick(tech, "area") ? " · " + esc(tech.area) : "") +
        (pick(tech, "city") ? " · " + esc(tech.city) : "") +
        (pick(tech, "country") ? ", " + esc(tech.country) : "") + "</div>" +
      '<div class="muted">' + esc(t("earliestVisit")) + ": <b>" + esc(earliestTxt(tech)) + "</b>" +
        (pick(tech,"availability_note") ? " · " + esc(tech.availability_note) : "") + "</div>" +
      ((tech.extra_trades || []).length ? '<div class="muted">' + esc(t("extraTrades")) + ": " +
        esc(tech.extra_trades.map(function (x) { return tradeLabel(x); }).join(" · ")) + "</div>" : "") +
      ((tech.service_areas || []).length ? '<div class="muted">' + esc(t("serviceAreas")) + ": " +
        esc(tech.service_areas.join(" · ")) + "</div>" : "") +
      ((tech.facebook_url || tech.telegram_url) ? '<div class="muted">' +
        (tech.facebook_url ? '<a href="' + esc(tech.facebook_url) + '" target="_blank" rel="noopener">Facebook</a>' : "") +
        (tech.facebook_url && tech.telegram_url ? " · " : "") +
        (tech.telegram_url ? '<a href="' + esc(tech.telegram_url) + '" target="_blank" rel="noopener">Telegram</a>' : "") +
        "</div>" : "") +
      (pick(tech, "contact_phone") ? '<div class="muted">' + esc(t("contact")) + ': <a href="tel:' +
        esc(tech.contact_phone) + '">' + esc(tech.contact_phone) + "</a></div>" : "") +
      (pick(tech, "contact_email") ? '<div class="muted">' + esc(t("email")) + ': <a href="mailto:' +
        esc(tech.contact_email) + '">' + esc(tech.contact_email) + "</a></div>" : "") +
      "<div>" + ratingHTML + "</div>" +
      '<div class="muted">' + esc(jobs) + " " + esc(t("completedJobs")) +
        (years !== undefined ? " · " + esc(years) + " " + esc(t("yearsExp")) : "") + "</div>" +
      (pick(tech, "bio") ? '<p class="muted">' + esc(tech.bio) + "</p>" : "") +
      '<div class="actions"><span class="price">' + esc(fmtPi(rate)) +
        " <small>" + esc(t("perHour").replace("Pi ", "")) + "</small></span>" +
        '<button type="button" class="btn" data-details="' + esc(id) + '">' + esc(t("viewProfile")) + "</button>" +
        '<button type="button" class="btn ghost" data-compare="' + esc(id) + '" aria-pressed="' +
          (state.compare.indexOf(String(id)) >= 0) + '">' + esc(t("compare")) +
          (state.compare.indexOf(String(id)) >= 0 ? " ✓" : "") + "</button>" +
        '<button type="button" class="btn primary" data-book="' + esc(id) + '">' + esc(t("bookTech")) + "</button></div>" +
      "</div></article>";
  }
  function loadTechs() {
    state.techsLoading = true; state.techsError = "";
    var box = $("#techResults");
    if (box) box.innerHTML = techResultsHTML();
    var f = state.filters;
    var qs = [];
    if (f.country) qs.push("country=" + encodeURIComponent(f.country));
    if (f.city) qs.push("city=" + encodeURIComponent(f.city));
    if (f.trade) qs.push("trade=" + encodeURIComponent(f.trade));
    if (f.q) qs.push("q=" + encodeURIComponent(f.q));
    if (f.area) qs.push("area=" + encodeURIComponent(f.area));
    if (f.sort) qs.push("sort=" + encodeURIComponent(f.sort));
    if (f.minRate) qs.push("min_rate=" + encodeURIComponent(f.minRate));
    if (f.maxRate) qs.push("max_rate=" + encodeURIComponent(f.maxRate));
    if (f.minRating) qs.push("min_rating=" + encodeURIComponent(f.minRating));
    if (f.minYears) qs.push("min_years=" + encodeURIComponent(f.minYears));
    if (f.availWithin) qs.push("available_within_days=" + encodeURIComponent(f.availWithin));
    return api("/api/technicians?action=list" + (qs.length ? "&" + qs.join("&") : ""))
      .then(function (d) { state.techs = asArray(d, ["technicians"]); })
      .catch(function (e) { state.techs = []; state.techsError = e.message || t("errorGeneric"); })
      .then(function () {
        state.techsLoading = false;
        var b = $("#techResults");
        if (b && state.view === "customer") { b.innerHTML = techResultsHTML(); bindTechResults(); }
      });
  }
  function openTechDetails(tech) {
    var id = pick(tech, "id", "technician_id");
    var name = pick(tech, "display_name", "full_name", "name", "username") || "";
    openModal(name, '<div class="empty"><span class="spinner"></span> ' + esc(t("loading")) + "</div>");
    Promise.all([
      api("/api/technicians?action=get&id=" + encodeURIComponent(id)).catch(function(){ return { technician: tech }; }),
      api("/api/ratings?action=for-technician&id=" + encodeURIComponent(id)).catch(function(){ return { ratings: [] }; }),
      api("/api/technicians?action=availability&id=" + encodeURIComponent(id)).catch(function(){ return null; })
    ]).then(function (res) {
      var d = (res[0] && res[0].technician) || tech;
      var ratings = asArray(res[1], ["ratings"]);
      var avg = pick(d, "average_rating"), count = num(pick(d,"ratings_count"), ratings.length);
      var photo = pick(d, "photo_url");
      var places = [pick(d,"country"), pick(d,"city"), pick(d,"area")]
        .concat(d.service_areas || []).filter(Boolean);
      openModal(name,
        (photo ? '<img src="' + esc(photo) + '" alt="" style="width:120px;height:120px;object-fit:cover;border-radius:16px" />'
          : '<div class="avatar" aria-hidden="true">' + esc(String(name).trim().charAt(0).toUpperCase() || "?") + "</div>") +
        "<h3>" + esc(name) + (pick(d,"verification_status") === "verified"
          ? ' <span class="pill">' + esc(t("verified")) + "</span>" : "") + "</h3>" +
        '<div class="muted">' + esc(tradeLabel(pick(d,"trade"), pick(d,"trade_name"))) +
          (pick(d,"area") ? " · " + esc(d.area) : "") + (pick(d,"city") ? " · " + esc(d.city) : "") +
          (pick(d,"country") ? ", " + esc(d.country) : "") + "</div>" +
        '<div class="kv"><span>' + esc(t("verificationStatus")) + "</span><b>" +
          esc(statusLabel(pick(d,"verification_status") || "pending")) + "</b></div>" +
        (pick(d,"pi_uid","user_uid") ? '<div class="kv"><span>' + esc(t("piUid")) + "</span><b>" +
          esc(pick(d,"pi_uid","user_uid")) + "</b></div>" : "") +
        ((d.extra_trades || []).length ? '<div class="kv"><span>' + esc(t("extraTrades")) + "</span><b>" +
          esc(d.extra_trades.map(function (x) { return tradeLabel(x); }).join(" · ")) + "</b></div>" : "") +
        '<div class="kv"><span>' + esc(t("yearsExp")) + "</span><b>" +
          esc(pick(d,"years_experience") == null ? "—" : d.years_experience) + "</b></div>" +
        (pick(d,"bio") ? '<div class="kv"><span>' + esc(t("bio")) + "</span><b>" + esc(d.bio) + "</b></div>" : "") +
        (pick(d,"contact_email") ? '<div class="kv"><span>' + esc(t("email")) + '</span><b><a href="mailto:' +
          esc(d.contact_email) + '">' + esc(d.contact_email) + "</a></b></div>" : "") +
        '<div class="kv"><span>' + esc(t("mobileNumber")) + "</span><b>" +
          (pick(d,"contact_phone") ? '<a href="tel:' + esc(d.contact_phone) + '">' + esc(d.contact_phone) + "</a>" : "—") + "</b></div>" +
        (d.facebook_url ? '<div class="kv"><span>Facebook</span><b><a href="' + esc(d.facebook_url) +
          '" target="_blank" rel="noopener">' + esc(d.facebook_url) + "</a></b></div>" : "") +
        (d.telegram_url ? '<div class="kv"><span>Telegram</span><b><a href="' + esc(d.telegram_url) +
          '" target="_blank" rel="noopener">' + esc(d.telegram_url) + "</a></b></div>" : "") +
        '<div class="kv"><span>' + esc(t("servicePlaces")) + "</span><b>" +
          esc(places.length ? places.join(" · ") : "—") + "</b></div>" +
        '<div class="kv"><span>' + esc(t("rate")) + "</span><b>" + esc(fmtPi(pick(d,"rate_pi_per_hour"))) + " " + esc(t("perHour")) + "</b></div>" +
        '<div class="kv"><span>' + esc(t("earliestVisit")) + "</span><b>" +
          (pick(d,"next_available_at") ? esc(new Date(d.next_available_at).toLocaleString(state.lang)) : "—") + "</b></div>" +
        (pick(d,"availability_note") ? '<p class="muted">' + esc(d.availability_note) + "</p>" : "") +
        '<div class="kv"><span>★</span><b>' + (avg !== undefined && count ? esc(Number(avg).toFixed(1)) + " (" + esc(count) + ")" : esc(t("noRatings"))) + "</b></div>" +
        '<div class="kv"><span>' + esc(t("completedJobs")) + "</span><b>" + esc(num(pick(d,"completed_jobs"),0)) + "</b></div>" +
        (pick(d,"verification_status") === "verified" ? "<h3>" + esc(t("verifiedChecksTitle")) + '</h3><p class="muted">' + esc(t("verifiedChecks")) + "</p>" : "") +
        "<h3>" + esc(t("calTitle")) + "</h3><p class=\"muted\">" + esc(t("calCustomerHint")) + "</p>" +
        '<div class="cal" id="detailCal">' +
          (res[2] ? calCustomerHTML(res[2].availability, res[2].booked, null)
                  : calCustomerHTML(d.availability, [], null)) + "</div>" +
        "<h3>" + esc(t("customerReports")) + "</h3>" +
        (ratings.length ? ratings.map(function(r){
            return '<div class="card" style="margin:8px 0"><span class="stars">★ ' + esc(r.stars) + "</span> " +
              '<span class="muted">@' + esc(r.rater_username || "") + " · " +
              esc(r.created_at ? new Date(r.created_at).toLocaleDateString(state.lang) : "") + "</span>" +
              (r.comment ? "<p>" + esc(r.comment) + "</p>" : "") + "</div>";
          }).join("") : '<p class="muted">' + esc(t("noRatings")) + "</p>") +
        '<div class="actions"><button type="button" class="btn primary" id="detailBook">' + esc(t("bookTech")) + "</button></div>");
      var bb = $("#detailBook");
      if (bb) bb.addEventListener("click", function(){ openBooking(d); });
      $$("#detailCal [data-slot-iso]").forEach(function (b) {
        b.addEventListener("click", function () { openBooking(d, b.getAttribute("data-slot-iso")); });
      });
    });
  }
  function bindTechResults() {
    $$("[data-details]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-details");
        var tech = state.techs.filter(function (x) { return String(pick(x,"id")) === String(id); })[0];
        if (tech) openTechDetails(tech);
      });
    });
    $$("[data-book]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-book");
        var tech = state.techs.filter(function (x) {
          return String(pick(x, "id", "technician_id", "user_uid", "uid")) === String(id);
        })[0];
        if (tech) openBooking(tech);
      });
    });
    $$("[data-compare]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = String(b.getAttribute("data-compare")), ix = state.compare.indexOf(id);
        if (ix >= 0) { state.compare.splice(ix, 1); delete state.compareData[id]; }
        else if (state.compare.length >= 3) { toast(t("compareMax"), true); return; }
        else { state.compare.push(id);
          state.compareData[id] = state.techs.filter(function (x) {
            return String(pick(x, "id")) === id; })[0]; }
        var box = $("#techResults");
        if (box) { box.innerHTML = techResultsHTML(); bindTechResults(); }
      });
    });
    $$("[data-compare-remove]").forEach(function (b) {
      b.addEventListener("click", function () {
        var rid = String(b.getAttribute("data-compare-remove"));
        var ix = state.compare.indexOf(rid);
        if (ix >= 0) { state.compare.splice(ix, 1); delete state.compareData[rid]; }
        var box = $("#techResults");
        if (box) { box.innerHTML = techResultsHTML(); bindTechResults(); }
      });
    });
    var cc = $("#compareClear");
    if (cc) cc.addEventListener("click", function () {
      state.compare = []; state.compareData = {};
      var box = $("#techResults");
      if (box) { box.innerHTML = techResultsHTML(); bindTechResults(); }
    });
    var r = $("#techRetry"); if (r) r.addEventListener("click", loadTechs);
    var e = $("#emptyBecomeTech"); if (e) e.addEventListener("click", function () { go("tech"); });
    var ec = $("#emptyClearFilters");
    if (ec) ec.addEventListener("click", function () {
      state.filters = { country: "", city: "", trade: "", q: "", area: "", sort: "earliest", minRate: "", maxRate: "", minRating: "", minYears: "", availWithin: "" };
      state.cities = []; saveFilters(); render(); loadTechs();
    });
  }
  function bindCustomer() {
    bindTechResults();
    $("#locateBtn").addEventListener("click", locateMe);
    var la = $("#locateApply"); if (la) la.addEventListener("click", applyLocate);
    $("#customerBookings").addEventListener("click", function () { go("bookings"); });
    $("#fCountry").addEventListener("change", function (ev) {
      state.filters.country = ev.target.value;
      state.filters.city = "";
      saveFilters(); loadCities(state.filters.country).then(function () { render(); loadTechs(); });
    });
    $("#fCity").addEventListener("change", function (ev) {
      state.filters.city = ev.target.value; saveFilters(); loadTechs();
    });
    $("#fTrade").addEventListener("change", function (ev) {
      state.filters.trade = ev.target.value; saveFilters(); loadTechs();
    });
    $("#fSort").addEventListener("change", function (ev) {
      state.filters.sort = ev.target.value; saveFilters(); loadTechs();
    });
    var cf = $("#clearFilters");
    if (cf) cf.addEventListener("click", function () {
      state.filters = { country: "", city: "", trade: "", q: "", area: "", sort: "earliest", minRate: "", maxRate: "", minRating: "", minYears: "", availWithin: "" };
      state.cities = []; saveFilters(); render(); loadTechs();
    });
    $("#finderForm").addEventListener("submit", function (ev) {
      ev.preventDefault();
      state.filters.q = $("#fQ").value.trim();
      state.filters.area = $("#fArea").value.trim();
      state.filters.minRate = $("#fMinRate").value.trim();
      state.filters.maxRate = $("#fMaxRate").value.trim();
      state.filters.minRating = $("#fMinRating").value;
      state.filters.minYears = $("#fMinYears").value.trim();
      state.filters.availWithin = $("#fAvail").value;
      saveFilters(); loadTechs();
    });
  }


  /* ---------- availability calendar (shared: technician editor + customer picker) ---------- */
  var CAL_SLOTS = [9, 11, 13, 15, 17, 19], CAL_DAYS = 14;
  function calPad(n) { return (n < 10 ? "0" : "") + n; }
  function calDateStr(d) { return d.getFullYear() + "-" + calPad(d.getMonth() + 1) + "-" + calPad(d.getDate()); }
  function calDefaultAvail() {
    var days = {}, today = new Date();
    for (var i = 0; i < CAL_DAYS; i++) {
      var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      days[calDateStr(d)] = { slots: CAL_SLOTS.slice() };
    }
    return { tz_offset_minutes: -today.getTimezoneOffset(), days: days };
  }
  function calNormalize(avail) {
    if (avail && typeof avail === "object" && (avail.schedule ||
        (avail.days && typeof avail.days === "object" && Object.keys(avail.days).length))) {
      var out = { tz_offset_minutes: num(avail.tz_offset_minutes, -new Date().getTimezoneOffset()),
        days: JSON.parse(JSON.stringify(avail.days || {})) };
      if (avail.schedule) {
        out.schedule = JSON.parse(JSON.stringify(avail.schedule));
        out.days = calMaterialise(out);
      }
      return out;
    }
    return calDefaultAvail();
  }
  /* Weekly schedule -> dated slot days for the next 14 days (picker/editor).
     Dated calendar entries still override their date. */
  function calMaterialise(avail) {
    var sch = avail.schedule, days = {}, today = new Date();
    function hm(v) { var p = String(v || "").split(":"); return Number(p[0]) * 60 + Number(p[1] || 0); }
    for (var i = 0; i < CAL_DAYS; i++) {
      var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      var ds = calDateStr(d), cal = (avail.days || {})[ds];
      if (cal && cal.off) { days[ds] = { off: true }; continue; }
      var rule = !sch.paused && !(sch.vacations || []).some(function (v) { return ds >= v.from && ds <= v.to; })
        ? (sch.weekly || {})[String(d.getDay())] : null;
      if (!rule || rule.off || !(rule.shifts || []).length) { days[ds] = { off: true }; continue; }
      var starts = CAL_SLOTS.filter(function (h) {
        var sMin = h * 60, eMin = sMin + 60;
        var inShift = rule.shifts.some(function (x) { return sMin >= hm(x.start) && eMin <= hm(x.end); });
        var inBreak = (rule.breaks || []).some(function (x) { return sMin < hm(x.end) && hm(x.start) < eMin; });
        return inShift && !inBreak;
      });
      if (cal && cal.slots) starts = starts.filter(function (h) { return cal.slots.indexOf(h) >= 0; });
      days[ds] = starts.length ? { slots: starts } : { off: true };
    }
    return days;
  }
  function calSlotInstant(dateStr, hour, tz) {
    var p = dateStr.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], hour, 0, 0) - tz * 60000);
  }
  function calDayLabel(dateStr) {
    var p = dateStr.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)).toLocaleDateString(state.lang,
      { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  }
  function calLegendHTML() {
    return '<div class="cal-legend"><span><span class="sw free"></span>' + esc(t("calFree")) + "</span>" +
      '<span><span class="sw off"></span>' + esc(t("calBooked")) + " / " + esc(t("calOff")) + "</span>" +
      '<span><span class="sw sel"></span>' + esc(t("calSelected")) + "</span></div>";
  }
  function calEditorInner(avail, booked) {
    var dates = Object.keys(avail.days).sort();
    return calLegendHTML() + '<div class="cal-grid">' + dates.map(function (date) {
      var day = avail.days[date] || {}, off = !!day.off;
      var slots = off ? "" : '<div class="cal-slots">' + CAL_SLOTS.map(function (h) {
        var on = (day.slots || []).indexOf(h) >= 0;
        var isBooked = calIsBooked(booked, calSlotInstant(date, h, avail.tz_offset_minutes));
        return '<button type="button" class="cal-slot' + (on ? " on" : "") + (isBooked ? " booked" : "") +
          '" data-cal-slot="' + date + "|" + h + '" aria-pressed="' + on + '"' + (isBooked ? " disabled" : "") + '>' +
          esc(calSlotInstant(date, h, avail.tz_offset_minutes)
            .toLocaleTimeString(state.lang, { hour: "numeric", minute: "2-digit" })) + "</button>";
      }).join("") + "</div>";
      return '<div class="cal-day' + (off ? " off" : "") + '">' +
        '<button type="button" class="cal-day-head" data-cal-day="' + date + '">' +
        esc(calDayLabel(date)) + '<span class="st">' + esc(off ? t("calBooked") : t("calFree")) +
        "</span></button>" + slots + "</div>";
    }).join("") + "</div>";
  }
  function calEditorHTML(prefix, avail, booked) {
    return '<div class="cal" id="' + prefix + 'Cal">' + calEditorInner(avail, booked) + "</div>" +
      '<input type="hidden" id="' + prefix + 'Avail" value="' + esc(JSON.stringify(avail)) + '" />';
  }
  function bindCalEditor(prefix) {
    var box = $("#" + prefix + "Cal"), hidden = $("#" + prefix + "Avail");
    if (!box || !hidden) return;
    var avail;
    try { avail = calNormalize(JSON.parse(hidden.value)); } catch (e) { avail = calDefaultAvail(); }
    box.addEventListener("click", function (ev) {
      var dayBtn = ev.target.closest("[data-cal-day]");
      var slotBtn = ev.target.closest("[data-cal-slot]");
      if (dayBtn) {
        var date = dayBtn.getAttribute("data-cal-day");
        avail.days[date] = avail.days[date] && avail.days[date].off
          ? { slots: CAL_SLOTS.slice() } : { off: true };
      } else if (slotBtn) {
        var parts = slotBtn.getAttribute("data-cal-slot").split("|");
        var day = avail.days[parts[0]] || { slots: [] }, h = Number(parts[1]);
        var slots = (day.slots || []).slice(), ix = slots.indexOf(h);
        if (ix >= 0) slots.splice(ix, 1); else slots.push(h);
        slots.sort(function (a, b) { return a - b; });
        avail.days[parts[0]] = slots.length ? { slots: slots } : { off: true };
      } else return;
      state.formDirty = true;
      state.calDraft[prefix] = avail;
      hidden.value = JSON.stringify(avail);
      box.innerHTML = calEditorInner(avail, state.calBooked && state.calBooked[prefix]);
    });
  }
  function calIsBooked(booked, instant) {
    return (booked || []).some(function (b) {
      var start = new Date(b.scheduled_at).getTime();
      return instant.getTime() < start + num(b.hours, 1) * 3600000 &&
        start < instant.getTime() + 3600000;
    });
  }
  function calCustomerHTML(avail, booked, selectedIso) {
    avail = calNormalize(avail);
    var now = new Date(), anyFree = false;
    var daysHTML = Object.keys(avail.days).sort().map(function (date) {
      var day = avail.days[date] || {};
      if (day.off || !(day.slots || []).length) {
        if (calSlotInstant(date, 23, avail.tz_offset_minutes) <= now) return "";
        return '<div class="cal-day off"><div class="cal-day-head">' + esc(calDayLabel(date)) +
          '<span class="st">' + esc(t("calBooked")) + "</span></div></div>";
      }
      var slotBtns = day.slots.map(function (h) {
        var at = calSlotInstant(date, h, avail.tz_offset_minutes), iso = at.toISOString();
        var past = at <= now, isBooked = calIsBooked(booked, at);
        if (!past && !isBooked) anyFree = true;
        return '<button type="button" class="cal-slot' + (isBooked ? " booked" : "") +
          (selectedIso === iso ? " sel" : "") + '" data-slot-iso="' + iso + '"' +
          (past || isBooked ? " disabled" : "") + ">" +
          esc(at.toLocaleTimeString(state.lang, { hour: "numeric", minute: "2-digit" })) + "</button>";
      }).join("");
      var hasFree = day.slots.some(function (h) {
        var at = calSlotInstant(date, h, avail.tz_offset_minutes);
        return at > now && !calIsBooked(booked, at);
      });
      if (!hasFree && calSlotInstant(date, 23, avail.tz_offset_minutes) <= now) return "";
      return '<div class="cal-day' + (hasFree ? "" : " off") + '"><div class="cal-day-head">' +
        esc(calDayLabel(date)) + '<span class="st">' + esc(hasFree ? t("calFree") : t("calBooked")) +
        '</span></div><div class="cal-slots">' + slotBtns + "</div></div>";
    }).join("");
    return calLegendHTML() +
      (anyFree ? "" : '<p class="notice">' + esc(t("calNoSlots")) + "</p>") +
      '<div class="cal-grid">' + daysHTML + "</div>" +
      '<p class="muted">' + esc(t("calLocalTime")) + "</p>";
  }

  /* ---------- booking modal ---------- */
  function openBooking(tech, preselectedIso, prefill) {
    if (!state.me) {
      state.pendingBookTech = tech; state.pendingBookPrefill = prefill || null;
      toast(t("signInFirst"), true);
      Promise.resolve(signIn()).then(function () {
        if (state.me && state.pendingBookTech) {
          var pending = state.pendingBookTech, pendingPrefill = state.pendingBookPrefill;
          state.pendingBookTech = null; state.pendingBookPrefill = null;
          openBooking(pending, null, pendingPrefill);
        }
      });
      return;
    }
    var name = pick(tech, "display_name", "full_name", "name", "username") || "";
    var rate = num(pick(tech, "rate_pi_per_hour", "rate_pi", "hourly_rate_pi"), 0);
    var techId = pick(tech, "id", "technician_id", "user_uid", "uid");
    var selectedIso = preselectedIso || null, calLoaded = false;
    var pf = prefill || {};
    var localOnly = !!(window.TF_LOCAL_ONLY || /trustfix4873/.test(location.hostname));
    function field(id, label, val, type, extra) {
      return '<div><label class="f" for="' + id + '">' + esc(t(label)) + '</label>' +
        '<input class="in" id="' + id + '" type="' + (type || "text") + '" value="' +
        esc(val || "") + '" ' + (extra || "") + ' /></div>';
    }
    openModal(t("bookingTitle"),
      '<p class="muted">' + esc(name) + " · " + esc(tradeLabel(pick(tech, "trade"), pick(tech, "trade_name"))) + "</p>" +
      '<form id="bookingForm">' +
      '<label class="f">' + esc(t("calPickSlot")) + '</label>' +
      '<p class="muted">' + esc(t("calCustomerHint")) + "</p>" +
      '<div class="cal" id="bCal"><span class="spinner"></span> ' + esc(t("loading")) + "</div>" +
      '<div class="kv"><span>' + esc(t("calSelected")) + '</span><b id="bSelected">' +
        (selectedIso ? esc(new Date(selectedIso).toLocaleString(state.lang)) : "—") + "</b></div>" +
      '<div><label class="f" for="bHours">' + esc(t("hours")) + '</label>' +
        '<input class="in" id="bHours" type="number" min="0.5" max="24" step="0.5" value="' + esc(pf.hours ? pf.hours : 1) + '" required /></div>' +
      '<label class="f" for="bDesc">' + esc(t("description")) + '</label>' +
        '<textarea class="in" id="bDesc" required maxlength="1000">' + esc(pf.description ? pf.description : "") + "</textarea>" +
      "<h3 style=\"margin-top:18px\">" + esc(t("customerDetails")) + "</h3>" +
      '<div><label class="f" for="bSaved">' + esc(t("savedAddresses")) + '</label>' +
        '<select class="in" id="bSaved"><option value="">' + esc(t("chooseSavedAddress")) + "</option></select>" +
        '<div class="actions"><button type="button" class="btn small ghost" id="bSavedDelete" disabled>' +
          esc(t("deleteSavedAddress")) + "</button></div>" +
        '<p class="muted">' + esc(localOnly ? t("addressesNoteDevice") : t("addressesNoteServer")) + "</p></div>" +
      '<div class="row2">' +
        field("bCustName", "fullName", pf.customer_name || pick(state.me, "full_name", "name") || "", "text", 'required maxlength="120" autocomplete="name"') +
        field("bPhone", "mobileNumber", pf.phone || pick(state.me, "phone") || "", "tel", 'required maxlength="40" autocomplete="tel"') +
        field("bCustCountry", "country", pf.customer_country || state.filters.country || pick(state.me, "country") || pick(tech, "country") || "", "text", 'required maxlength="80"') +
        field("bCustCity", "city", pf.customer_city || state.filters.city || pick(state.me, "city") || pick(tech, "city") || "", "text", 'required maxlength="80"') +
        '<div><label class="f" for="bDistrict">' + esc(t("district")) + '</label>' +
          '<input class="in" id="bDistrict" list="districtList" required maxlength="120" value="' +
          esc(pf.district || state.filters.area || pick(tech, "area") || "") + '" /></div>' +
        field("bBuilding", "buildingNo", pf.building_no || "", "text", 'maxlength="40"') +
        field("bFloorApt", "floorApartment", pf.floor_apartment || "", "text", 'maxlength="80"') +
      "</div>" +
      '<label class="f" for="bAddr">' + esc(t("detailedAddress")) + '</label>' +
        '<input class="in" id="bAddr" required maxlength="300" value="' + esc(pf.address || "") + '" />' +
      '<label class="f" for="bInstructions">' + esc(t("extraInstructions")) + '</label>' +
        '<textarea class="in" id="bInstructions" maxlength="500">' + esc(pf.extra_instructions || "") + "</textarea>" +
      '<label class="f" style="display:flex;gap:8px;align-items:center">' +
        '<input type="checkbox" id="bSaveAddr" /> ' + esc(t("saveThisAddress")) + "</label>" +
      field("bAddrLabel", "addressLabel", "", "text", 'maxlength="60"') +
      "<h3 style=\"margin-top:18px\">" + esc(t("pricePreview")) + "</h3>" +
      '<div class="kv"><span>' + esc(t("rate")) + "</span><b>" + esc(fmtPi(rate)) + "</b></div>" +
      '<div class="kv"><span>' + esc(t("customerFee")) + "</span><b>" + esc(fmtPi(0)) + "</b></div>" +
      (pf.previous_total_pi ? '<div class="kv"><span>' + esc(t("previousTotal")) + "</span><b>" + esc(fmtPi(pf.previous_total_pi)) + "</b></div>" : "") +
      '<div class="kv"><span>' + esc(t("totalHeld")) + '</span><b id="bTotal">' + esc(fmtPi(rate * num(pf.hours, 1))) + "</b></div>" +
      '<p class="muted">' + esc(t("totalFormula")) + "</p>" +
      '<p class="notice" style="margin-top:14px">' + esc(t("bookingNote")) +
        (state.payments.configured ? "" : " " + esc(t("payDisabledNote"))) + "</p>" +
      '<p class="error" id="bErr"></p>' +
      '<div class="actions"><button type="submit" class="btn primary" id="bSubmit">' + esc(t("submitRequest")) + "</button>" +
      '<button type="button" class="btn ghost" id="bCancel">' + esc(t("cancel")) + "</button></div></form>");
    var savedAddrs = [];
    function fillAddress(a) {
      if (!a) return;
      $("#bCustName").value = a.customer_name || "";
      $("#bPhone").value = a.phone || "";
      $("#bCustCountry").value = a.customer_country || "";
      $("#bCustCity").value = a.customer_city || "";
      $("#bDistrict").value = a.district || "";
      $("#bAddr").value = a.address || "";
      $("#bBuilding").value = a.building_no || "";
      $("#bFloorApt").value = a.floor_apartment || "";
      $("#bInstructions").value = a.extra_instructions || "";
      $("#bAddrLabel").value = a.label || "";
    }
    function renderSaved() {
      var sel = $("#bSaved"); if (!sel) return;
      sel.innerHTML = '<option value="">' + esc(t("chooseSavedAddress")) + "</option>" +
        savedAddrs.map(function (a) {
          return '<option value="' + esc(a.id) + '">' +
            esc(a.label || [a.address, a.district, a.customer_city].filter(Boolean).join(" · ")) +
            "</option>";
        }).join("");
      $("#bSavedDelete").disabled = !sel.value;
    }
    api("/api/auth?action=addresses").then(function (d) {
      savedAddrs = asArray(d, ["addresses"]); renderSaved();
    }).catch(function () { savedAddrs = []; renderSaved(); });
    $("#bSaved").addEventListener("change", function (ev) {
      var a = savedAddrs.filter(function (x) { return String(x.id) === ev.target.value; })[0];
      $("#bSavedDelete").disabled = !a;
      if (a) fillAddress(a);
    });
    $("#bSavedDelete").addEventListener("click", function () {
      var id = $("#bSaved").value; if (!id) return;
      api("/api/auth?action=delete-address", { method: "POST", body: { id: id } })
        .then(function () {
          savedAddrs = savedAddrs.filter(function (x) { return String(x.id) !== String(id); });
          renderSaved(); toast(t("addressDeleted"));
        }).catch(function (e) { toast(e.message || t("errorGeneric"), true); });
    });
    api("/api/technicians?action=availability&id=" + encodeURIComponent(techId))
      .then(function (d) {
        calLoaded = true;
        var box = $("#bCal"); if (!box) return;
        box.innerHTML = calCustomerHTML(d.availability, d.booked, selectedIso);
        $$("#bCal [data-slot-iso]").forEach(function (b) {
          b.addEventListener("click", function () {
            selectedIso = b.getAttribute("data-slot-iso");
            $$("#bCal .cal-slot").forEach(function (x) { x.classList.remove("sel"); });
            b.classList.add("sel");
            $("#bSelected").textContent = new Date(selectedIso).toLocaleString(state.lang);
            $("#bErr").textContent = "";
          });
        });
      }).catch(function () {
        var box = $("#bCal"); if (!box) return;
        var min = new Date(Date.now() + 3600000);
        min.setMinutes(min.getMinutes() - min.getTimezoneOffset());
        box.innerHTML = '<label class="f" for="bWhen">' + esc(t("scheduledAt")) + '</label>' +
          '<input class="in" id="bWhen" type="datetime-local" required min="' +
          esc(min.toISOString().slice(0, 16)) + '" />';
      });
    var hoursEl = $("#bHours");
    hoursEl.addEventListener("input", function () {
      $("#bTotal").textContent = fmtPi(rate * num(hoursEl.value, 0));
    });
    $("#bCancel").addEventListener("click", closeModal);
    $("#bookingForm").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var whenIso = selectedIso ||
        ($("#bWhen") && $("#bWhen").value ? new Date($("#bWhen").value).toISOString() : null);
      if (!whenIso) { $("#bErr").textContent = t("calPickSlot"); return; }
      var cust = {
        customer_name: $("#bCustName").value.trim(),
        phone: $("#bPhone").value.trim(),
        customer_country: $("#bCustCountry").value.trim(),
        customer_city: $("#bCustCity").value.trim(),
        district: $("#bDistrict").value.trim(),
        address: $("#bAddr").value.trim(),
        building_no: $("#bBuilding").value.trim(),
        floor_apartment: $("#bFloorApt").value.trim(),
        extra_instructions: $("#bInstructions").value.trim()
      };
      if (!cust.customer_name || !cust.phone || !cust.customer_country ||
          !cust.customer_city || !cust.district || !cust.address) {
        $("#bErr").textContent = t("err_invalid_customer_details"); return;
      }
      var btn = $("#bSubmit"); btn.disabled = true;
      var body = { technician_id: techId,
        previous_booking_id: pf.previous_booking_id ? pf.previous_booking_id : undefined,
        scheduled_at: whenIso, hours: num(hoursEl.value, 1),
        description: $("#bDesc").value.trim() };
      Object.keys(cust).forEach(function (k) { body[k] = cust[k]; });
      api("/api/bookings?action=create", { method: "POST", body: body })
      .then(function () {
        if (!$("#bSaveAddr").checked) return null;
        var saveBody = { label: $("#bAddrLabel").value.trim() };
        Object.keys(cust).forEach(function (k) { saveBody[k] = cust[k]; });
        return api("/api/auth?action=save-address", { method: "POST", body: saveBody })
          .then(function () { toast(t("addressSaved")); })
          .catch(function (e) { toast(e.message || t("errorGeneric"), true); });
      }).then(function () {
        closeModal(); toast(t("bookingSent")); go("bookings"); maybeShowAd();
      }).catch(function (e) {
        btn.disabled = false;
        $("#bErr").textContent = e.message || t("errorGeneric");
      });
    });
  }

  /* ---------- bookings ---------- */
  function bookingRole(b) {
    var r = String(pick(b, "my_role", "role", "viewer_role") || "").toLowerCase();
    if (r === "customer" || r === "technician") return r;
    var uid = myUid();
    if (uid && (String(pick(b, "customer_uid", "customer_id") || "") === String(uid))) return "customer";
    if (uid && (String(pick(b, "tech_uid", "technician_uid") || "") === String(uid))) return "technician";
    if (state.myTech && String(pick(b, "technician_id") || "") ===
        String(pick(state.myTech, "id", "technician_id") || "")) return "technician";
    return "customer";
  }
  function normStatus(b) {
    return String(pick(b, "status") || "").toLowerCase().replace(/[\s-]+/g, "_");
  }
  function timelineHTML(b) {
    var stages = ["requested", "accepted", "paid_held", "in_progress", "work_done", "released"];
    var st = normStatus(b);
    if (st === "paid") st = "paid_held";
    if (st === "completed" || st === "partially_refunded") st = "released";
    if (st === "release_pending" || st === "refund_pending" || st === "disputed") st = "work_done";
    var idx = stages.indexOf(st);
    if (idx < 0) return "";
    return '<div class="stages" aria-label="' + esc(statusLabel(st)) + '">' +
      stages.map(function (s, i) {
        var cls = i < idx ? "done" : (i === idx ? "done now" : "");
        return '<div class="stage ' + cls + '"><span class="dot"></span>' + esc(statusLabel(s)) + "</div>";
      }).join("") + "</div>";
  }
  function bookingActionsHTML(b) {
    var st = normStatus(b), role = bookingRole(b), id = pick(b, "id", "booking_id");
    var out = [];
    function btn(act, label, cls, disabled) {
      return '<button type="button" class="btn small ' + (cls || "") + '" data-bact="' + act +
        '" data-id="' + esc(id) + '"' + (disabled ? " disabled" : "") + ">" + esc(label) + "</button>";
    }
    if (role === "technician" && st === "requested") {
      out.push(btn("accept", t("accept"), "primary"));
      out.push(btn("decline", t("decline"), ""));
    }
    if (role === "customer" && st === "accepted") {
      if (state.payments.configured) out.push(btn("pay", t("payWithPi"), "amber"));
      else out.push(btn("pay", t("payWithPi"), "amber", true) +
        '<span class="muted">' + esc(t("payDisabledNote")) + "</span>");
    }
    if (role === "technician" && st === "accepted")
      out.push('<span class="muted">' + esc(t("waitingPayment")) + "</span>");
    if (role === "technician" && st === "paid_held") {
      out.push(btn("start-work", t("startWork"), "primary"));
      out.push(btn("work-done", t("workDone"), ""));
    }
    if (role === "technician" && st === "in_progress") out.push(btn("work-done", t("workDone"), "primary"));
    if (role === "customer" && st === "work_done") out.push(btn("confirm", t("confirmDone"), "primary"));
    if (["requested", "accepted", "paid_held"].indexOf(st) >= 0) {
      out.push(btn("cancel", t("cancel"), ""));
    }
    if (["released", "partially_refunded"].indexOf(st) >= 0 && !b.my_rating_stars)
      out.push(btn("rate", t("rate"), ""));
    if (["paid_held", "in_progress", "work_done", "release_pending", "released", "partially_refunded"].indexOf(st) >= 0) {
      out.push(btn("dispute", t("openDispute"), ""));
    }
    if (role === "customer" && ["released", "partially_refunded", "refunded", "cancelled", "declined", "expired"].indexOf(st) >= 0)
      out.push(btn("rebook", t("rebook"), ""));
    return out.length ? '<div class="actions">' + out.join("") + "</div>" : "";
  }
  function escrowText(st) {
    var map = { requested: "escrowNotPaid", accepted: "escrowNotPaid", paid_held: "escrowHeld",
      in_progress: "escrowHeld", work_done: "escrowHeld", disputed: "escrowFrozen",
      release_pending: "escrowReleasing", refund_pending: "escrowRefunding",
      released: "escrowReleased", partially_refunded: "escrowPartial", refunded: "escrowRefunded" };
    return t(map[st] || "escrowNotPaid");
  }
  function bookingCardHTML(b) {
    var role = bookingRole(b), st = normStatus(b);
    var other = role === "customer"
      ? pick(b, "technician_name", "tech_name", "technician_username")
      : pick(b, "customer_name", "customer_username");
    var when = pick(b, "scheduled_at", "scheduledAt");
    var whenTxt = when ? new Date(when).toLocaleString(state.lang) : "—";
    var total = pick(b, "total_pi", "amount_pi", "total");
    return '<article class="card"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      "<h3>#" + esc(pick(b, "id", "booking_id")) + "</h3>" +
      '<span class="pill' + (["cancelled", "declined", "disputed"].indexOf(st) >= 0 ? " danger" : "") + '">' +
        esc(statusLabel(st)) + "</span>" +
      '<span class="pill amber">' + esc(role === "customer" ? t("asCustomer") : t("asTechnician")) + "</span></div>" +
      '<div class="muted">' + esc(tradeLabel(pick(b, "trade"), pick(b, "trade_name"))) +
        (other ? " · " + esc(other) : "") +
        (pick(b, "city") ? " · " + esc(b.city) : "") + "</div>" +
      '<div class="kv"><span>' + esc(t("scheduled")) + "</span><b>" + esc(whenTxt) + "</b></div>" +
      '<div class="kv"><span>' + esc(t("hours")) + "</span><b>" + esc(pick(b, "hours") || "—") + "</b></div>" +
      '<div class="kv"><span>' + esc(t("total")) + "</span><b>" + esc(fmtPi(total)) + "</b></div>" +
      (role === "technician" && pick(b, "technician_net_pi")
        ? '<div class="kv"><span>' + esc(t("yourNet")) + "</span><b>" + esc(fmtPi(b.technician_net_pi)) + "</b></div>" : "") +
      (pick(b, "customer_name") ? '<div class="kv"><span>' + esc(t("fullName")) + "</span><b>" + esc(b.customer_name) + "</b></div>" : "") +
      ((pick(b, "customer_country") || pick(b, "customer_city") || pick(b, "district"))
        ? '<div class="kv"><span>' + esc(t("country")) + " / " + esc(t("city")) + " / " + esc(t("district")) + "</span><b>" +
          esc([pick(b, "customer_country"), pick(b, "customer_city"), pick(b, "district")].filter(Boolean).join(" · ")) + "</b></div>" : "") +
      (pick(b, "address") ? '<div class="kv"><span>' + esc(t("detailedAddress")) + "</span><b>" + esc(b.address) + "</b></div>" : "") +
      ((pick(b, "building_no") || pick(b, "floor_apartment"))
        ? '<div class="kv"><span>' + esc(t("buildingNo")) + " / " + esc(t("floorApartment")) + "</span><b>" +
          esc([pick(b, "building_no"), pick(b, "floor_apartment")].filter(Boolean).join(" · ")) + "</b></div>" : "") +
      (pick(b, "extra_instructions") ? '<div class="kv"><span>' + esc(t("extraInstructions")) + "</span><b>" + esc(b.extra_instructions) + "</b></div>" : "") +
      (pick(b, "counterparty_phone") ? '<div class="kv"><span>' + esc(t("contact")) + '</span><b><a href="tel:' +
        esc(b.counterparty_phone) + '">' + esc(b.counterparty_phone) + "</a></b></div>" : "") +
      (pick(b, "accept_by") ? '<div class="kv"><span>' + esc(t("acceptBy")) + "</span><b>" +
        esc(new Date(b.accept_by).toLocaleString(state.lang)) + "</b></div>" : "") +
      (pick(b, "auto_release_at") ? '<div class="kv"><span>' + esc(t("autoReleaseAt")) + "</span><b>" +
        esc(new Date(b.auto_release_at).toLocaleString(state.lang)) + "</b></div>" : "") +
      (pick(b, "guarantee_until") ? '<div class="kv"><span>' + esc(t("guaranteeUntil")) + "</span><b>" +
        esc(new Date(b.guarantee_until).toLocaleDateString(state.lang)) + "</b></div>" : "") +
      (pick(b, "previous_booking_id") ? '<div class="kv"><span>' + esc(t("repeatOf")) + "</span><b>#" +
        esc(String(b.previous_booking_id).slice(0, 8)) + "</b></div>" : "") +
      '<div class="kv"><span>' + esc(t("escrowStatus")) + "</span><b>" + esc(escrowText(st)) + "</b></div>" +
      (pick(b, "dispute_status") ? '<div class="kv"><span>' + esc(t("disputes")) + "</span><b>" +
        esc(statusLabel(b.dispute_status)) +
        (b.dispute_decision ? " · " + esc(statusLabel(b.dispute_decision)) : "") + "</b></div>" : "") +
      (b.my_rating_stars ? '<div class="muted">★ ' + esc(b.my_rating_stars) + "</div>" : "") +
      (pick(b, "description") ? '<p class="muted">' + esc(b.description) + "</p>" : "") +
      timelineHTML(b) + repairPhotosHTML(b) + bookingActionsHTML(b) + "</article>";
  }
  function evidenceHTML(list) {
    list = Array.isArray(list) ? list : [];
    if (!list.length) return '<p class="muted">' + esc(t("evidence")) + ": —</p>";
    return '<div><b>' + esc(t("evidence")) + " (" + list.length + ')</b>' + list.map(function (e) {
      return '<div class="kv"><span>' + esc(e.by_role || "") + (e.by_username ? " @" + esc(e.by_username) : "") +
        (e.at ? " · " + esc(new Date(e.at).toLocaleString(state.lang)) : "") + "</span><b>" +
        esc(e.note || e.ref || e.kind || "") + "</b></div>" +
        (e.data_url ? '<img src="' + esc(e.data_url) + '" alt="" style="max-width:220px;max-height:220px;border-radius:12px" />' : "");
    }).join("") + "</div>";
  }
  function disputeCardHTML(d) {
    var open = d.status === "open";
    return '<article class="card"><h3>#' + esc(d.id) + ' <span class="pill amber">' +
      esc(statusLabel(d.stage || d.status)) + "</span></h3>" +
      '<div class="muted">' + esc(t("bookings")) + " #" + esc(d.booking_id || "—") + "</div>" +
      (open ? '<p class="notice">' + esc(t("awaitingEvidence")) +
        (d.evidence_deadline_at ? " · " + esc(t("evidenceDeadline")) + ": " +
          esc(new Date(d.evidence_deadline_at).toLocaleString(state.lang)) : "") + "</p>" : "") +
      (d.escalated_to_admin ? '<p class="notice">' + esc(t("escalatedAdmin")) + "</p>" : "") +
      (d.reason ? "<p>" + esc(d.reason) + "</p>" : "") + evidenceHTML(d.evidence) +
      (d.ai_recommendation ? '<p class="notice">' + esc(t("aiRecommended")) + ": " +
        esc(typeof d.ai_recommendation === "object" ? JSON.stringify(d.ai_recommendation) : d.ai_recommendation) + "</p>" : "") +
      (d.decision ? '<div class="kv"><span>' + esc(t("finalDecision")) + "</span><b>" +
        esc(statusLabel(d.decision)) + "</b></div>" : "") +
      (d.decision_reason ? '<p class="muted">' + esc(d.decision_reason) + "</p>" : "") +
      (open ? '<form class="evidenceForm" data-id="' + esc(d.id) + '">' +
        '<label class="f">' + esc(t("evidenceNote")) + '</label><input class="in" name="note" maxlength="1000" />' +
        '<label class="f">' + esc(t("evidencePhoto")) + '</label><input class="in" name="photo" type="file" accept="image/*" />' +
        '<div class="actions"><button type="submit" class="btn small primary">' + esc(t("addEvidence")) + "</button></div></form>" : "") +
      "</article>";
  }
  function bindEvidenceForms() {
    $$(".evidenceForm").forEach(function (f) {
      f.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var btn = f.querySelector('[type="submit"]'); btn.disabled = true;
        readPhoto(f.querySelector('[name="photo"]')).then(function (photo) {
          return api("/api/disputes?action=evidence", { method: "POST", body: {
            dispute_id: f.getAttribute("data-id"), note: f.querySelector('[name="note"]').value.trim(), data_url: photo } });
        }).then(function () { toast(t("evidence")); loadDisputes().then(render); })
          .catch(function (e) { btn.disabled = false; toast(e.message || t("errorGeneric"), true); });
      });
    });
  }
  function notifSeenKey() { return "tf_notif_seen_" + (myUid() || "anon"); }
  function unseenNotifications() {
    var seen = 0;
    try { seen = Number(localStorage.getItem(notifSeenKey()) || 0); } catch (e) {}
    return state.notifications.filter(function (n) {
      return new Date(n.created_at).getTime() > seen; }).length;
  }
  function markNotificationsSeen() {
    if (!state.notifications.length) return;
    var latest = Math.max.apply(null, state.notifications.map(function (n) {
      return new Date(n.created_at).getTime() || 0; }));
    try { localStorage.setItem(notifSeenKey(), String(latest)); } catch (e) {}
    renderChrome();
  }
  function notifLabel(n) {
    var v = t("ev_" + n.event_type);
    return v === "ev_" + n.event_type ? statusLabel(n.booking_status || n.event_type) : v;
  }
  function loadNotifications() {
    if (!state.me) return Promise.resolve();
    var wasLoaded = state.notifLoaded, prevTop = state.notifications[0];
    return api("/api/bookings?action=notifications").then(function (d) {
      state.notifications = asArray(d, ["notifications"]);
      state.notifLoaded = true;
      var top = state.notifications[0];
      if (wasLoaded && top && (!prevTop || String(top.id) !== String(prevTop.id)) &&
          state.view !== "notifications" && unseenNotifications() > 0)
        toast(notifLabel(top));
      if (state.view === "notifications" && !editingNow()) render();
      else renderChrome();
    }).catch(function () {});
  }
  function notificationsHTML() {
    if (!state.me) return '<section class="view"><div class="card empty"><h3>' +
      esc(t("signInFirst")) + "</h3></div></section>";
    var list = state.notifications.length
      ? '<div class="grid">' + state.notifications.map(function (n) {
          var other = n.my_role === "customer" ? n.technician_username : n.customer_username;
          return '<article class="card"><h3>' + esc(notifLabel(n)) + "</h3>" +
            '<div class="muted">' + esc(t("bookings")) + " #" + esc(String(n.booking_id).slice(0, 8)) +
            (other ? " · @" + esc(other) : "") +
            (n.decision ? " · " + esc(statusLabel(n.decision)) : "") + "</div>" +
            '<div class="muted">' + esc(new Date(n.created_at).toLocaleString(state.lang)) + "</div>" +
            '<div class="actions"><button type="button" class="btn small" data-notif-go="bookings">' +
            esc(t("navBookings")) + "</button></div></article>";
        }).join("") + "</div>"
      : '<div class="card empty"><p class="muted">' + esc(t("noNotifications")) + "</p></div>";
    return '<section class="view"><h2>' + esc(t("notifications")) + "</h2>" + list + "</section>";
  }
  function bindNotifications() {
    $$("[data-notif-go]").forEach(function (b) {
      b.addEventListener("click", function () { go(b.getAttribute("data-notif-go")); });
    });
  }
  function repairPhotosHTML(b) {
    var photos = Array.isArray(b.repair_photos) ? b.repair_photos : [];
    var st = normStatus(b), id = pick(b, "id", "booking_id");
    var canAdd = ["requested", "accepted", "paid_held", "in_progress", "work_done",
      "disputed", "released", "partially_refunded"].indexOf(st) >= 0;
    if (!photos.length && !canAdd) return "";
    return '<div><b>' + esc(t("repairPhotos")) + (photos.length ? " (" + photos.length + ")" : "") + "</b>" +
      photos.map(function (p) {
        return '<div class="kv"><span>' + esc(t(p.kind === "after" ? "afterPhoto" : "beforePhoto")) +
          (p.by_username ? " @" + esc(p.by_username) : "") +
          (p.at ? " · " + esc(new Date(p.at).toLocaleString(state.lang)) : "") + "</span><b>" +
          esc(p.note || "") + "</b></div>" +
          (p.data_url ? '<img src="' + esc(p.data_url) + '" alt="" style="max-width:220px;max-height:220px;border-radius:12px" />' : "");
      }).join("") +
      (canAdd && photos.length < 10
        ? '<form class="repairPhotoForm" data-id="' + esc(id) + '">' +
          '<label class="f">' + esc(t("repairPhotos")) + '</label>' +
          '<select class="in" name="kind"><option value="before">' + esc(t("beforePhoto")) +
          '</option><option value="after">' + esc(t("afterPhoto")) + "</option></select>" +
          '<input class="in" name="photo" type="file" accept="image/*" required />' +
          '<input class="in" name="note" maxlength="500" placeholder="' + esc(t("repairPhotoNote")) + '" />' +
          '<div class="actions"><button type="submit" class="btn small primary">' +
          esc(t("addRepairPhoto")) + "</button></div></form>"
        : "") + "</div>";
  }
  function bindRepairForms() {
    $$(".repairPhotoForm").forEach(function (f) {
      f.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var btn = f.querySelector('[type="submit"]'); btn.disabled = true;
        readPhoto(f.querySelector('[name="photo"]')).then(function (photo) {
          if (!photo) throw new Error(t("err_invalid_photo"));
          return api("/api/bookings?action=repair-photo", { method: "POST", body: {
            booking_id: f.getAttribute("data-id"),
            kind: f.querySelector('[name="kind"]').value,
            note: f.querySelector('[name="note"]').value.trim(), data_url: photo } });
        }).then(function () { toast(t("repairPhotos")); return loadBookings(true); })
          .catch(function (e) { btn.disabled = false; toast(e.message || t("errorGeneric"), true); });
      });
    });
  }
  function bookingsHTML() {
    if (!state.me) {
      return '<section class="view"><div class="card empty"><img src="assets/trustfix-icon.svg" alt="" />' +
        "<h3>" + esc(t("signInFirst")) + '</h3><p class="muted">' + esc(t("piUnavailable")) + "</p>" +
        '<button type="button" class="btn primary" id="bkSignIn"' + (state.bootstrapDone ? "" : " disabled") + '>' + esc(t("signIn")) + "</button></div></section>";
    }
    var profile = '<div class="card"><h3>' + esc(t("profile")) + "</h3>" +
      '<form id="profileForm"><div class="row2">' +
      '<div><label class="f" for="pName">' + esc(t("fullName")) + '</label>' +
        '<input class="in" id="pName" value="' + esc(pick(state.me, "full_name", "name") || "") + '" /></div>' +
      '<div><label class="f" for="pPhone">' + esc(t("phone")) + '</label>' +
        '<input class="in" id="pPhone" value="' + esc(pick(state.me, "phone") || "") + '" /></div>' +
      '<div><label class="f" for="pCountry">' + esc(t("country")) + '</label>' +
        '<input class="in" id="pCountry" value="' + esc(pick(state.me, "country") || "") + '" /></div>' +
      '<div><label class="f" for="pCity">' + esc(t("city")) + '</label>' +
        '<input class="in" id="pCity" value="' + esc(pick(state.me, "city") || "") + '" /></div></div>' +
      '<div class="actions"><button type="submit" class="btn">' + esc(t("saveProfile")) + "</button></div></form></div>";
    var list;
    if (state.bookingsLoading) list = '<div class="card empty"><span class="spinner"></span> ' + esc(t("loading")) + "</div>";
    else if (state.bookingsError) list = '<div class="card empty"><p class="error">' + esc(state.bookingsError) +
      '</p><button type="button" class="btn" id="bkRetry">' + esc(t("retry")) + "</button></div>";
    else if (!state.bookings.length) list = '<div class="card empty"><img src="assets/trustfix-icon.svg" alt="" /><p class="muted">' +
      esc(t("noBookings")) + "</p></div>";
    else list = '<div class="grid">' + state.bookings.map(bookingCardHTML).join("") + "</div>";
    var disputesHTML = state.disputes.length
      ? "<h2>" + esc(t("myDisputes")) + '</h2><div class="grid">' + state.disputes.map(disputeCardHTML).join("") + "</div>"
      : "";
    return '<section class="view"><h2>' + esc(t("myBookings")) + "</h2>" + profile +
      '<div style="margin-top:16px">' + list + "</div>" + disputesHTML + "</section>";
  }
  function loadBookings(quiet) {
    if (!state.me) return Promise.resolve();
    if (!quiet) state.bookingsLoading = true;
    state.bookingsError = "";
    if ((state.view === "bookings" || state.view === "history") && !quiet) render();
    return api("/api/bookings?action=mine").then(function (d) {
      state.bookings = asArray(d, ["bookings"]);
    }).catch(function (e) {
      state.bookings = []; state.bookingsError = e.message || t("errorGeneric");
    }).then(function () {
      state.bookingsLoading = false;
      if ((state.view === "bookings" || state.view === "tech" || state.view === "history") && !editingNow()) render();
      else renderChrome();
    });
  }
  function bindBookings() {
    var si = $("#bkSignIn"); if (si) si.addEventListener("click", signIn);
    var r = $("#bkRetry"); if (r) r.addEventListener("click", function () { loadBookings(); });
    var pf = $("#profileForm");
    if (pf) pf.addEventListener("submit", function (ev) {
      ev.preventDefault();
      api("/api/auth?action=update-profile", { method: "POST", body: {
        full_name: $("#pName").value.trim(), phone: $("#pPhone").value.trim(),
        country: $("#pCountry").value.trim(), city: $("#pCity").value.trim(),
        language: state.lang
      }}).then(function () { toast(t("saveProfile")); return loadMe(); })
        .catch(function (e) { toast(e.message || t("errorGeneric"), true); });
    });
    bindBookingActions(); bindEvidenceForms(); bindRepairForms();
  }
  function findBooking(id) {
    return state.bookings.filter(function (b) {
      return String(pick(b, "id", "booking_id")) === String(id);
    })[0];
  }
  function bindBookingActions() {
    $$("[data-bact]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var act = btn.getAttribute("data-bact"), id = btn.getAttribute("data-id");
        if (act === "pay") { payBooking(findBooking(id)); return; }
        if (act === "rate") { openRate(id); return; }
        if (act === "dispute") { openDispute(id); return; }
        if (act === "rebook") {
          var bk = findBooking(id) || {};
          var tech = state.techs.filter(function (x) { return String(x.id) === String(bk.technician_id); })[0] ||
            { id: bk.technician_id, username: bk.technician_username, trade: bk.trade,
              rate_pi_per_hour: bk.rate_pi_per_hour };
          openBooking(tech, null, { description: bk.description || "", hours: bk.hours || 1,
            previous_total_pi: bk.total_pi, previous_booking_id: bk.id,
            customer_name: bk.customer_name || "", phone: bk.customer_phone || "",
            customer_country: bk.customer_country || "", customer_city: bk.customer_city || "",
            district: bk.district || "", address: bk.address || "",
            building_no: bk.building_no || "", floor_apartment: bk.floor_apartment || "",
            extra_instructions: bk.extra_instructions || "" }); return;
        }
        if (["confirm", "cancel", "decline"].indexOf(act) >= 0) {
          var amt = fmtPi(pick(findBooking(id) || {}, "total_pi"));
          var key = act === "confirm" ? "confirmReleaseQ" : act === "cancel" ? "confirmCancelQ" : "confirmDeclineQ";
          if (!window.confirm(t(key) + " " + amt)) return;
        }
        btn.disabled = true;
        api("/api/bookings?action=" + act, { method: "POST", body: { booking_id: id } })
          .then(function () { return loadBookings(true); })
          .catch(function (e) { btn.disabled = false; toast(e.message || t("errorGeneric"), true); });
      });
    });
  }
  function openRate(bookingId) {
    var stars = 5;
    openModal(t("rate"),
      '<label class="f">' + esc(t("stars")) + '</label><div class="star-row" role="radiogroup">' +
      [1, 2, 3, 4, 5].map(function (n) {
        return '<button type="button" class="star-btn' + (n <= stars ? " on" : "") +
          '" data-star="' + n + '" aria-label="' + n + '">★</button>';
      }).join("") + "</div>" +
      '<label class="f" for="rComment">' + esc(t("comment")) + '</label>' +
      '<textarea class="in" id="rComment" maxlength="300"></textarea>' +
      '<p class="error" id="rErr"></p><div class="actions">' +
      '<button type="button" class="btn primary" id="rSubmit">' + esc(t("submit")) + "</button>" +
      '<button type="button" class="btn ghost" id="rCancel">' + esc(t("cancel")) + "</button></div>");
    $$("[data-star]").forEach(function (b) {
      b.addEventListener("click", function () {
        stars = Number(b.getAttribute("data-star"));
        $$("[data-star]").forEach(function (x) {
          x.classList.toggle("on", Number(x.getAttribute("data-star")) <= stars);
        });
      });
    });
    $("#rCancel").addEventListener("click", closeModal);
    $("#rSubmit").addEventListener("click", function () {
      api("/api/ratings?action=submit", { method: "POST", body: {
        booking_id: bookingId, stars: stars, comment: $("#rComment").value.trim()
      }}).then(function () { closeModal(); toast(t("ratingThanks")); loadBookings(true); })
        .catch(function (e) { $("#rErr").textContent = e.message || t("errorGeneric"); });
    });
  }
  function openDispute(bookingId) {
    openModal(t("openDispute"),
      '<p class="notice">' + esc(t("guaranteeFact")) + " " + esc(t("aiNote")) + "</p>" +
      '<label class="f" for="dReason">' + esc(t("disputeReason")) + '</label>' +
      '<textarea class="in" id="dReason" required maxlength="1000"></textarea>' +
      '<label class="f" for="dEvidence">' + esc(t("evidenceRef")) + '</label>' +
      '<input class="in" id="dEvidence" maxlength="500" />' +
      '<label class="f" for="dPhoto">' + esc(t("evidencePhoto")) + '</label>' +
      '<input class="in" id="dPhoto" type="file" accept="image/*" />' +
      '<p class="error" id="dErr"></p><div class="actions">' +
      '<button type="button" class="btn danger" id="dSubmit">' + esc(t("submit")) + "</button>" +
      '<button type="button" class="btn ghost" id="dCancel">' + esc(t("cancel")) + "</button></div>");
    $("#dCancel").addEventListener("click", closeModal);
    $("#dSubmit").addEventListener("click", function () {
      var reason = $("#dReason").value.trim();
      if (!reason) { $("#dErr").textContent = t("disputeReason"); return; }
      var ref = $("#dEvidence").value.trim();
      readPhoto($("#dPhoto")).then(function (photo) {
        return api("/api/disputes?action=open", { method: "POST", body: {
          booking_id: bookingId, reason: reason,
          evidence: (ref || photo) ? [{ kind: photo ? "image" : "reference", ref: ref, data_url: photo }] : []
        }});
      }).then(function () {
        closeModal(); toast(t("disputeOpened")); loadBookings(true); loadDisputes();
      }).catch(function (e) { $("#dErr").textContent = e.message || t("errorGeneric"); });
    });
  }

  /* ---------- Pi payment (only when server says payments are configured) ---------- */
  function payBooking(booking) {
    if (!booking) return;
    if (!state.payments.configured) { toast(t("payDisabledNote"), true); return; }
    if (!piInit()) { toast(t("piUnavailable"), true); return; }
    var bookingId = pick(booking, "id", "booking_id");
    var idem = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : ("tf-" + Date.now() + "-" + Math.random().toString(36).slice(2));
    // payments-scope-reauth: a restored local session has no Pi payments scope.
    Promise.race([
      window.Pi.authenticate(["username", "payments", "wallet_address"], onIncompletePayment),
      new Promise(function (_, reject) {
        setTimeout(function () { reject(new Error(t("piTimeout"))); }, 15000);
      })
    ]).then(function (auth) {
      var me = state.me || {}, user = (auth && auth.user) || {};
      var sameUid = !!(me.pi_uid && user.uid && String(user.uid) === String(me.pi_uid));
      var sameName = !!(me.username && user.username && user.username === me.username);
      if ((me.pi_uid && user.uid && !sameUid) ||
          (me.username && user.username && !sameName) || (!sameUid && !sameName)) {
        throw new Error(t("errorGeneric"));
      }
      return api("/api/payments?action=create", { method: "POST", body: {
        booking_id: bookingId, idempotency_key: idem
      }});
    }).then(function (resp) {
      resp = resp || {};
      var amount = num(pick(resp, "amount_pi", "amount", "total_pi"),
        num(pick(booking, "total_pi", "amount_pi"), 0));
      if (!(amount > 0)) throw new Error(t("errorGeneric"));
      window.Pi.createPayment({
        amount: amount,
        memo: pick(resp, "memo") || ("TrustFix booking " + bookingId),
        metadata: pick(resp, "metadata") || { booking_id: bookingId }
      }, {
        onReadyForServerApproval: function (paymentId) {
          return api("/api/payments?action=approve", { method: "POST", body: {
            booking_id: bookingId, pi_payment_id: paymentId
          }}).catch(function (e) { toast(e.message || t("errorGeneric"), true); });
        },
        onReadyForServerCompletion: function (paymentId, txid) {
          return api("/api/payments?action=complete", { method: "POST", body: {
            booking_id: bookingId, pi_payment_id: paymentId, txid: txid
          }}).then(function () { toast(t("escrowNote")); loadBookings(true); })
            .catch(function (e) { toast(e.message || t("errorGeneric"), true); });
        },
        onCancel: function (paymentId) {
          api("/api/payments?action=cancel", { method: "POST", body: {
            booking_id: bookingId, pi_payment_id: paymentId
          }}).catch(function () {});
          toast(t("cancel"));
        },
        onError: function (err) {
          toast((err && err.message) || t("errorGeneric"), true);
        }
      });
    }).catch(function (e) { toast(e.message || t("errorGeneric"), true); });
  }
  function onIncompletePayment(payment) {
    if (!payment || !payment.identifier) return Promise.resolve();
    var bookingId = payment.metadata && payment.metadata.booking_id;
    var txid = payment.transaction && payment.transaction.txid;
    if (txid) {
      return api("/api/payments?action=complete", { method: "POST", body: {
        booking_id: bookingId, pi_payment_id: payment.identifier, txid: txid
      }}).catch(function () {});
    }
    return api("/api/payments?action=cancel", { method: "POST", body: {
      booking_id: bookingId, pi_payment_id: payment.identifier
    }}).catch(function () {});
  }

  /* ---------- technician portal ---------- */
  function loadMyTech() {
    if (!state.me) { state.myTech = null; return Promise.resolve(); }
    return api("/api/technicians?action=mine").then(function (d) {
      state.myTech = (d && (d.technician || d.profile)) || (d && (d.id || d.trade) ? d : null);
    }).catch(function () { state.myTech = null; })
      .then(function () { if (state.view === "tech" && !editingNow()) render(); else renderChrome(); });
  }
  function techEarnings() {
    var total = 0, jobs = 0;
    state.bookings.forEach(function (b) {
      if (bookingRole(b) !== "technician") return;
      var st = normStatus(b);
      if (["released", "partially_refunded", "completed"].indexOf(st) < 0) return;
      jobs++;
      var payout = pick(b, "technician_amount_pi", "payout_pi", "net_pi", "technician_payout_pi");
      if (payout !== undefined) total += num(payout, 0);
      else total += num(pick(b, "total_pi", "amount_pi"), 0) * (1 - state.settings.commission / 100);
    });
    return { total: total, jobs: jobs };
  }
  function techFieldsHTML(prefix, mt, blank, showCal) {
    mt = blank ? {} : (mt || {});
    var tradeOpts = tradeOptions(mt.trade, t("trade"));
    var countryOpts = '<option value="">' + esc(t("country")) + "</option>" +
      (state.countries.length ? state.countries : [{ value: "Egypt", label: "Egypt" }]).map(function (c) {
        return '<option value="' + esc(c.value) + '"' +
          ((mt.country || "Egypt") === c.value ? " selected" : "") + ">" + esc(c.label) + "</option>";
      }).join("");
    var cityOpts = '<option value="">' + esc(t("city")) + "</option>" +
      (mt.city ? '<option value="' + esc(mt.city) + '" selected>' + esc(mt.city) + "</option>" : "");
    var avail = calNormalize(state.calDraft[prefix] || mt.availability);
    function inp(id,label,val,type,extra){
      return '<div><label class="f" for="'+prefix+id+'">'+esc(t(label))+'</label><input class="in" id="'+prefix+id+
        '" type="'+(type||"text")+'" value="'+esc(val==null?"":val)+'" '+(extra||"")+" /></div>";
    }
    return '<div class="row2">' +
      '<div><label class="f" for="'+prefix+'Trade">'+esc(t("trade"))+'</label>'+tradeSearchBox(prefix+"Trade")+'<select class="in" id="'+prefix+'Trade" required>'+tradeOpts+"</select></div>" +
      inp("Rate","ratePerHour",pick(mt,"rate_pi_per_hour","rate_pi")||"","number",'min="0.01" step="0.01" required') +
      inp("Name","fullName",pick(mt,"full_name")|| (!blank && state.me&&state.me.full_name) || "") +
      inp("Phone","contact",pick(mt,"contact_phone")|| (!blank && state.me&&state.me.phone) || "","tel") +
      inp("Email","email",mt.contact_email||"","email",'maxlength="120"') +
      '<div><label class="f" for="'+prefix+'Country">'+esc(t("country"))+'</label><select class="in" id="'+prefix+
        'Country" required>'+countryOpts+"</select></div>" +
      '<div><label class="f" for="'+prefix+'City">'+esc(t("city"))+'</label><select class="in" id="'+prefix+
        'City" required>'+cityOpts+"</select></div>" +
      inp("Area","area",mt.area||"") +
      inp("Years","yearsExp",mt.years_experience==null?"":mt.years_experience,"number",'min="0" step="1"') +
      inp("AvailNote","availabilityNote",mt.availability_note||"") +
      inp("Facebook","facebook",mt.facebook_url||"","url",'placeholder="https://facebook.com/…"') +
      inp("Telegram","telegram",mt.telegram_url||"","url",'placeholder="https://t.me/…"') +
      inp("ServiceAreas","serviceAreas",(mt.service_areas||[]).join(", "),"text",'placeholder="' + esc(t("serviceAreasPh")) + '"') +
      "</div>" +
      '<div><label class="f" for="'+prefix+'ExtraTrades">'+esc(t("extraTrades"))+'</label>' +
      '<p class="muted">'+esc(t("extraTradesHint"))+'</p>' +
      '<select class="in" id="'+prefix+'ExtraTrades" multiple size="6">' +
      tradesList().map(function (tr) {
        return '<option value="' + esc(tr.id) + '"' +
          ((mt.extra_trades || []).indexOf(tr.id) >= 0 ? " selected" : "") + ">" +
          esc(tradeName(tr)) + "</option>"; }).join("") + "</select></div>" +
      (showCal
        ? '<label class="f">' + esc(t("calTitle")) + '</label>' +
          '<p class="muted">' + esc(t("calEditorHint")) + "</p>" +
          calEditorHTML(prefix, avail)
        : "") +
      '<label class="f" for="'+prefix+'Bio">'+esc(t("bio"))+'</label><textarea class="in" id="'+prefix+'Bio" maxlength="1000">'+esc(mt.bio||"")+"</textarea>" +
      (mt.photo_url ? '<img src="'+esc(mt.photo_url)+'" alt="" style="width:96px;height:96px;object-fit:cover;border-radius:14px" />' : "") +
      '<label class="f" for="'+prefix+'Photo">'+esc(t("photo"))+'</label>' +
      '<input class="in" id="'+prefix+'Photo" type="file" accept="image/*" />';
  }
  function readPhoto(input) {
    return new Promise(function (resolve) {
      var file = input && input.files && input.files[0];
      if (!file) return resolve(null);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 512 / Math.max(img.width, img.height));
        var c = document.createElement("canvas");
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL("image/jpeg", 0.82));
      };
      img.onerror = function () { resolve(null); };
      img.src = URL.createObjectURL(file);
    });
  }
  function techFormBody(prefix, photo) {
    var availEl = $("#"+prefix+"Avail"), avail;
    if (availEl) { try { avail = JSON.parse(availEl.value); } catch (e) {} }
    var body = {
      trade: $("#"+prefix+"Trade").value,
      country: $("#"+prefix+"Country").value.trim(),
      city: $("#"+prefix+"City").value.trim(),
      area: $("#"+prefix+"Area").value.trim(),
      rate_pi_per_hour: num($("#"+prefix+"Rate").value, 0),
      years_experience: num($("#"+prefix+"Years").value, 0),
      bio: $("#"+prefix+"Bio").value.trim(),
      full_name: $("#"+prefix+"Name").value.trim(),
      contact_phone: $("#"+prefix+"Phone").value.trim(),
      contact_email: $("#"+prefix+"Email") ? $("#"+prefix+"Email").value.trim() : "",
      availability_note: $("#"+prefix+"AvailNote").value.trim(),
      facebook_url: $("#"+prefix+"Facebook") ? $("#"+prefix+"Facebook").value.trim() : "",
      telegram_url: $("#"+prefix+"Telegram") ? $("#"+prefix+"Telegram").value.trim() : "",
      service_areas: $("#"+prefix+"ServiceAreas")
        ? $("#"+prefix+"ServiceAreas").value.split(/[,،]/).map(function (x) { return x.trim(); }).filter(Boolean) : [],
      extra_trades: $("#"+prefix+"ExtraTrades")
        ? Array.prototype.map.call($("#"+prefix+"ExtraTrades").selectedOptions, function (o) { return o.value; }) : [],
      photo_url: photo
    };
    if (availEl) body.availability = avail;
    return body;
  }
  function registerFormHTML() {
    return '<div class="card" style="margin-top:16px"><h3>' + esc(t("addNewTech")) + "</h3>" +
      (state.myTech ? '<p class="notice">' + esc(t("newTechNote")) + "</p>" : "") +
      '<p class="notice">' + esc(t("registerNote")) + "</p>" +
      '<form id="registerForm">' + techFieldsHTML("rg", {}, true, false) +
      '<p class="notice">' + esc(t("documentsNote")) + "</p>" +
      '<label class="f" for="rgIdFile">' + esc(t("idPhotoFile")) + '</label><input class="in" id="rgIdFile" type="file" accept="image/*" />' +
      '<label class="f" for="rgSelfieFile">' + esc(t("selfieFile")) + '</label><input class="in" id="rgSelfieFile" type="file" accept="image/*" />' +
      '<label class="f" for="rgProofFile">' + esc(t("tradeProofFile")) + '</label><input class="in" id="rgProofFile" type="file" accept="image/*" />' +
      '<label class="f" for="rgId">' + esc(t("idPhotoRef")) + '</label><input class="in" id="rgId" />' +
      '<label class="f" for="rgSelfie">' + esc(t("selfieRef")) + '</label><input class="in" id="rgSelfie" />' +
      '<label class="f" for="rgProof">' + esc(t("tradeProofRef")) + '</label><input class="in" id="rgProof" />' +
      '<label class="check"><input type="checkbox" id="rgConsent" required /><span>' + esc(t("consent")) + "</span></label>" +
      '<p class="error" id="rgErr"></p>' +
      '<button type="submit" class="btn primary" id="rgSubmit">' + esc(t("register")) + "</button></form></div>";
  }
  function techHTML() {
    if (!state.me) {
      return '<section class="view"><div class="card empty"><img src="assets/trustfix-icon.svg" alt="" />' +
        "<h3>" + esc(t("signInFirst")) + '</h3><p class="muted">' + esc(t("piUnavailable")) + "</p>" +
        '<button type="button" class="btn primary" id="tpSignIn"' + (state.bootstrapDone ? "" : " disabled") + '>' + esc(t("signIn")) + "</button></div></section>";
    }
    var earn = techEarnings();
    var myJobs = state.bookings.filter(function (b) { return bookingRole(b) === "technician"; });
    var head = '<section class="view"><h2>' + esc(t("becomeTech")) + "</h2>" +
      '<div class="kpis"><div class="kpi"><span class="n">' + esc(fmtPi(earn.total)) + '</span><span class="l">' +
        esc(t("earnings")) + '</span></div><div class="kpi"><span class="n">' + esc(earn.jobs) +
        '</span><span class="l">' + esc(t("completedJobs")) + "</span></div></div>";

    var body;
    var addBtn = '<button type="button" class="btn primary" id="addNewTech">' + esc(t("addNewTech")) + "</button>";
    if (state.myTech) {
      var mt = state.myTech;
      var vStatus = pick(mt, "verification_status", "status") || "pending";
      var isActive = mt.is_active === true || mt.active === true;
      var avg = pick(mt, "average_rating", "avg_rating");
      var count = num(pick(mt, "ratings_count", "rating_count"), 0);
      var verified = vStatus === "verified";
      state.calBooked.vt = myJobs.filter(function (b) {
        return ["requested", "accepted", "paid_held", "in_progress"].indexOf(normStatus(b)) >= 0 &&
          pick(b, "scheduled_at");
      }).map(function (b) { return { scheduled_at: b.scheduled_at, hours: num(b.hours, 1) }; });
      body = '<div class="card" style="margin-top:16px"><div class="actions">' + addBtn +
        (verified ? '<button type="button" class="btn" id="verifiedTechs">' + esc(t("verifiedTechs")) + "</button>" : "") +
        "</div>" +
        (!verified
          ? '<div class="kv"><span>' + esc(t("verificationStatus")) + "</span><b>" + esc(statusLabel(vStatus)) + "</b></div>" +
            (pick(mt, "verification_reason") ? '<p class="notice">' + esc(mt.verification_reason) + "</p>" : "") +
            '<div class="actions"><button type="button" class="btn" id="editMyTech">' + esc(t("editProfile")) + "</button></div>"
          : "") +
        "</div>" +
        (verified && (state.techMode === "verified" || state.techMode === "edit")
          ? '<div class="card" style="margin-top:16px"><h3>' + esc(t("verifiedTechs")) + "</h3>" +
            '<div class="kv"><span>' + esc(t("fullName")) + "</span><b>" +
            esc(pick(mt, "display_name", "full_name", "name", "username") || "—") + "</b></div>" +
            '<div class="kv"><span>' + esc(t("verificationStatus")) + "</span><b>" + esc(statusLabel(vStatus)) + "</b></div>" +
            '<div class="kv"><span>' + esc(t("trade")) + "</span><b>" + esc(tradeLabel(pick(mt, "trade"), pick(mt, "trade_name"))) + "</b></div>" +
            '<div class="kv"><span>' + esc(t("city")) + "</span><b>" +
              esc([pick(mt, "city"), pick(mt, "country")].filter(Boolean).join(", ") || "—") + "</b></div>" +
            '<div class="kv"><span>' + esc(t("rate")) + "</span><b>" + esc(fmtPi(pick(mt, "rate_pi_per_hour", "rate_pi"))) + "</b></div>" +
            '<div class="kv"><span>' + esc(t("completedJobs")) + "</span><b>" +
              esc(num(pick(mt, "completed_jobs"), 0)) + "</b></div>" +
            (pick(mt, "pi_uid", "user_uid") ? '<div class="kv"><span>' + esc(t("piUid")) + "</span><b>" +
              esc(pick(mt, "pi_uid", "user_uid")) + "</b></div>" : "") +
            '<div class="kv"><span>' + esc(t("rate")) + " ★</span><b>" +
              (avg !== undefined && count > 0 ? esc(Number(avg).toFixed(1)) + " (" + esc(count) + ")" : esc(t("noRatings"))) + "</b></div>" +
            '<div class="actions"><button type="button" class="btn primary" id="editMyTech">' + esc(t("editProfile")) + "</button>" +
            '<button type="button" class="btn ' + (isActive ? "" : "primary") + '" id="toggleActive">' +
              esc(isActive ? t("inactive") : t("active")) + "</button>" +
              '<span class="pill' + (isActive ? "" : " amber") + '">' + esc(isActive ? t("active") : t("inactive")) + "</span></div>" +
            (state.techMode === "verified"
              ? '<label class="f">' + esc(t("calTitle")) + '</label>' +
                '<p class="muted">' + esc(t("calEditorHint")) + "</p>" +
                calEditorHTML("vt", calNormalize(state.calDraft.vt || mt.availability), state.calBooked.vt) +
                '<p class="error" id="vtErr"></p>' +
                '<div class="actions"><button type="button" class="btn primary" id="saveCal">' +
                esc(t("save")) + "</button></div>" + scheduleHTML(mt)
              : "") + "</div>"
          : "") +
        (state.techMode === "edit"
          ? '<div class="card" style="margin-top:16px"><h3>' + esc(t("myTechProfile")) + " — " + esc(t("editProfile")) +
            '</h3><form id="editTechForm">' + techFieldsHTML("ed", mt, false, verified) +
            '<p class="notice">' + esc(t("documentsNote")) + "</p>" +
            '<label class="f" for="edIdFile">' + esc(t("idPhotoFile")) + '</label><input class="in" id="edIdFile" type="file" accept="image/*" />' +
            '<label class="f" for="edSelfieFile">' + esc(t("selfieFile")) + '</label><input class="in" id="edSelfieFile" type="file" accept="image/*" />' +
            '<label class="f" for="edProofFile">' + esc(t("tradeProofFile")) + '</label><input class="in" id="edProofFile" type="file" accept="image/*" />' +
            '<p class="error" id="edErr"></p><div class="actions"><button type="submit" class="btn primary" id="edSubmit">' +
            esc(t("save")) + "</button></div></form></div>"
          : "") +
        (state.techMode === "new" ? registerFormHTML() : "");
    } else {
      body = '<div class="card" style="margin-top:16px"><div class="actions">' + addBtn + "</div></div>" +
        (state.techMode === "new" ? registerFormHTML() : "");
    }
    var jobsHTML = "<h2>" + esc(t("jobs")) + "</h2>" +
      (myJobs.length
        ? '<div class="grid">' + myJobs.map(bookingCardHTML).join("") + "</div>"
        : '<div class="card empty"><p class="muted">' + esc(t("noJobs")) + "</p></div>");
    return head + body + jobsHTML + "</section>";
  }
  function fillCitySelect(prefix) {
    var countryEl = $("#" + prefix + "Country"), cityEl = $("#" + prefix + "City");
    if (!countryEl || !cityEl || !countryEl.value) return;
    var selected = cityEl.value;
    api("/api/technicians?action=locations&country=" + encodeURIComponent(countryEl.value))
      .then(function (d) {
        var cities = asArray(d, ["cities", "locations"]).map(function (c) {
          return typeof c === "string" ? c : String(pick(c, "name", "city", "label") || "");
        }).filter(Boolean);
        cityEl.innerHTML = '<option value="">' + esc(t("city")) + "</option>" + cities.map(function (c) {
          return '<option value="' + esc(c) + '"' + (c === selected ? " selected" : "") + ">" + esc(c) + "</option>";
        }).join("");
      }).catch(function () {});
  }
  function bindTech() {
    var si = $("#tpSignIn"); if (si) si.addEventListener("click", signIn);
    var eb = $("#editMyTech");
    if (eb) eb.addEventListener("click", function () { state.techMode = "edit"; state.formDirty = false; delete state.calDraft.ed; render(); });
    var vb = $("#verifiedTechs");
    if (vb) vb.addEventListener("click", function () { state.techMode = "verified"; state.formDirty = false; render(); });
    var nb = $("#addNewTech");
    if (nb) nb.addEventListener("click", function () { state.techMode = "new"; state.formDirty = false; delete state.calDraft.rg; render(); });
    ["rg", "ed", "vt"].forEach(function (prefix) {
      bindCalEditor(prefix);
      var countryEl = $("#" + prefix + "Country");
      if (!countryEl) return;
      countryEl.addEventListener("change", function () {
        var cityEl = $("#" + prefix + "City"); if (cityEl) cityEl.value = "";
        fillCitySelect(prefix);
      });
      fillCitySelect(prefix);
    });
    var rf = $("#registerForm");
    if (rf) rf.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!$("#rgConsent").checked) { $("#rgErr").textContent = t("consent"); return; }
      var btn = $("#rgSubmit"); btn.disabled = true;
      Promise.all([readPhoto($("#rgPhoto")), readPhoto($("#rgIdFile")),
        readPhoto($("#rgSelfieFile")), readPhoto($("#rgProofFile"))]).then(function (imgs) {
        var body = techFormBody("rg", imgs[0]);
        body.documents = { id_photo_ref: $("#rgId").value.trim() || null,
          selfie_ref: $("#rgSelfie").value.trim() || null,
          trade_proof_ref: $("#rgProof").value.trim() || null,
          id_photo: imgs[1], selfie: imgs[2], trade_proof: imgs[3] };
        body.consent = true;
        return api("/api/technicians?action=register", { method: "POST", body: body });
      }).then(function () { state.techMode = null; state.formDirty = false; delete state.calDraft.rg; toast(t("register")); return loadMyTech(); })
        .catch(function (e) { btn.disabled = false; $("#rgErr").textContent = e.message || t("errorGeneric"); });
    });
    var editForm = $("#editTechForm");
    if (editForm) editForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var btn = $("#edSubmit"); btn.disabled = true;
      Promise.all([readPhoto($("#edPhoto")), readPhoto($("#edIdFile")),
        readPhoto($("#edSelfieFile")), readPhoto($("#edProofFile"))]).then(function (imgs) {
        var body = techFormBody("ed", imgs[0]);
        if (imgs[1] || imgs[2] || imgs[3])
          body.documents = { id_photo: imgs[1], selfie: imgs[2], trade_proof: imgs[3] };
        return api("/api/technicians?action=update-profile", { method: "POST", body: body });
      }).then(function () { state.techMode = null; state.formDirty = false; delete state.calDraft.ed; toast(t("save")); return loadMyTech(); })
        .catch(function (e) { btn.disabled = false; $("#edErr").textContent = e.message || t("errorGeneric"); });
    });
    var sc = $("#saveCal");
    if (sc) sc.addEventListener("click", function () {
      var mt = state.myTech || {}, avail = null;
      try { avail = JSON.parse($("#vtAvail").value); } catch (e) {}
      sc.disabled = true;
      api("/api/technicians?action=update-profile", { method: "POST", body: {
        trade: mt.trade, country: mt.country, city: mt.city, area: mt.area || "",
        rate_pi_per_hour: pick(mt, "rate_pi_per_hour", "rate_pi"),
        years_experience: mt.years_experience || 0, bio: mt.bio || "",
        full_name: pick(mt, "full_name", "display_name") || "",
        contact_phone: mt.contact_phone || "",
        availability: avail, availability_note: mt.availability_note || "",
        facebook_url: mt.facebook_url || "", telegram_url: mt.telegram_url || "",
        extra_trades: mt.extra_trades || [], service_areas: mt.service_areas || [],
        photo_url: null
      }}).then(function () { state.formDirty = false; delete state.calDraft.vt; toast(t("save")); return loadMyTech(); })
        .catch(function (e) { sc.disabled = false; $("#vtErr").textContent = e.message || t("errorGeneric"); });
    });
    var ss = $("#saveSchedule");
    if (ss) ss.addEventListener("click", function () {
      var schedule = readSchedule();
      if (!schedule) { $("#schErr").textContent = t("scheduleBad"); return; }
      var mt = state.myTech || {};
      var base = mt.availability || {};
      ss.disabled = true;
      api("/api/technicians?action=update-profile", { method: "POST", body: Object.assign({
        trade: mt.trade, country: mt.country, city: mt.city, area: mt.area || "",
        rate_pi_per_hour: pick(mt, "rate_pi_per_hour", "rate_pi"),
        years_experience: mt.years_experience || 0, bio: mt.bio || "",
        full_name: pick(mt, "full_name", "display_name") || "",
        contact_phone: mt.contact_phone || "",
        availability: { tz_offset_minutes: num(base.tz_offset_minutes, -new Date().getTimezoneOffset()),
          days: base.days || {}, schedule: schedule },
        availability_note: mt.availability_note || "", photo_url: null
      }, profileExtrasBody(mt)) }).then(function () {
        state.formDirty = false; delete state.calDraft.vt; toast(t("scheduleSaved")); return loadMyTech();
      }).catch(function (e) { ss.disabled = false; $("#schErr").textContent = e.message || t("errorGeneric"); });
    });
    bindRepairForms();
    var tog = $("#toggleActive");
    if (tog) tog.addEventListener("click", function () {
      var isActive = state.myTech && (state.myTech.is_active === true || state.myTech.active === true);
      tog.disabled = true;
      api("/api/technicians?action=set-active", { method: "POST", body: { is_active: !isActive } })
        .then(function () { return loadMyTech(); })
        .catch(function (e) { tog.disabled = false; toast(e.message || t("errorGeneric"), true); });
    });
    bindBookingActions();
  }

  /* ---------- admin ---------- */
  var ADMIN_TABS = ["dashboard", "technicians-review", "bookings", "disputes", "payouts", "settings", "staff", "reports", "attendance"];
  var ADMIN_LABEL = { "dashboard": "dashboard", "technicians-review": "techReview", "bookings": "bookings",
    "disputes": "disputes", "payouts": "payouts", "settings": "settings", "staff": "staff", "reports": "reports", "attendance": "attendance" };
  var PERMISSIONS = ["orders", "technicians", "payments", "disputes", "staff", "reports", "settings"];

  function adminHTML() {
    if (!state.me || !isAdmin()) {
      return '<section class="view"><div class="card empty"><p class="error">' + esc(t("forbidden")) + "</p></div></section>";
    }
    var myPerms = state.me.is_owner_admin ? PERMISSIONS : (state.me.permissions || []);
    var tabPerm = { dashboard: null, "technicians-review": "technicians", bookings: "orders", disputes: "disputes",
      payouts: "payments", settings: "settings", staff: "staff", reports: "reports", attendance: "staff" };
    var tabs = ADMIN_TABS.filter(function (tb) { return !tabPerm[tb] || myPerms.indexOf(tabPerm[tb]) >= 0; }).map(function (tb) {
      return '<button type="button" class="tab' + (state.adminTab === tb ? " on" : "") +
        '" data-atab="' + tb + '">' + esc(t(ADMIN_LABEL[tb])) + "</button>";
    }).join("");
    return '<section class="view"><h2>' + esc(t("admin")) + '</h2><div class="tabs">' + tabs + "</div>" +
      '<div id="adminBody">' + adminBodyHTML() + "</div></section>";
  }
  function adminBodyHTML() {
    var c = state.adminCache[state.adminTab];
    if (!c) return '<div class="card empty"><span class="spinner"></span> ' + esc(t("loading")) + "</div>";
    if (c.error) {
      return '<div class="card empty"><p class="error">' +
        esc(c.status === 403 ? t("forbidden") : c.error) + '</p>' +
        '<button type="button" class="btn" id="adminRetry">' + esc(t("retry")) + "</button></div>";
    }
    var d = c.data;
    switch (state.adminTab) {
      case "dashboard": return dashboardHTML(d);
      case "technicians-review": return techReviewHTML(asArray(d, ["technicians", "pending"]));
      case "bookings": return adminBookingsHTML(asArray(d, ["bookings"]));
      case "disputes": return adminDisputesHTML(asArray(d, ["disputes"]));
      case "payouts": return adminPayoutsHTML(asArray(d, ["stuck", "payouts"]));
      case "settings": return adminSettingsHTML(d || {});
      case "staff": return adminStaffHTML(asArray(d, ["staff", "members"]));
      case "reports": return adminReportsHTML(d || {});
      case "attendance": return adminAttendanceHTML(asArray(d, ["attendance"]));
      default: return genericDataHTML(d);
    }
  }
  function loadAdminTab(tab, quiet) {
    state.adminTab = tab;
    if (!quiet) { delete state.adminCache[tab]; if (state.view === "admin") render(); }
    var path = tab === "payouts" ? "/api/payments/release?action=status"
      : "/api/admin?action=" + encodeURIComponent(tab);
    return api(path).then(function (d) {
      state.adminCache[tab] = { data: d };
    }).catch(function (e) {
      state.adminCache[tab] = { error: e.message || t("errorGeneric"), status: e.status };
    }).then(function () { if (state.view === "admin" && !editingNow()) render(); });
  }
  function adminPayoutsHTML(list) {
    var head = '<div class="card"><div class="actions">' +
      '<button type="button" class="btn primary" id="processPayouts">' + esc(t("processPayouts")) + "</button>" +
      '<span class="muted">' + esc(list.length) + " " + esc(t("stuckPayouts")) + "</span></div></div>";
    if (!list.length) return head + '<div class="card empty" style="margin-top:14px"><p class="muted">' + esc(t("noData")) + "</p></div>";
    return head + '<div class="grid" style="margin-top:14px">' + list.map(function (x) {
      return '<article class="card"><h3>' + esc(x.kind || "") + ' <span class="pill amber">' +
        esc(statusLabel(x.status)) + "</span></h3>" +
        '<div class="kv"><span>' + esc(t("total")) + "</span><b>" + esc(fmtPi(x.amount_pi)) + "</b></div>" +
        '<div class="muted">' + esc(t("bookings")) + " #" + esc(x.booking_id || "—") +
          " · " + esc(statusLabel(x.booking_status || "")) +
          (x.recipient_username ? " · @" + esc(x.recipient_username) : "") + "</div>" +
        (x.blocked_reason ? '<p class="muted">' + esc(x.blocked_reason) + "</p>" : "") +
        (x.last_error ? '<p class="error">' + esc(x.last_error) + "</p>" : "") +
        (x.pi_payment_id ? '<div class="muted">Pi payment: ' + esc(x.pi_payment_id) + "</div>" : "") +
        (x.txid ? '<div class="muted">txid: ' + esc(x.txid) + "</div>" : "") +
        '<div class="muted">' + esc(t("attempts")) + ": " + esc(x.attempts || 0) + " · " +
          esc((x.updated_at || x.created_at) ? new Date(x.updated_at || x.created_at).toLocaleString(state.lang) : "") + "</div></article>";
    }).join("") + "</div>";
  }
  function barChartHTML(title, rows, labelKey, valueKey) {
    rows = Array.isArray(rows) ? rows : [];
    if (!rows.length) return "";
    var max = Math.max.apply(null, rows.map(function (r) { return num(r[valueKey], 0); }).concat([1]));
    return '<div class="card" style="margin-top:14px"><h3>' + esc(title) + "</h3>" + rows.map(function (r) {
      var v = num(r[valueKey], 0);
      return '<div class="kv"><span>' + esc(String(r[labelKey]).slice(0, 24)) + "</span><b>" + esc(v) + '</b></div>' +
        '<div style="height:10px;background:var(--line);border-radius:6px"><div style="height:10px;border-radius:6px;background:var(--teal,#0F766E);width:' +
        Math.round(v / max * 100) + '%"></div></div>';
    }).join("") + "</div>";
  }
  function dashboardHTML(d) {
    var src = (d && (d.counts || d.dashboard || d.stats)) || d || {};
    var entries = Object.keys(src).filter(function (k) {
      return typeof src[k] === "number" || typeof src[k] === "string";
    });
    if (!entries.length) return genericDataHTML(d);
    var series = (src.series_14d || []).map(function (x) {
      return { day: String(x.day).slice(5, 10), bookings: x.bookings }; });
    return '<div class="kpis">' + entries.map(function (k) {
      return '<div class="kpi"><span class="n">' + esc(src[k]) + '</span><span class="l">' +
        esc(k.replace(/_/g, " ")) + "</span></div>";
    }).join("") + "</div>" +
      barChartHTML(t("last14") + " · " + t("bookings"), series, "day", "bookings") +
      barChartHTML(t("bookings"), src.bookings_by_status, "status", "count") +
      barChartHTML(t("disputes"), src.disputes_by_stage, "stage", "count") +
      ((src.complaints || []).length ? '<div class="card" style="margin-top:14px"><h3>' + esc(t("complaints")) + "</h3>" +
        src.complaints.map(function (c) { return '<div class="kv"><span>★' + esc(c.stars) + " @" +
          esc(c.rater) + " → @" + esc(c.ratee) + "</span><b>" + esc(c.comment || "") + "</b></div>"; }).join("") + "</div>" : "") +
      ((src.recent_activity || []).length ? '<div class="card" style="margin-top:14px"><h3>' + esc(t("recentActivity")) + "</h3>" +
        src.recent_activity.map(function (a) { return '<div class="kv"><span>' + esc(a.username || "") +
          "</span><b>" + esc(String(a.action).replace(/_/g, " ")) + " · " +
          esc(a.created_at ? new Date(a.created_at).toLocaleString(state.lang) : "") + "</b></div>"; }).join("") + "</div>" : "");
  }
  function genericDataHTML(d) {
    var rows = asArray(d, ["rows", "reports", "attendance", "records"]);
    if (rows.length && typeof rows[0] === "object") {
      var keys = [];
      rows.forEach(function (r) { Object.keys(r).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); }); });
      keys = keys.slice(0, 8);
      return '<div class="card tbl-wrap"><table class="tbl"><thead><tr>' +
        keys.map(function (k) { return "<th>" + esc(k.replace(/_/g, " ")) + "</th>"; }).join("") +
        "</tr></thead><tbody>" + rows.map(function (r) {
          return "<tr>" + keys.map(function (k) {
            var v = r[k];
            return "<td>" + esc(v && typeof v === "object" ? JSON.stringify(v) : (v == null ? "—" : v)) + "</td>";
          }).join("") + "</tr>";
        }).join("") + "</tbody></table></div>";
    }
    if (d && typeof d === "object" && Object.keys(d).length) {
      return '<div class="card">' + Object.keys(d).map(function (k) {
        var v = d[k];
        return '<div class="kv"><span>' + esc(k.replace(/_/g, " ")) + "</span><b>" +
          esc(v && typeof v === "object" ? JSON.stringify(v) : v) + "</b></div>";
      }).join("") + "</div>";
    }
    return '<div class="card empty"><p class="muted">' + esc(t("noData")) + "</p></div>";
  }
  function techReviewHTML(list) {
    if (!list.length) return '<div class="card empty"><p class="muted">' + esc(t("noData")) + "</p></div>";
    return '<div class="grid">' + list.map(function (tech) {
      var id = pick(tech, "id", "technician_id", "user_uid", "uid");
      var docs = tech.documents || {};
      var docTxt = [pick(docs, "id_photo_ref"), pick(docs, "selfie_ref"), pick(docs, "trade_proof_ref"),
        pick(tech, "id_photo_ref"), pick(tech, "selfie_ref"), pick(tech, "trade_proof_ref")]
        .filter(Boolean).join(" · ");
      return '<article class="card"><h3>' +
        esc(pick(tech, "display_name", "full_name", "name", "username") || ("#" + id)) +
        ' <span class="pill amber">' + esc(statusLabel(pick(tech, "verification_status", "status") || "pending")) + "</span></h3>" +
        '<div class="muted">' + esc(tradeLabel(pick(tech, "trade"), pick(tech, "trade_name"))) +
          (pick(tech, "city") ? " · " + esc(tech.city) : "") +
          (pick(tech, "country") ? ", " + esc(tech.country) : "") +
          " · " + esc(fmtPi(pick(tech, "rate_pi_per_hour", "rate_pi"))) + "</div>" +
        (pick(tech, "contact_phone") ? '<div class="kv"><span>' + esc(t("phone")) + '</span><b><a href="tel:' +
          esc(tech.contact_phone) + '">' + esc(tech.contact_phone) + "</a></b></div>" : "") +
        (pick(tech, "years_experience") !== undefined ? '<div class="kv"><span>' + esc(t("yearsExp")) +
          "</span><b>" + esc(tech.years_experience) + "</b></div>" : "") +
        (pick(tech, "bio") ? '<p class="muted">' + esc(tech.bio) + "</p>" : "") +
        '<p class="muted">' + esc(t("documents")) + ": " + esc(docTxt || "—") + "</p>" +
        [["id_photo", "idPhotoFile"], ["selfie", "selfieFile"], ["trade_proof", "tradeProofFile"]]
          .filter(function (kv) { return docs[kv[0]]; }).map(function (kv) {
            return '<div class="kv"><span>' + esc(t(kv[1])) + '</span></div>' +
              '<img src="' + esc(docs[kv[0]]) + '" alt="" style="max-width:220px;max-height:220px;border-radius:12px" />';
          }).join("") +
        '<label class="f" for="verify-reason-' + esc(id) + '">' + esc(t("reason")) + "</label>" +
        '<input class="in" id="verify-reason-' + esc(id) + '" maxlength="500" />' +
        '<div class="actions">' +
          '<button type="button" class="btn small primary" data-verify="verified" data-id="' + esc(id) + '">' + esc(t("approve")) + "</button>" +
          '<button type="button" class="btn small" data-verify="rejected" data-id="' + esc(id) + '">' + esc(t("reject")) + "</button>" +
          '<button type="button" class="btn small danger" data-verify="suspended" data-id="' + esc(id) + '">' + esc(t("suspend")) + "</button>" +
        "</div></article>";
    }).join("") + "</div>";
  }
  function adminBookingsHTML(list) {
    if (!list.length) return '<div class="card empty"><p class="muted">' + esc(t("noData")) + "</p></div>";
    return '<div class="grid">' + list.map(function (b) {
      return '<article class="card"><h3>#' + esc(pick(b, "id", "booking_id")) +
        ' <span class="pill">' + esc(statusLabel(normStatus(b))) + "</span></h3>" +
        '<div class="muted">' + esc(tradeLabel(pick(b, "trade"), pick(b, "trade_name"))) +
          (pick(b, "city") ? " · " + esc(b.city) : "") + " · " + esc(fmtPi(pick(b, "total_pi", "amount_pi"))) + "</div>" +
        (pick(b, "description") ? '<p class="muted">' + esc(b.description) + "</p>" : "") +
        '<div class="muted">' + esc(pick(b,"customer_username")||"") + " → " + esc(pick(b,"technician_username")||"") +
          (pick(b,"scheduled_at") ? " · " + esc(new Date(b.scheduled_at).toLocaleString(state.lang)) : "") + "</div>" +
        timelineHTML(b) + '<div class="actions">' +
        (["requested","accepted","paid_held"].indexOf(normStatus(b)) >= 0
          ? '<button type="button" class="btn small danger" data-abook="cancel" data-id="' + esc(pick(b,"id")) + '">' + esc(t("cancel")) + "</button>" : "") +
        (normStatus(b) === "requested"
          ? '<button type="button" class="btn small" data-abook="expire" data-id="' + esc(pick(b,"id")) + '">' + esc(t("expire")) + "</button>" : "") +
        (normStatus(b) === "work_done"
          ? '<button type="button" class="btn small primary" data-abook="release" data-id="' + esc(pick(b,"id")) + '">' + esc(t("release")) + "</button>" : "") +
        "</div></article>";
    }).join("") + "</div>";
  }
  function adminDisputesHTML(list) {
    if (!list.length) return '<div class="card empty"><p class="muted">' + esc(t("noData")) + "</p></div>";
    return '<p class="notice">' + esc(t("aiNote")) + '</p><div class="grid" style="margin-top:14px">' +
      list.map(function (d) {
        var id = pick(d, "id", "dispute_id");
        var ai = pick(d, "ai_recommendation", "recommendation");
        return '<article class="card"><h3>#' + esc(id) +
          ' <span class="pill amber">' + esc(statusLabel(pick(d, "status") || "open")) + "</span></h3>" +
          '<div class="muted">' + esc(t("bookings")) + " #" + esc(pick(d, "booking_id") || "—") +
            (d.customer_username ? " · @" + esc(d.customer_username) + " → @" + esc(d.technician_username || "") : "") +
            (d.booking_total_pi ? " · " + esc(fmtPi(d.booking_total_pi)) : "") + "</div>" +
          (d.escalated_to_admin ? '<p class="notice">' + esc(t("escalatedAdmin")) + "</p>" : "") +
          (d.evidence_deadline_at && d.status === "open" ? '<p class="muted">' + esc(t("evidenceDeadline")) + ": " +
            esc(new Date(d.evidence_deadline_at).toLocaleString(state.lang)) + "</p>" : "") +
          (pick(d, "reason") ? "<p>" + esc(d.reason) + "</p>" : "") + evidenceHTML(d.evidence) +
          (ai ? '<p class="notice">' + esc(t("aiRecommended")) + ": " + esc(typeof ai === "object" ? JSON.stringify(ai) : ai) + "</p>" : "") +
          '<div class="actions"><button type="button" class="btn small" data-reqev="' + esc(id) + '">' +
            esc(t("requestEvidence")) + '</button><button type="button" class="btn small" data-ai="' + esc(id) + '">' +
            esc(t("aiRecommend")) + '</button></div><div id="ai-' + esc(id) + '"></div>' +
          '<form class="decideForm" data-id="' + esc(id) + '">' +
          '<label class="f">' + esc(t("finalDecision")) + '</label>' +
          '<select class="in" name="decision">' +
            '<option value="release">' + esc(t("release")) + "</option>" +
            '<option value="full_refund">' + esc(t("fullRefund")) + "</option>" +
            '<option value="partial_refund">' + esc(t("partialRefund")) + "</option></select>" +
          '<div class="row2"><div><label class="f">' + esc(t("refundAmount")) + '</label>' +
            '<input class="in" name="refund" type="number" min="0" step="0.01" /></div>' +
          '<div><label class="f">' + esc(t("reason")) + '</label>' +
            '<input class="in" name="reason" /></div></div>' +
          '<div class="actions"><button type="submit" class="btn small primary">' + esc(t("finalDecision")) + "</button></div></form>" +
          "</article>";
      }).join("") + "</div>";
  }
  function adminSettingsHTML(d) {
    var s = (d && d.settings) || d || {};
    applySettings(s);
    var v = state.settings;
    return '<form id="settingsForm" class="card"><div class="row2">' +
      '<div><label class="f" for="setCommission">' + esc(t("commission")) + '</label>' +
        '<input class="in" id="setCommission" type="number" value="10" disabled readonly /></div>' +
      '<div><label class="f" for="setGuarantee">' + esc(t("guaranteeDays")) + '</label>' +
        '<input class="in" id="setGuarantee" type="number" value="14" disabled readonly /></div>' +
      '<div><label class="f" for="setAccept">' + esc(t("acceptHours")) + '</label>' +
        '<input class="in" id="setAccept" type="number" min="1" step="1" value="' + esc(v.acceptHours) + '" /></div>' +
      '<div><label class="f" for="setAuto">' + esc(t("autoReleaseHours")) + '</label>' +
        '<input class="in" id="setAuto" type="number" min="1" step="1" value="' + esc(v.autoReleaseHours) + '" /></div></div>' +
      '<div class="actions"><button type="submit" class="btn primary">' + esc(t("save")) + "</button></div></form>";
  }
  function permCheckboxes(selected, prefix) {
    selected = Array.isArray(selected) ? selected : [];
    return '<div class="perm-grid">' + PERMISSIONS.map(function (p) {
      return '<label><input type="checkbox" class="' + prefix + '" value="' + p + '"' +
        (selected.indexOf(p) >= 0 ? " checked" : "") + " /> " + esc(p) + "</label>";
    }).join("") + "</div>";
  }
  function adminStaffHTML(list) {
    var form = '<form id="staffForm" class="card"><h3>' + esc(t("addStaff")) + '</h3><div class="row3">' +
      '<div><label class="f" for="stUid">' + esc(t("piUid")) + '</label><input class="in" id="stUid" required /></div>' +
      '<div><label class="f" for="stName">' + esc(t("name")) + '</label><input class="in" id="stName" /></div>' +
      '<div><label class="f" for="stRole">' + esc(t("role")) + '</label><select class="in" id="stRole">' +
        '<option value="admin">admin</option><option value="support">support</option>' +
        '<option value="operations">operations</option></select></div></div>' +
      '<label class="f">' + esc(t("permissions")) + "</label>" + permCheckboxes([], "newPerm") +
      '<div class="actions"><button type="submit" class="btn primary">' + esc(t("save")) + "</button></div></form>";
    var rows = list.length ? '<div class="grid" style="margin-top:14px">' + list.map(function (m) {
      var id = pick(m, "id", "staff_id", "pi_uid", "uid");
      return '<article class="card"><h3>' + esc(pick(m, "name", "username") || id) +
        ' <span class="pill">' + esc(pick(m, "role") || "") + "</span></h3>" +
        '<div class="muted">' + esc(pick(m, "pi_uid", "uid") || "") + "</div>" +
        '<label class="f">' + esc(t("permissions")) + "</label>" +
        permCheckboxes(m.permissions, "perm-" + id) +
        '<div class="actions"><button type="button" class="btn small" data-perms="' + esc(id) + '">' +
        esc(t("save")) + "</button></div></article>";
    }).join("") + "</div>"
      : '<div class="card empty" style="margin-top:14px"><p class="muted">' + esc(t("noData")) + "</p></div>";
    return form + rows;
  }
  function adminReportsHTML(d) {
    var r = d.reports || d;
    var byStatus = asArray(r, ["bookings_by_status"]);
    var techs = asArray(r, ["technicians"]);
    if (!byStatus.length && !techs.length) return '<div class="card empty"><p class="muted">' + esc(t("noData")) + "</p></div>";
    return '<div class="card"><h3>' + esc(t("bookings")) + '</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>' +
      esc(t("status")) + "</th><th>#</th><th>Pi</th></tr></thead><tbody>" +
      byStatus.map(function(x){ return "<tr><td>" + esc(statusLabel(x.status)) + "</td><td>" + esc(x.count) +
        "</td><td>" + esc(fmtPi(x.total_pi)) + "</td></tr>"; }).join("") +
      "</tbody></table></div></div>" +
      '<div class="card" style="margin-top:14px"><h3>' + esc(t("techReview")) + '</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>' +
      esc(t("name")) + "</th><th>" + esc(t("completedJobs")) + "</th><th>" + esc(t("earnings")) + "</th><th>★</th></tr></thead><tbody>" +
      techs.map(function(x){ return "<tr><td>@" + esc(x.username) + "</td><td>" + esc(x.completed_jobs) +
        "</td><td>" + esc(fmtPi(x.earned_pi)) + "</td><td>" +
        (x.average_rating == null ? "—" : esc(Number(x.average_rating).toFixed(1))) + "</td></tr>"; }).join("") +
      "</tbody></table></div></div>";
  }
  function adminAttendanceHTML(list) {
    if (!list.length) return '<div class="card empty"><p class="muted">' + esc(t("noData")) + "</p></div>";
    return '<div class="card tbl-wrap"><table class="tbl"><thead><tr><th>' + esc(t("name")) + "</th><th>" +
      esc(t("status")) + "</th><th>" + esc(t("scheduled")) + "</th></tr></thead><tbody>" +
      list.map(function(x){ return "<tr><td>@" + esc(x.username || "") + "</td><td>" +
        esc(String(x.action || "").replace(/_/g, " ")) + "</td><td>" +
        esc(x.created_at ? new Date(x.created_at).toLocaleString(state.lang) : "—") + "</td></tr>"; }).join("") +
      "</tbody></table></div>";
  }
  function bindAdmin() {
    $$("[data-atab]").forEach(function (b) {
      b.addEventListener("click", function () { loadAdminTab(b.getAttribute("data-atab")); });
    });
    var retry = $("#adminRetry");
    if (retry) retry.addEventListener("click", function () { loadAdminTab(state.adminTab); });
    var pp = $("#processPayouts");
    if (pp) pp.addEventListener("click", function () {
      pp.disabled = true;
      api("/api/payments/release?action=process-payouts", { method: "POST", body: {} })
        .then(function (d) {
          toast(t("processPayouts") + ": " + (d.completed || 0) + "/" + (d.processed || 0));
          loadAdminTab("payouts");
        })
        .catch(function (e) { pp.disabled = false; toast(e.message || t("errorGeneric"), true); });
    });
    $$("[data-verify]").forEach(function (b) {
      b.addEventListener("click", function () {
        b.disabled = true;
        var reasonEl = document.getElementById("verify-reason-" + b.getAttribute("data-id"));
        api("/api/admin?action=verify-technician", { method: "POST", body: {
          technician_id: b.getAttribute("data-id"),
          decision: b.getAttribute("data-verify"),
          reason: reasonEl ? reasonEl.value.trim() : ""
        }}).then(function () { loadAdminTab("technicians-review"); })
          .catch(function (e) { b.disabled = false; toast(e.message || t("errorGeneric"), true); });
      });
    });
    $$("[data-abook]").forEach(function (b) {
      b.addEventListener("click", function () {
        b.disabled = true;
        api("/api/admin?action=booking-action", { method: "POST", body: {
          booking_id: b.getAttribute("data-id"), booking_action: b.getAttribute("data-abook")
        }}).then(function () { toast(t("save")); loadAdminTab("bookings"); })
          .catch(function (e) { b.disabled = false; toast(e.message || t("errorGeneric"), true); });
      });
    });
    $$("[data-reqev]").forEach(function (b) {
      b.addEventListener("click", function () {
        b.disabled = true;
        api("/api/disputes?action=request-evidence", { method: "POST", body: { dispute_id: b.getAttribute("data-reqev"), hours: 72 } })
          .then(function () { toast(t("requestEvidence")); loadAdminTab("disputes"); })
          .catch(function (e) { b.disabled = false; toast(e.message || t("errorGeneric"), true); });
      });
    });
    $$("[data-ai]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-ai");
        b.disabled = true;
        api("/api/disputes?action=ai-recommend", { method: "POST", body: { dispute_id: id } })
          .then(function (d) {
            var rec = pick(d || {}, "recommendation", "ai_recommendation", "summary", "result") || d;
            var box = document.getElementById("ai-" + id);
            if (box) box.innerHTML = '<p class="notice">' +
              esc(d.escalated_to_admin ? t("escalatedAdmin") + " " : "") +
              esc(d.note || (typeof rec === "object" ? JSON.stringify(rec) : rec)) + "</p>";
            if (d.escalated_to_admin) loadAdminTab("disputes", true);
          })
          .catch(function (e) { toast(e.message || t("errorGeneric"), true); })
          .then(function () { b.disabled = false; });
      });
    });
    $$(".decideForm").forEach(function (f) {
      f.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var decision = f.querySelector('[name="decision"]').value;
        var refund = f.querySelector('[name="refund"]').value;
        api("/api/admin?action=decide-dispute", { method: "POST", body: {
          dispute_id: f.getAttribute("data-id"),
          decision: decision,
          refund_amount_pi: refund === "" ? null : num(refund, 0),
          reason: f.querySelector('[name="reason"]').value.trim()
        }}).then(function () { toast(t("finalDecision")); loadAdminTab("disputes"); })
          .catch(function (e) { toast(e.message || t("errorGeneric"), true); });
      });
    });
    var sf = $("#settingsForm");
    if (sf) sf.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var commission = num($("#setCommission").value, state.settings.commission);
      api("/api/admin?action=update-settings", { method: "POST", body: { settings: {
        accept_window_hours: num($("#setAccept").value, state.settings.acceptHours),
        auto_release_hours: num($("#setAuto").value, state.settings.autoReleaseHours)
      } }}).then(function () {
        toast(t("save"));
        return loadBootstrap().then(function () { render(); });
      }).catch(function (e) { toast(e.message || t("errorGeneric"), true); });
    });
    var staffForm = $("#staffForm");
    if (staffForm) staffForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var perms = $$(".newPerm").filter(function (c) { return c.checked; })
        .map(function (c) { return c.value; });
      api("/api/admin?action=upsert-staff", { method: "POST", body: {
        pi_uid: $("#stUid").value.trim(), username: $("#stName").value.trim(),
        role: $("#stRole").value, permissions: perms
      }}).then(function () { toast(t("save")); loadAdminTab("staff"); })
        .catch(function (e) { toast(e.message || t("errorGeneric"), true); });
    });
    $$("[data-perms]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-perms");
        var perms = $$(".perm-" + CSS.escape(id)).filter(function (c) { return c.checked; })
          .map(function (c) { return c.value; });
        b.disabled = true;
        api("/api/admin?action=set-permissions", { method: "POST", body: {
          user_id: id, permissions: perms
        }}).then(function () { toast(t("save")); })
          .catch(function (e) { toast(e.message || t("errorGeneric"), true); })
          .then(function () { b.disabled = false; });
      });
    });
  }

  /* ---------- Pi Ads (official formats) ---------- */
  // Interstitial: at most once per 4 hours, only after a booking request
  // was sent, using Pi's advanced isAdReady/requestAd/showAd flow; the cap
  // starts only after AD_CLOSED. Banner is portal-controlled Loading
  // Banner Ads only (not Pi SDK), so no in-app banner slot is invented.
  // No rewarded ads (no reward system). Any failure is silent.
  var tfAdInFlight = false;
  function maybeShowAd() {
    try {
      if (tfAdInFlight || !window.Pi || !window.Pi.Ads || typeof window.Pi.Ads.showAd !== "function" || !window.Pi.nativeFeaturesList) return;
      var last = Number(localStorage.getItem("tf_last_ad") || 0);
      if (Date.now() - last < 4 * 3600 * 1000) return;
      tfAdInFlight = true;
      window.Pi.nativeFeaturesList().then(function (features) {
        if (!features || features.indexOf("ad_network") === -1) return null;
        var show = function () { return window.Pi.Ads.showAd("interstitial"); };
        if (typeof window.Pi.Ads.isAdReady !== "function") return show();
        return window.Pi.Ads.isAdReady("interstitial").then(function (ready) {
          if (ready && ready.ready === true) return show();
          if (typeof window.Pi.Ads.requestAd !== "function") return null;
          return window.Pi.Ads.requestAd("interstitial").then(function (req) {
            return req && req.result === "AD_LOADED" ? show() : null;
          });
        });
      }).then(function (res) {
        if (res && res.result === "AD_CLOSED") localStorage.setItem("tf_last_ad", String(Date.now()));
      }).catch(function () {}).then(function () { tfAdInFlight = false; });
    } catch (e) { tfAdInFlight = false; }
  }

  /* ---------- Pi auth (Sign in with Pi only) ---------- */
  function piInit() {
    if (!window.Pi || !state.bootstrapDone || !state.payments.appNetwork) return false;
    if (!state.piReady) {
      window.Pi.init({ version: "2.0", sandbox: state.payments.appNetwork === "testnet" });
      state.piReady = true;
    }
    return true;
  }
  function signIn(manual) {
    state.walletReauthTried = true;
    if (!state.bootstrapDone) return Promise.resolve();
    if (!window.Pi) { toast(t("piUnavailable"), true); return Promise.resolve(); }
    if (!piInit()) { toast(t("piNotReady"), true); return Promise.resolve(); }
    var btn = $("#signInBtn"); if (btn) btn.disabled = true;
    return Promise.race([
      window.Pi.authenticate(["username", "payments", "wallet_address"], onIncompletePayment),
      new Promise(function (_, reject) {
        setTimeout(function () { reject(new Error(t("piTimeout"))); }, 15000);
      })
    ])
      .then(function (auth) {
        var user = (auth && auth.user) || {};
        return api("/api/auth?action=verify", { method: "POST", body: {
          access_token: auth && auth.accessToken,
          pi_uid: user.uid || null,
          wallet_address: user.wallet_address || user.walletAddress || null
        }});
      })
      .then(function (res) {
        if (res && res.session_token) { try { localStorage.setItem("tf_session_token", res.session_token); } catch (e) {} }
        return loadMe();
      })
      .then(function () {
        render();
        if (state.payments.configured && state.me && !state.me.wallet_address) {
          // Not an error: Pi returns no wallet_address when consent was
          // declined or the account has no active wallet yet (e.g. KYC
          // incomplete). The wallet banner keeps an Approve button; only
          // explain after a manual tap, never a red dead-end toast.
          if (manual) toast(t("walletPermNone"));
        } else toast(t("signedIn") + (state.me && state.me.username ? " @" + state.me.username : ""));
        if (state.view === "bookings") loadBookings();
        if (state.view === "tech") { loadMyTech(); loadBookings(true); }
      })
      .catch(function (e) { toast((e && e.message) || t("errorGeneric"), true); })
      .then(function () { var b = $("#signInBtn"); if (b) b.disabled = !state.bootstrapDone; });
  }
  // A restored localStorage session never calls Pi.authenticate, so a user
  // who signed in before wallet_address was requested would never see the
  // consent prompt and A2U payouts would fail missing_scope. Auto re-auth
  // once per device only; after that the wallet banner's Approve button is
  // the way back, so users without an active wallet are not prompted (or
  // error-toasted) on every page load.
  function ensureWalletScope() {
    if (!state.payments.configured || !state.me || state.me.wallet_address || state.walletReauthTried) return Promise.resolve();
    if (!window.Pi || !state.bootstrapDone) return Promise.resolve();
    try {
      if (localStorage.getItem("tf_wallet_reauth_done")) return Promise.resolve();
      localStorage.setItem("tf_wallet_reauth_done", "1");
    } catch (e) {}
    return signIn();
  }
  function signOut() {
    api("/api/auth?action=logout", { method: "POST", body: {} })
      .catch(function () {})
      .then(function () {
        try { localStorage.removeItem("tf_session_token"); } catch (e) {}
        state.me = null; state.myTech = null; state.bookings = [];
        state.permissions = []; state.adminCache = {};
        if (state.view === "admin") state.view = "home";
        render();
      });
  }

  /* ---------- init ---------- */
  function init() {
    var sel = $("#langSelect");
    sel.innerHTML = window.TF_LANGS.map(function (l) {
      return '<option value="' + l.code + '">' + esc(l.name) + "</option>";
    }).join("");
    sel.value = state.lang;
    function setLang(code) {
      state.lang = code;
      localStorage.setItem("tf_lang", state.lang);
      render();
    }
    sel.addEventListener("change", function () { setLang(sel.value); });
    $$("[data-set-lang]").forEach(function (b) {
      b.addEventListener("click", function () { setLang(b.getAttribute("data-set-lang")); });
    });
    document.addEventListener("input", function (ev) {
      var box = ev.target.closest ? ev.target.closest("[data-trade-search]") : null;
      if (!box) return;
      var sel = document.getElementById(box.getAttribute("data-trade-search"));
      if (!sel) return;
      var q = box.value.trim().toLowerCase();
      Array.prototype.forEach.call(sel.querySelectorAll("option"), function (o) {
        o.hidden = !!q && o.value && (o.getAttribute("data-search") || "").indexOf(q) < 0 &&
          o.textContent.toLowerCase().indexOf(q) < 0;
      });
      Array.prototype.forEach.call(sel.querySelectorAll("optgroup"), function (g) {
        g.hidden = !Array.prototype.some.call(g.querySelectorAll("option"), function (o) { return !o.hidden; });
      });
    });
    $("#signInBtn").addEventListener("click", signIn);
    $("#signOutBtn").addEventListener("click", signOut);
    $("#brandBtn").addEventListener("click", function () { go("home"); });
    $("#modalClose").addEventListener("click", closeModal);
    $("#modal").addEventListener("click", function (ev) {
      if (ev.target === ev.currentTarget) closeModal();
    });

    render();
    setInterval(function () {
      if (document.hidden || !state.me) return;
      loadBookings(true);
      loadNotifications();
      if (state.view === "bookings") loadDisputes();
      else if (state.view === "tech") loadMyTech();
      else if (state.view === "admin" && isAdmin()) loadAdminTab(state.adminTab, true);
    }, 30000);
    Promise.all([loadBootstrap(), loadCatalog()])
      .then(function () { return loadMe(); })
      .then(function () { return ensureWalletScope(); })
      .then(function () {
        if (state.filters.country) return loadCities(state.filters.country);
      })
      .then(function () {
        render();
        loadTechs();
        if (state.me) { loadBookings(true); loadMyTech(); loadDisputes(); loadNotifications(); }
      });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
