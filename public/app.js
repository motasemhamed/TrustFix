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
    else if (state.view === "customer") { app.innerHTML = homeHTML(); bindHome(); }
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
               accent: ["teal","amber","navy","purple"].indexOf(p.accent) >= 0 ? p.accent : "teal" };
    } catch (e) { return { theme: "system", accent: "teal" }; }
  }
  function applyPrefs() {
    var p = prefs(), root = document.documentElement;
    if (p.theme === "system") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", p.theme);
    if (p.accent === "teal") root.removeAttribute("data-accent"); else root.setAttribute("data-accent", p.accent);
  }
  function savePrefs(p) { try { localStorage.setItem("tf_prefs", JSON.stringify(p)); } catch (e) {} applyPrefs(); }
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
      '<p class="muted">' + esc(t("prefsSaved")) + "</p></div></section>";
  }
  function bindPreferences() {
    $$("[data-pref-theme]").forEach(function (b) { b.addEventListener("click", function () {
      var p = prefs(); p.theme = b.getAttribute("data-pref-theme"); savePrefs(p); render(); }); });
    $$("[data-pref-accent]").forEach(function (b) { b.addEventListener("click", function () {
      var p = prefs(); p.accent = b.getAttribute("data-pref-accent"); savePrefs(p); render(); }); });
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
          esc([pick(b, "address"), pick(b, "district"), pick(b, "city")].filter(Boolean).join(" · ")) +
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
  function roleHTML() {
    var brand = $(".brand-logo");
    var logoSrc = brand ? brand.getAttribute("src") : "";
    var loc = state.locate;
    var locateCard = "";
    if (loc.status && loc.status !== "locating") {
      locateCard = '<div class="card locate-card" id="locateCard">' +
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
      locateCard +
      '<div class="role-signin">' +
        '<div class="lang-toggle" role="group" aria-label="Language / اللغة" style="justify-self:center">' +
          '<button type="button" class="lang-btn' + (state.lang === "ar" ? " on" : "") + '" data-role-lang="ar">عربي</button>' +
          '<button type="button" class="lang-btn' + (state.lang === "en" ? " on" : "") + '" data-role-lang="en">English</button>' +
        "</div>" +
        (state.me ? "" : '<button type="button" class="btn primary block" id="roleSignIn"' +
          (state.bootstrapDone ? "" : " disabled") + ">" + esc(t("signIn")) + "</button>") +
      "</div></section>";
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
          if (state.view === "home") render();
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
    var si = $("#roleSignIn"); if (si) si.addEventListener("click", signIn);
    $$("[data-role-lang]").forEach(function (b) {
      b.addEventListener("click", function () {
        var head = document.querySelector('[data-set-lang="' + b.getAttribute("data-role-lang") + '"]');
        if (head) head.click();
      });
    });
  }

  /* ---------- home / finder ---------- */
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

  function homeHTML() {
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

    return '<section class="view">' +
      '<div class="hero"><div>' +
        "<h1>" + esc(t("heroTitle")) + "</h1>" +
        '<p class="lede">' + esc(t("heroLede")) + "</p>" +
        '<div class="actions"><button type="button" class="btn primary" id="heroFind">' + esc(t("findTech")) + "</button>" +
        '<button type="button" class="btn amber" id="heroTech">' + esc(t("becomeTech")) + "</button></div>" +
        '<div class="feats"><span class="pill">' + esc(s.guaranteeDays + "d · " + t("guaranteeFact").split(";")[0]) + "</span>" +
        '<span class="pill amber">' + esc(t("commissionFact")) + "</span></div>" +
      '</div><div><img class="hero-logo" src="assets/trustfix-logo.svg" alt="TrustFix" /></div></div>' +

      "<h2>" + esc(t("howTitle")) + '</h2><div class="steps">' +
        [1, 2, 3, 4].map(function (n) {
          return '<div class="step"><b>' + esc(t("step" + n + "t")) + "</b><p>" + esc(t("step" + n)) + "</p></div>";
        }).join("") +
      "</div>" +

      "<h2>" + esc(t("factsTitle")) + '</h2><div class="card"><ul class="facts">' +
        "<li>" + esc(t("commissionFact")) + "</li>" +
        "<li>" + esc(t("guaranteeFact")) + "</li>" +
        "<li>" + esc(t("acceptFact")) + "</li>" +
        "<li>" + esc(t("autoReleaseFact")) + "</li>" +
        "<li>" + esc(t("noCancelFee")) + "</li>" +
      "</ul></div>" +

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
      "<div>" + ratingHTML + "</div>" +
      '<div class="muted">' + esc(jobs) + " " + esc(t("completedJobs")) +
        (years !== undefined ? " · " + esc(years) + " " + esc(t("yearsExp")) : "") + "</div>" +
      (pick(tech, "bio") ? '<p class="muted">' + esc(tech.bio) + "</p>" : "") +
      '<div class="actions"><span class="price">' + esc(fmtPi(rate)) +
        " <small>" + esc(t("perHour").replace("Pi ", "")) + "</small></span>" +
        '<button type="button" class="btn" data-details="' + esc(id) + '">' + esc(t("details")) + "</button>" +
        '<button type="button" class="btn ghost" data-compare="' + esc(id) + '" aria-pressed="' +
          (state.compare.indexOf(String(id)) >= 0) + '">' + esc(t("compare")) +
          (state.compare.indexOf(String(id)) >= 0 ? " ✓" : "") + "</button>" +
        '<button type="button" class="btn primary" data-book="' + esc(id) + '">' + esc(t("book")) + "</button></div>" +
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
      openModal(name,
        (photo ? '<img src="' + esc(photo) + '" alt="" style="width:120px;height:120px;object-fit:cover;border-radius:16px" />' : "") +
        '<div class="muted">' + esc(tradeLabel(pick(d,"trade"), pick(d,"trade_name"))) +
          (pick(d,"area") ? " · " + esc(d.area) : "") + (pick(d,"city") ? " · " + esc(d.city) : "") +
          (pick(d,"country") ? ", " + esc(d.country) : "") + "</div>" +
        '<div class="kv"><span>' + esc(t("rate")) + "</span><b>" + esc(fmtPi(pick(d,"rate_pi_per_hour"))) + " " + esc(t("perHour")) + "</b></div>" +
        '<div class="kv"><span>' + esc(t("earliestVisit")) + "</span><b>" +
          (pick(d,"next_available_at") ? esc(new Date(d.next_available_at).toLocaleString(state.lang)) : "—") + "</b></div>" +
        (pick(d,"availability_note") ? '<p class="muted">' + esc(d.availability_note) + "</p>" : "") +
        '<div class="kv"><span>' + esc(t("contact")) + "</span><b>" +
          (pick(d,"contact_phone") ? '<a href="tel:' + esc(d.contact_phone) + '">' + esc(d.contact_phone) + "</a>" : "—") + "</b></div>" +
        '<div class="kv"><span>★</span><b>' + (avg !== undefined && count ? esc(Number(avg).toFixed(1)) + " (" + esc(count) + ")" : esc(t("noRatings"))) + "</b></div>" +
        '<div class="kv"><span>' + esc(t("completedJobs")) + "</span><b>" + esc(num(pick(d,"completed_jobs"),0)) + "</b></div>" +
        ((d.extra_trades || []).length ? '<div class="kv"><span>' + esc(t("extraTrades")) + "</span><b>" +
          esc(d.extra_trades.map(function (x) { return tradeLabel(x); }).join(" · ")) + "</b></div>" : "") +
        ((d.service_areas || []).length ? '<div class="kv"><span>' + esc(t("serviceAreas")) + "</span><b>" +
          esc(d.service_areas.join(" · ")) + "</b></div>" : "") +
        (d.facebook_url ? '<div class="kv"><span>Facebook</span><b><a href="' + esc(d.facebook_url) +
          '" target="_blank" rel="noopener">' + esc(d.facebook_url) + "</a></b></div>" : "") +
        (d.telegram_url ? '<div class="kv"><span>Telegram</span><b><a href="' + esc(d.telegram_url) +
          '" target="_blank" rel="noopener">' + esc(d.telegram_url) + "</a></b></div>" : "") +
        (pick(d,"pi_uid","user_uid") ? '<div class="kv"><span>' + esc(t("piUid")) + "</span><b>" +
          esc(pick(d,"pi_uid","user_uid")) + "</b></div>" : "") +
        (pick(d,"bio") ? "<p>" + esc(d.bio) + "</p>" : "") +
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
        '<div class="actions"><button type="button" class="btn primary" id="detailBook">' + esc(t("book")) + "</button></div>");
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
  function bindHome() {
    bindTechResults();
    $("#heroFind").addEventListener("click", function () {
      var el = $("#finderTitle"); if (el) el.scrollIntoView({ behavior: "smooth" });
    });
    $("#heroTech").addEventListener("click", function () { go("tech"); });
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
    openModal(t("bookingTitle"),
      '<p class="muted">' + esc(name) + " · " + esc(tradeLabel(pick(tech, "trade"), pick(tech, "trade_name"))) + "</p>" +
      '<form id="bookingForm">' +
      '<label class="f">' + esc(t("calPickSlot")) + '</label>' +
      '<p class="muted">' + esc(t("calCustomerHint")) + "</p>" +
      '<div class="cal" id="bCal"><span class="spinner"></span> ' + esc(t("loading")) + "</div>" +
      '<div class="kv"><span>' + esc(t("calSelected")) + '</span><b id="bSelected">' +
        (selectedIso ? esc(new Date(selectedIso).toLocaleString(state.lang)) : "—") + "</b></div>" +
      '<div><label class="f" for="bHours">' + esc(t("hours")) + '</label>' +
        '<input class="in" id="bHours" type="number" min="0.5" max="24" step="0.5" value="' + esc(prefill && prefill.hours ? prefill.hours : 1) + '" required /></div>' +
      (pick(state.me, "phone") ? "" :
        '<label class="f" for="bPhone">' + esc(t("phone")) + '</label>' +
        '<input class="in" id="bPhone" type="tel" required maxlength="40" />') +
      '<label class="f" for="bDesc">' + esc(t("description")) + '</label>' +
        '<textarea class="in" id="bDesc" required maxlength="1000">' + esc(prefill && prefill.description ? prefill.description : "") + "</textarea>" +
      '<label class="f" for="bDistrict">' + esc(t("district")) + '</label>' +
        '<input class="in" id="bDistrict" list="districtList" maxlength="120" value="' +
        esc(state.filters.area || pick(tech, "area") || "") + '" />' +
      '<label class="f" for="bAddr">' + esc(t("address")) + '</label>' +
        '<input class="in" id="bAddr" required maxlength="300" />' +
      "<h3 style=\"margin-top:18px\">" + esc(t("pricePreview")) + "</h3>" +
      '<div class="kv"><span>' + esc(t("rate")) + "</span><b>" + esc(fmtPi(rate)) + "</b></div>" +
      '<div class="kv"><span>' + esc(t("customerFee")) + "</span><b>" + esc(fmtPi(0)) + "</b></div>" +
      (prefill && prefill.previous_total_pi ? '<div class="kv"><span>' + esc(t("previousTotal")) + "</span><b>" + esc(fmtPi(prefill.previous_total_pi)) + "</b></div>" : "") +
      '<div class="kv"><span>' + esc(t("totalHeld")) + '</span><b id="bTotal">' + esc(fmtPi(rate * num(prefill && prefill.hours, 1))) + "</b></div>" +
      '<p class="notice" style="margin-top:14px">' + esc(t("bookingNote")) +
        (state.payments.configured ? "" : " " + esc(t("payDisabledNote"))) + "</p>" +
      '<p class="error" id="bErr"></p>' +
      '<div class="actions"><button type="submit" class="btn primary" id="bSubmit">' + esc(t("submitRequest")) + "</button>" +
      '<button type="button" class="btn ghost" id="bCancel">' + esc(t("cancel")) + "</button></div></form>");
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
      var btn = $("#bSubmit"); btn.disabled = true;
      api("/api/bookings?action=create", { method: "POST", body: {
        technician_id: techId,
        previous_booking_id: prefill && prefill.previous_booking_id ? prefill.previous_booking_id : undefined,
        scheduled_at: whenIso,
        hours: num(hoursEl.value, 1),
        description: $("#bDesc").value.trim(),
        district: $("#bDistrict") ? $("#bDistrict").value.trim() : "",
        address: $("#bAddr").value.trim(),
        phone: $("#bPhone") ? $("#bPhone").value.trim() : (state.me.phone || undefined)
      }}).then(function () {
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
      (pick(b, "address") ? '<div class="kv"><span>' + esc(t("address")) + "</span><b>" + esc(b.address) + "</b></div>" : "") +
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
            previous_total_pi: bk.total_pi, previous_booking_id: bk.id }); return;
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

  /* ---------- Pi Ads (interstitial, natural transition only) ---------- */
  // Shown at most once per 4 hours, only after a booking request was sent.
  // Any failure (outside Pi Browser, no ad_network, no fill) is silent.
  function maybeShowAd() {
    try {
      if (!window.Pi || !window.Pi.Ads || !window.Pi.nativeFeaturesList) return;
      var last = Number(localStorage.getItem("tf_last_ad") || 0);
      if (Date.now() - last < 4 * 3600 * 1000) return;
      window.Pi.nativeFeaturesList().then(function (features) {
        if (!features || features.indexOf("ad_network") === -1) return;
        localStorage.setItem("tf_last_ad", String(Date.now()));
        return window.Pi.Ads.showAd("interstitial");
      }).catch(function () {});
    } catch (e) {}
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
