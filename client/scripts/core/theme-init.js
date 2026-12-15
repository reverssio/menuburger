(function () {
  var THEME_KEY = "menuburger_ui_prefs_v1";
  var validThemes = { "default": true, "liquid-glass": true, "dark": true };
  var validMotions = { "system": true, "reduce": true, "no-preference": true };
  var theme = "default";
  var motion = "system";

  try {
    var raw = window.localStorage.getItem(THEME_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.themePref === "string" && validThemes[parsed.themePref]) {
          theme = parsed.themePref;
        }
        if (typeof parsed.motionPref === "string" && validMotions[parsed.motionPref]) {
          motion = parsed.motionPref;
        }
      }
    }
  } catch (e) {}

  var root = document.documentElement;
  if (root) {
    root.dataset.theme = theme;
    root.dataset.motionPref = motion;
  }

  var isDark = theme === "dark";
  var path = "";
  try {
    path = window.location.pathname || "";
  } catch (e) {}
  var isLanding = path === "/" || path === "/index.html";
  var themeColor = isDark ? "#1c0c04" : (isLanding ? "#e8971c" : "#f6e6c8");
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
