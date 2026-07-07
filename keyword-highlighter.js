/*!
 * Keyword Highlighter — standalone, framework-agnostic full-text highlighter.
 *
 * Features
 *   - 8-colour keyword bar with per-keyword chips (hit count, recolour, show/hide, remove)
 *   - Query engine: plain terms, truncation (*, ?), proximity (nW ordered / nD either order),
 *     boolean (AND / OR / NOT). Whole-word + case-insensitive by default.
 *   - Prev/next navigator that auto-switches tab panes to reach a match
 *   - Per-keyword "x-ray" minimap on the right edge that doubles as a drag scrollbar
 *   - Named profiles saved to localStorage
 *   - Optional topbar toggle button and a "?" syntax help popover
 *
 * No dependencies. Vanilla JS. Targets evergreen browsers (uses Map and
 * window.scrollTo({top}) options).
 *
 * USAGE
 *   1. Include keyword-highlighter.css
 *   2. Add the required markup (see README.md "Required markup")
 *   3. Call: KeywordHighlighter.init({ paneSelector: '#ft-desc, #ft-claims' });
 *
 * The only host-specific thing you MUST set is `paneSelector` — the container(s)
 * that hold the text to highlight. Everything else has sensible defaults.
 */
(function (global) {
  "use strict";

  var DEFAULTS = {
    // REQUIRED: container(s) holding the text to search. If you have tabs
    // (e.g. Description / Claims), pass all of them; only the visible one is
    // reflected in the minimap.
    paneSelector: "#ft-desc, #ft-claims",

    // Elements that mark a "block" boundary for proximity (nW/nD never crosses
    // a block). Typically paragraphs, claims, list items, table cells, headings.
    blockSelector: ".para-block, .claim-block, p, li, td, th, h1, h2, h3, h4, h5, h6",

    // Elements whose text must NOT be highlighted (e.g. paragraph-number labels
    // like "[0001]"). Leave "" to highlight everything.
    skipSelector: ".para-num, .ep, .embedded-para",

    // Tab buttons, used only to (a) rebuild after a manual tab switch and
    // (b) auto-switch tabs during prev/next navigation. Optional.
    tabButtonSelector: ".tab-btn",

    // Sticky header the bar should sit directly beneath. Optional.
    topbarSelector: "#topbar",

    // localStorage key for saved profiles / session state.
    storageKey: "kw-highlight-profiles",

    // Optional colour palette override: array of { bg, dot, text }.
    colors: null
  };

  // Default 8-colour palette. bg = highlight fill, dot = darker chip dot /
  // minimap tick, text = readable label colour on the fill.
  var PALETTE = [
    { bg: "#fff59d", dot: "#f4d000", text: "#5c5100" },
    { bg: "#b3e5fc", dot: "#29b6f6", text: "#0a3d52" },
    { bg: "#c8e6c9", dot: "#66bb6a", text: "#1b4d1e" },
    { bg: "#f8bbd0", dot: "#ec407a", text: "#7a2a45" },
    { bg: "#ffcc80", dot: "#ffa726", text: "#7a4a00" },
    { bg: "#d1c4e9", dot: "#9575cd", text: "#4527a0" },
    { bg: "#b2dfdb", dot: "#4db6ac", text: "#00695c" },
    { bg: "#ffab91", dot: "#ff7043", text: "#8a3218" }
  ];

  function init(userCfg) {
    var CFG = {};
    for (var key in DEFAULTS) CFG[key] = DEFAULTS[key];
    if (userCfg) for (var k in userCfg) CFG[k] = userCfg[k];

    var pal = CFG.colors || PALETTE;
    var COLORS = pal.map(function (c) { return c.bg; });
    var DOTS = pal.map(function (c) { return c.dot; });
    var TXT = pal.map(function (c) { return c.text; });
    var STORE = CFG.storageKey;
    var HL_HIDDEN = CFG.storageKey + ":hidden";

    var input = document.getElementById("hl-input");
    var addBtn = document.getElementById("hl-add");
    var swatchBox = document.getElementById("hl-swatches");
    var chipBox = document.getElementById("hl-chips");
    var mapBox = document.getElementById("hl-map");
    var navLabel = document.getElementById("hl-navlabel");
    var profSel = document.getElementById("hl-profile");
    var topbar = CFG.topbarSelector ? document.querySelector(CFG.topbarSelector) : null;
    var hlBar = document.getElementById("hl-bar");
    if (!input || !chipBox || !mapBox) return;

    var selColor = 0;
    var kws = [];
    var matches = [];
    var navIdx = -1;
    var activeKw = -1;

    function panes() { return Array.prototype.slice.call(document.querySelectorAll(CFG.paneSelector)); }
    function visiblePane() { var ps = panes(); for (var i = 0; i < ps.length; i++) { if (ps[i].style.display !== "none") return ps[i]; } return ps[0] || null; }

    function syncTop() { if (topbar && hlBar) hlBar.style.top = topbar.offsetHeight + "px"; }

    function renderSwatches() {
      swatchBox.innerHTML = "";
      COLORS.forEach(function (c, i) {
        var s = document.createElement("span");
        s.className = "hl-sw" + (i === selColor ? " sel" : "");
        s.style.background = c; s.title = "Color " + (i + 1);
        s.addEventListener("click", function () { selColor = i; renderSwatches(); });
        swatchBox.appendChild(s);
      });
    }

    function rxEscape(s) { return s.replace(/[.+^$(){}|[\]\\]/g, "\\$&"); }
    function termToPattern(term, wholeWord) {
      var t = rxEscape(term.trim());
      // rxEscape leaves only the user's own * and ? wildcards untouched, so we
      // can translate them directly: * -> \w* (any word chars), ? -> \w (one char).
      t = t.replace(/\*/g, "\\w*").replace(/\?/g, "\\w");
      if (wholeWord) t = "\\b" + t + "\\b";
      return t;
    }
    function safeRe(pat) { try { return new RegExp("^(?:" + pat + ")$", "i"); } catch (e) { return null; } }
    function fullMatch(re, w) { return !!(re && re.test(w)); }

    function buildIndex(pane) {
      var walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          var p = n.parentNode;
          while (p && p !== pane) { if (CFG.skipSelector && p.nodeType === 1 && p.matches && p.matches(CFG.skipSelector)) return NodeFilter.FILTER_REJECT; p = p.parentNode; }
          return (n.nodeValue && n.nodeValue.length) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        }
      });
      var text = ""; var map = []; var n; var lastBlock = null; var blockId = -1;
      while ((n = walker.nextNode())) {
        var blk = n.parentNode;
        while (blk && blk !== pane && !(blk.nodeType === 1 && blk.matches && blk.matches(CFG.blockSelector))) blk = blk.parentNode;
        if (blk !== lastBlock) { lastBlock = blk; blockId++; }
        var start = text.length;
        text += n.nodeValue;
        map.push({ node: n, start: start, end: text.length, block: blockId });
        text += " ";
      }
      return { text: text, map: map };
    }
    function blockAt(idx, map) { for (var i = 0; i < map.length; i++) { if (idx >= map[i].start && idx < map[i].end) return map[i].block; } return -1; }

    function simpleRanges(term, text, wholeWord) {
      var re = safeReGlobal(termToPattern(term, wholeWord)); if (!re) return [];
      var out = []; var m;
      while ((m = re.exec(text))) { if (m.index === re.lastIndex) re.lastIndex++; if (m[0].length) out.push([m.index, m.index + m[0].length]); }
      return out;
    }
    function safeReGlobal(pat) { try { return new RegExp(pat, "gi"); } catch (e) { return null; } }

    // Tokenize into words (includes Latin-1 / Latin Extended accented letters).
    function words(text) { var re = /[A-Za-z0-9À-ɏ]+/g; var out = []; var m; while ((m = re.exec(text))) out.push({ w: m[0], s: m.index, e: m.index + m[0].length }); return out; }

    // Proximity: nW = ordered (t1 before t2); nD = either order. Within a block only.
    function proximityRanges(t1, op, n, t2, text, map) {
      var toks = words(text);
      var re1 = safeRe(termToPattern(t1, false));
      var re2 = safeRe(termToPattern(t2, false));
      if (!re1 || !re2) return [];
      var out = []; var ordered = op.toUpperCase() === "W";
      for (var i = 0; i < toks.length; i++) {
        if (!fullMatch(re1, toks[i].w)) continue;
        var lo = Math.max(0, i - n), hi = Math.min(toks.length - 1, i + n);
        for (var j = lo; j <= hi; j++) {
          if (j === i) continue; if (ordered && j < i) continue;
          if (!fullMatch(re2, toks[j].w)) continue;
          if (blockAt(toks[i].s, map) !== blockAt(toks[j].s, map)) continue;
          out.push([toks[i].s, toks[i].e]); out.push([toks[j].s, toks[j].e]);
        }
      }
      return out;
    }

    function booleanRanges(query, text, wholeWord, map) {
      var upper = query.toUpperCase();
      if (/\sNOT\s/.test(upper)) {
        var parts = query.split(/\s+NOT\s+/i);
        var left = simpleRanges(parts[0], text, wholeWord);
        var bad = {};
        parts.slice(1).forEach(function (rt) { simpleRanges(rt, text, wholeWord).forEach(function (r) { bad[blockAt(r[0], map)] = true; }); });
        return left.filter(function (r) { return !bad[blockAt(r[0], map)]; });
      }
      if (/\sAND\s/.test(upper)) {
        var terms = query.split(/\s+AND\s+/i); var all = []; var present = true;
        terms.forEach(function (t) { var r = simpleRanges(t, text, wholeWord); if (!r.length) present = false; all = all.concat(r); });
        return present ? all : [];
      }
      if (/\sOR\s/.test(upper)) {
        var ors = query.split(/\s+OR\s+/i); var u = [];
        ors.forEach(function (t) { u = u.concat(simpleRanges(t, text, wholeWord)); });
        return u;
      }
      return null;
    }

    function computeRanges(query, text, map, wholeWord) {
      var prox = query.match(/^(.+?)\s+(\d+)([WD])\s+(.+)$/i);
      if (prox) return proximityRanges(prox[1], prox[3], parseInt(prox[2], 10), prox[4], text, map);
      var bool = booleanRanges(query, text, wholeWord, map);
      if (bool !== null) return bool;
      return simpleRanges(query, text, wholeWord);
    }

    function wrapNodeSlices(node, slices) {
      slices.sort(function (a, b) { return b.ls - a.ls; });
      slices.forEach(function (sl) {
        var after = node.splitText(sl.ls);
        after.splitText(sl.le - sl.ls);
        var mk = document.createElement("mark");
        mk.className = "hl"; mk.style.background = COLORS[kws[sl.kw].color];
        mk.setAttribute("data-mid", sl.mid); mk.setAttribute("data-kw", String(sl.kw));
        after.parentNode.replaceChild(mk, after); mk.appendChild(after);
      });
    }

    function unwrapAll() {
      panes().forEach(function (p) {
        p.querySelectorAll("mark.hl").forEach(function (mk) { mk.parentNode.replaceChild(document.createTextNode(mk.textContent), mk); });
        p.normalize();
      });
    }

    function rebuild() {
      unwrapAll();
      var counts = kws.map(function () { return 0; });
      panes().forEach(function (pane) {
        var idx = buildIndex(pane);
        var ranges = [];
        kws.forEach(function (k, ki) {
          if (!k.visible) return;
          computeRanges(k.query, idx.text, idx.map, k.wholeWord !== false).forEach(function (r) { ranges.push({ s: r[0], e: r[1], kw: ki }); counts[ki]++; });
        });
        ranges.sort(function (a, b) { return a.s - b.s || a.kw - b.kw; });
        var cursor = 0; var slicesByNode = new Map(); var midc = 0;
        ranges.forEach(function (r) {
          var s = Math.max(r.s, cursor); if (s >= r.e) return; cursor = r.e;
          var mid = (pane.id || "pane") + "_" + (midc++);
          idx.map.forEach(function (me) {
            if (me.end <= s || me.start >= r.e) return;
            var ls = Math.max(s, me.start) - me.start; var le = Math.min(r.e, me.end) - me.start;
            if (le <= ls) return;
            var arr = slicesByNode.get(me.node) || []; arr.push({ ls: ls, le: le, kw: r.kw, mid: mid }); slicesByNode.set(me.node, arr);
          });
        });
        slicesByNode.forEach(function (arr, node) { wrapNodeSlices(node, arr); });
      });
      renderChips(counts);
      buildMinimap();
      if (activeKw >= 0) { matches = collectMatches(activeKw); if (navIdx >= matches.length) navIdx = matches.length - 1; }
      updateNav();
    }

    function cycleColor(ki) { kws[ki].color = (kws[ki].color + 1) % COLORS.length; rebuild(); persist(); }
    function nextColor() {
      var used = {}; kws.forEach(function (k) { used[k.color] = true; });
      if (!used[selColor]) return selColor;
      for (var i = 0; i < COLORS.length; i++) { if (!used[i]) return i; }
      return kws.length % COLORS.length;
    }
    function addKeyword(q) {
      q = (q || "").trim(); if (!q) return;
      kws.push({ query: q, color: nextColor(), visible: true, wholeWord: true });
      input.value = ""; rebuild(); persist();
    }

    function renderChips(counts) {
      chipBox.innerHTML = "";
      kws.forEach(function (k, ki) {
        var chip = document.createElement("span");
        chip.className = "hl-chip" + (k.visible ? "" : " hl-hidden");
        chip.style.background = COLORS[k.color]; chip.style.color = TXT[k.color];
        var dot = document.createElement("span"); dot.className = "hl-dot"; dot.style.background = DOTS[k.color]; dot.title = "Change color";
        dot.addEventListener("click", function (e) { e.stopPropagation(); cycleColor(ki); });
        var label = document.createElement("span"); label.className = "hl-label"; label.textContent = k.query; label.title = "Navigate matches";
        label.addEventListener("click", function () { setActiveKw(ki); });
        var cnt = document.createElement("span"); cnt.className = "hl-cnt"; cnt.textContent = String(counts ? counts[ki] : 0);
        var eye = document.createElement("span"); eye.className = "hl-ico"; eye.textContent = k.visible ? "[o]" : "[/]"; eye.title = "Show / hide";
        eye.addEventListener("click", function () { k.visible = !k.visible; rebuild(); persist(); });
        var x = document.createElement("span"); x.className = "hl-ico"; x.textContent = "x"; x.title = "Remove";
        x.addEventListener("click", function () { kws.splice(ki, 1); if (activeKw === ki) { activeKw = -1; matches = []; navIdx = -1; } rebuild(); persist(); });
        chip.appendChild(dot); chip.appendChild(label); chip.appendChild(cnt); chip.appendChild(eye); chip.appendChild(x);
        chipBox.appendChild(chip);
      });
    }

    function collectMatches(kwIdx) {
      var out = [];
      panes().forEach(function (p) {
        var seen = {};
        p.querySelectorAll('mark.hl[data-kw="' + kwIdx + '"]').forEach(function (mk) {
          var mid = mk.getAttribute("data-mid"); if (seen[mid]) return; seen[mid] = true; out.push({ pane: p, mark: mk });
        });
      });
      return out;
    }
    function tabTargetsPane(b, pane) {
      if (b.getAttribute("data-pane") === pane.id) return true;
      var oc = b.getAttribute("onclick") || "";
      var name = pane.id ? pane.id.replace(/^[^-]*-/, "") : "";
      return (pane.id && oc.indexOf(pane.id) !== -1) || (name && oc.indexOf("'" + name + "'") !== -1);
    }
    function showPaneForNav(pane) {
      panes().forEach(function (p) { p.style.display = (p === pane) ? "" : "none"; });
      if (CFG.tabButtonSelector) {
        document.querySelectorAll(CFG.tabButtonSelector).forEach(function (b) { b.classList.toggle("hl-tab-active", tabTargetsPane(b, pane)); });
      }
    }
    function setActiveKw(ki) { activeKw = ki; navIdx = -1; gotoMatch(0); }
    function gotoMatch(i) {
      matches = collectMatches(activeKw);
      if (!matches.length) { updateNav(); return; }
      navIdx = ((i % matches.length) + matches.length) % matches.length;
      var m = matches[navIdx];
      if (m.pane.style.display === "none") { showPaneForNav(m.pane); buildMinimap(); }
      document.querySelectorAll("mark.hl.hl-active").forEach(function (x) { x.classList.remove("hl-active"); });
      var mid = m.mark.getAttribute("data-mid");
      m.pane.querySelectorAll('mark.hl[data-mid="' + mid + '"]').forEach(function (x) { x.classList.add("hl-active"); });
      m.mark.scrollIntoView({ behavior: "smooth", block: "center" });
      updateNav();
    }
    function updateNav() { navLabel.textContent = (activeKw < 0 || !matches.length) ? "0 / 0" : ((navIdx + 1) + " / " + matches.length); }

    // Per-keyword "x-ray" minimap; also acts as a drag scrollbar.
    function buildMinimap() {
      mapBox.innerHTML = "";
      var pane = visiblePane(); if (!pane) return;
      var docH = document.documentElement.scrollHeight || 1; var stripH = window.innerHeight;
      var LANE = 10;
      var lanes = []; kws.forEach(function (k, ki) { if (k.visible) lanes.push(ki); });
      var stripW = Math.max(14, lanes.length * LANE);
      mapBox.style.width = stripW + "px";
      lanes.forEach(function (ki, laneIdx) {
        var color = DOTS[kws[ki].color];
        var seen = {};
        pane.querySelectorAll('mark.hl[data-kw="' + ki + '"]').forEach(function (mk) {
          var mid = mk.getAttribute("data-mid"); if (seen[mid]) return; seen[mid] = true;
          var top = mk.getBoundingClientRect().top + window.scrollY;
          var t = document.createElement("span"); t.className = "hl-tick";
          t.style.top = Math.round(top / docH * stripH) + "px";
          t.style.left = (laneIdx * LANE) + "px"; t.style.width = (LANE - 1) + "px";
          t.style.background = color;
          mapBox.appendChild(t);
        });
      });
      var view = document.createElement("span"); view.className = "hl-view"; view.id = "hl-view"; mapBox.appendChild(view);
      updateViewBox();
    }
    function updateViewBox() {
      var view = document.getElementById("hl-view"); if (!view) return;
      var docH = document.documentElement.scrollHeight || 1; var stripH = window.innerHeight;
      view.style.top = Math.round(window.scrollY / docH * stripH) + "px";
      view.style.height = Math.max(14, Math.round(stripH / docH * stripH)) + "px";
    }

    function loadStore() { try { return JSON.parse(localStorage.getItem(STORE) || "{}"); } catch (e) { return {}; } }
    function saveStore(o) { try { localStorage.setItem(STORE, JSON.stringify(o)); } catch (e) {} }
    function persist() { var o = loadStore(); o.__active = { kws: kws, selColor: selColor }; saveStore(o); }
    function renderProfiles() {
      if (!profSel) return;
      var o = loadStore(); var names = Object.keys(o.profiles || {});
      var opts = '<option value="">— session —</option>';
      names.forEach(function (nm) { opts += "<option>" + nm.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</option>"; });
      profSel.innerHTML = opts; if (o.__activeName) profSel.value = o.__activeName;
    }

    renderSwatches();
    syncTop();
    addBtn.addEventListener("click", function () { addKeyword(input.value); });
    input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); addKeyword(input.value); } });
    var prevBtn = document.getElementById("hl-prev"); if (prevBtn) prevBtn.addEventListener("click", function () { if (activeKw >= 0) gotoMatch(navIdx - 1); });
    var nextBtn = document.getElementById("hl-next"); if (nextBtn) nextBtn.addEventListener("click", function () { if (activeKw >= 0) gotoMatch(navIdx + 1); });
    if (CFG.tabButtonSelector) document.querySelectorAll(CFG.tabButtonSelector).forEach(function (b) { b.addEventListener("click", function () { setTimeout(rebuild, 0); }); });
    window.addEventListener("scroll", updateViewBox, { passive: true });
    window.addEventListener("resize", function () { syncTop(); buildMinimap(); });

    // Drag/click the minimap strip to drive page scroll (acts as a scrollbar).
    var hlDragging = false;
    function hlScrubTo(clientY) {
      var docH = document.documentElement.scrollHeight; var stripH = window.innerHeight || 1;
      var y = Math.max(0, Math.min(stripH, clientY));
      window.scrollTo({ top: Math.max(0, (y / stripH) * docH - window.innerHeight / 2) });
    }
    mapBox.addEventListener("mousedown", function (e) { hlDragging = true; hlScrubTo(e.clientY); e.preventDefault(); });
    window.addEventListener("mousemove", function (e) { if (hlDragging) hlScrubTo(e.clientY); });
    window.addEventListener("mouseup", function () { hlDragging = false; });
    mapBox.addEventListener("touchstart", function (e) { if (e.touches[0]) { hlScrubTo(e.touches[0].clientY); } }, { passive: true });
    mapBox.addEventListener("touchmove", function (e) { if (e.touches[0]) { hlScrubTo(e.touches[0].clientY); } }, { passive: true });

    // Optional topbar toggle: show/hide the bar + minimap (marks stay in place).
    var hlToggle = document.getElementById("hlToggle");
    function setHlUi(vis) {
      hlBar.style.display = vis ? "" : "none";
      mapBox.style.display = vis ? "" : "none";
      if (hlToggle) { hlToggle.classList.toggle("drw-btn--on", vis); hlToggle.setAttribute("aria-pressed", String(vis)); }
      try { localStorage.setItem(HL_HIDDEN, vis ? "0" : "1"); } catch (e) {}
      if (vis) { syncTop(); buildMinimap(); }
    }
    if (hlToggle) { hlToggle.addEventListener("click", function () { setHlUi(hlBar.style.display === "none"); }); }
    try { if (localStorage.getItem(HL_HIDDEN) === "1") setHlUi(false); } catch (e) {}

    // Optional "?" syntax help popover.
    var hlHelpBtn = document.getElementById("hlHelpBtn");
    var hlHelpPop = document.getElementById("hlHelpPop");
    if (hlHelpBtn && hlHelpPop) {
      hlHelpBtn.addEventListener("click", function (e) { e.stopPropagation(); hlHelpPop.classList.toggle("show"); });
      document.addEventListener("click", function (e) { if (!e.target.closest(".hl-help")) hlHelpPop.classList.remove("show"); });
      document.addEventListener("keydown", function (e) { if (e.key === "Escape") hlHelpPop.classList.remove("show"); });
    }

    // Optional named profiles (only wired if the controls exist).
    if (profSel) {
      profSel.addEventListener("change", function () {
        var o = loadStore(); var n = profSel.value;
        if (n && o.profiles && o.profiles[n]) kws = JSON.parse(JSON.stringify(o.profiles[n].kws || [])); else kws = [];
        o.__activeName = n; saveStore(o); activeKw = -1; matches = []; navIdx = -1; rebuild(); persist();
      });
      var pNew = document.getElementById("hl-prof-new");
      var pSave = document.getElementById("hl-prof-save");
      var pDel = document.getElementById("hl-prof-del");
      if (pNew) pNew.addEventListener("click", function () {
        var n = prompt("New profile name:"); if (!n) return; n = n.trim(); if (!n) return;
        var o = loadStore(); o.profiles = o.profiles || {}; o.profiles[n] = { kws: kws }; o.__activeName = n; saveStore(o); renderProfiles(); profSel.value = n;
      });
      if (pSave) pSave.addEventListener("click", function () {
        var n = profSel.value || prompt("Save as profile name:"); if (!n) return; n = n.trim(); if (!n) return;
        var o = loadStore(); o.profiles = o.profiles || {}; o.profiles[n] = { kws: kws }; o.__activeName = n; saveStore(o); renderProfiles(); profSel.value = n;
      });
      if (pDel) pDel.addEventListener("click", function () {
        var n = profSel.value; if (!n) return; var o = loadStore(); if (o.profiles) delete o.profiles[n]; o.__activeName = ""; saveStore(o); renderProfiles();
      });
    }

    renderProfiles();
    (function initState() {
      var o = loadStore();
      if (o.__activeName && o.profiles && o.profiles[o.__activeName]) kws = JSON.parse(JSON.stringify(o.profiles[o.__activeName].kws || []));
      else if (o.__active) { kws = o.__active.kws || []; if (typeof o.__active.selColor === "number") selColor = o.__active.selColor; }
      renderSwatches(); rebuild();
    })();
  }

  global.KeywordHighlighter = { init: init };
})(typeof window !== "undefined" ? window : this);
