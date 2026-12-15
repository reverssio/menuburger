(function () {
  var THEME_KEY = "menuburger_ui_prefs_v1";
  var COOKIE_KEY = "mb_ui_prefs";
  var validThemes = { "default": true, "liquid-glass": true, "dark": true };
  var validMotions = { "system": true, "reduce": true, "no-preference": true };
  var validModes = { "pickup": true, "delivery": true };

  function toTs(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  function readLocal() {
    try {
      var raw = window.localStorage.getItem(THEME_KEY);
      if (!raw) return null;
      var p = JSON.parse(raw);
      return p && typeof p === "object" ? p : null;
    } catch (e) {
      return null;
    }
  }

  function readCookie() {
    try {
      var str = document.cookie || "";
      if (!str) return null;
      var parts = str.split(";");
      for (var i = 0; i < parts.length; i += 1) {
        var seg = parts[i].trim();
        if (seg.indexOf(COOKIE_KEY + "=") === 0) {
          var val = decodeURIComponent(seg.slice(COOKIE_KEY.length + 1));
          var p = JSON.parse(val);
          return p && typeof p === "object" ? p : null;
        }
      }
    } catch (e) {}
    return null;
  }

  function writeCookie(obj) {
    try {
      var payload = encodeURIComponent(JSON.stringify({
        t: obj.themePref,
        m: obj.motionPref,
        s: obj.defaultServiceMode,
        tu: obj.themeUpdatedAt,
        mu: obj.motionUpdatedAt,
        su: obj.modeUpdatedAt
      }));
      var secure = window.location && window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = COOKIE_KEY + "=" + payload + "; Path=/; Max-Age=31536000; SameSite=Lax" + secure;
    } catch (e) {}
  }

  var loc = readLocal();
  var ck = readCookie();

  var lTheme = loc && validThemes[loc.themePref] ? loc.themePref : null;
  var cTheme = ck && validThemes[ck.t || ck.themePref] ? (ck.t || ck.themePref) : null;
  var lTu = loc ? toTs(loc.themeUpdatedAt || (lTheme && lTheme !== "default" ? 1 : 0)) : 0;
  var cTu = ck ? toTs(ck.tu || ck.themeUpdatedAt || (cTheme && cTheme !== "default" ? 1 : 0)) : 0;

  var lMotion = loc && validMotions[loc.motionPref] ? loc.motionPref : null;
  var cMotion = ck && validMotions[ck.m || ck.motionPref] ? (ck.m || ck.motionPref) : null;
  var lMu = loc ? toTs(loc.motionUpdatedAt || (lMotion && lMotion !== "system" ? 1 : 0)) : 0;
  var cMu = ck ? toTs(ck.mu || ck.motionUpdatedAt || (cMotion && cMotion !== "system" ? 1 : 0)) : 0;

  var lMode = loc && validModes[loc.defaultServiceMode] ? loc.defaultServiceMode : null;
  var cMode = ck && validModes[ck.s || ck.defaultServiceMode] ? (ck.s || ck.defaultServiceMode) : null;
  var lSu = loc ? toTs(loc.modeUpdatedAt || (lMode && lMode !== "pickup" ? 1 : 0)) : 0;
  var cSu = ck ? toTs(ck.su || ck.modeUpdatedAt || (cMode && cMode !== "pickup" ? 1 : 0)) : 0;

  var theme = "default";
  var themeTs = 0;
  if (lTheme && (!cTheme || lTu >= cTu)) {
    theme = lTheme;
    themeTs = lTu;
  } else if (cTheme) {
    theme = cTheme;
    themeTs = cTu;
  }

  var motion = "system";
  var motionTs = 0;
  if (lMotion && (!cMotion || lMu >= cMu)) {
    motion = lMotion;
    motionTs = lMu;
  } else if (cMotion) {
    motion = cMotion;
    motionTs = cMu;
  }

  var mode = "pickup";
  var modeTs = 0;
  if (lMode && (!cMode || lSu >= cSu)) {
    mode = lMode;
    modeTs = lSu;
  } else if (cMode) {
    mode = cMode;
    modeTs = cSu;
  }

  var reconciled = {
    themePref: theme,
    motionPref: motion,
    defaultServiceMode: mode,
    themeUpdatedAt: themeTs,
    motionUpdatedAt: motionTs,
    modeUpdatedAt: modeTs
  };

  if (loc || ck) {
    if (!loc || lTheme !== theme || lMotion !== motion || lMode !== mode || lTu !== themeTs || lMu !== motionTs || lSu !== modeTs) {
      try {
        window.localStorage.setItem(THEME_KEY, JSON.stringify(reconciled));
      } catch (e) {}
    }
    if (!ck || cTheme !== theme || cMotion !== motion || cMode !== mode || cTu !== themeTs || cMu !== motionTs || cSu !== modeTs) {
      writeCookie(reconciled);
    }
  }

  var root = document.documentElement;
  if (root) {
    root.dataset.theme = theme;
    root.dataset.motionPref = motion;
    try {
      if (window.sessionStorage && window.sessionStorage.getItem("menuburger_seen") === "1") {
        root.classList.add("mb-seen-session");
      }
    } catch (e) {}
  }

  var isDark = theme === "dark";
  var path = "";
  try {
    path = window.location.pathname || "";
  } catch (e) {}
  var isLanding = path === "/" || path === "/index.html";
  var isStaff = path.indexOf("/staff") === 0;
  var themeColor = isDark ? (isStaff ? "#1c0c04" : "#170c06") : (isLanding ? "#e8971c" : "#f6e6c8");
  var colorScheme = isDark ? "dark" : "light";

  function upsertMeta(name, content) {
    if (!document.head) return;
    var el = document.querySelector('meta[name="' + name + '"]');
    if (!el) {
      el = document.createElement("meta");
      el.setAttribute("name", name);
      document.head.appendChild(el);
    }
    el.setAttribute("content", content);
  }

  upsertMeta("color-scheme", colorScheme);
  upsertMeta("theme-color", themeColor);
})();
