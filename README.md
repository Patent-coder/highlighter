# Keyword Highlighter

A standalone, dependency-free JavaScript widget that adds interactive keyword
highlighting to any full-text view (patents, documents, articles).

**No frameworks, no build step, no network calls.** Two files (`.js` + `.css`),
a small block of markup, and one `init()` call.

---

## What it does

- **8-colour keyword bar** — type a term, it highlights every match in the text.
- **Per-keyword chips** — each shows a live hit count, a colour dot (click to
  recolour), an eye toggle (show/hide that colour), and an ✕ to remove.
- **Query syntax** — plain terms, truncation, proximity, and boolean (below).
- **Prev/next navigator** — step through a keyword's matches; auto-switches
  Description/Claims tabs to reach a match.
- **"X-ray" minimap** — a right-edge strip with one colour lane per keyword
  showing where matches sit in the document. It also works as a **drag
  scrollbar**.
- **Named profiles** — save/load keyword sets (stored in the browser via
  `localStorage`; nothing is sent to a server).
- **Toggle button + "?" help popover** — optional topbar controls.

Highlights are **whole-word and case-insensitive** by default.

---

## Query syntax

| Type | Syntax | Example | Meaning |
|------|--------|---------|---------|
| Plain | `word` | `battery` | whole-word, case-insensitive |
| Truncation | `*` | `comput*` | any characters — computer, computing |
| Truncation | `?` | `organi?ation` | exactly one character |
| Proximity | `nW` | `anode 3W coating` | within n words, **ordered** (term1 before term2) |
| Proximity | `nD` | `power 5D transmission` | within n words, **either order** |
| Boolean | `AND` | `anode AND coating` | both must appear (in the document) |
| Boolean | `OR` | `nickel OR cobalt` | either term |
| Boolean | `NOT` | `battery NOT lithium` | highlight `battery`, except in blocks that also contain `lithium` |

Proximity is scoped **within a single block** (paragraph / claim) and never
crosses block boundaries. Each proximity term may itself be truncated
(`transmi* 3D line`).

---

## Files

| File | Purpose |
|------|---------|
| `keyword-highlighter.js` | The widget (≈14 KB unminified). Exposes `window.KeywordHighlighter.init(config)`. |
| `keyword-highlighter.css` | All styles. Accent colour is `#0050b3` — search/replace to rebrand. |
| `demo.html` | A self-contained working example. Open it in a browser. |
| `README.md` | This file. |

---

## Quick start

```html
<!-- 1. styles -->
<link rel="stylesheet" href="keyword-highlighter.css">

<!-- 2. required markup (see below) -->
<div id="hl-bar"> … </div>
<div id="hl-map"></div>

<!-- 3. the widget -->
<script src="keyword-highlighter.js"></script>
<script>
  KeywordHighlighter.init({
    paneSelector: "#ft-desc, #ft-claims"   // the container(s) holding your text
  });
</script>
```

`paneSelector` is the **only** setting you usually need to change. See
`demo.html` for a complete, runnable page.

---

## Configuration

Pass any of these to `init({ … })`:

| Option | Default | What it is |
|--------|---------|------------|
| `paneSelector` | `"#ft-desc, #ft-claims"` | **Required.** The element(s) whose text is searched/highlighted. Pass all tab panes if you have tabs. |
| `blockSelector` | `".para-block, .claim-block, p, li, td, th, h1..h6"` | Elements that bound a "block" for proximity. `nW`/`nD` never match across a block. |
| `skipSelector` | `".para-num, .ep, .embedded-para"` | Elements whose text is **not** highlighted (e.g. `[0001]` paragraph labels). Set `""` to highlight everything. |
| `tabButtonSelector` | `".tab-btn"` | Your tab buttons. Used to rebuild after a tab switch and to auto-switch tabs during navigation. Harmless if you have no tabs. |
| `topbarSelector` | `"#topbar"` | A sticky header the bar should sit beneath (keeps the sticky bar from overlapping it). Optional. |
| `storageKey` | `"kw-highlight-profiles"` | `localStorage` key for profiles + last session. Use a unique value per app/origin. |
| `colors` | *(built-in 8)* | Optional palette: `[{ bg, dot, text }, …]`. `bg` = highlight fill, `dot` = chip dot / minimap tick, `text` = label colour on the fill. |

---

## Required markup

The widget looks up these element **IDs**. The **bold** ones are mandatory; the
rest enable optional features and are skipped gracefully if absent.

| Element id | Required | Feature |
|------------|----------|---------|
| **`hl-bar`** | ✔ | the toolbar container (also what the toggle hides) |
| **`hl-input`** | ✔ | keyword text input |
| **`hl-add`** | ✔ | "add keyword" button |
| **`hl-swatches`** | ✔ | colour swatch container (filled by JS) |
| **`hl-chips`** | ✔ | keyword chip container (filled by JS) |
| **`hl-map`** | ✔ | the minimap strip |
| **`hl-navlabel`** | ✔ | "1 / 12" navigator label |
| `hl-prev` / `hl-next` | – | prev/next navigator buttons |
| `hl-profile` + `hl-prof-new/save/del` | – | named profiles |
| `hlToggle` | – | topbar show/hide button |
| `hlHelpBtn` + `hlHelpPop` | – | "?" syntax popover |

Copy the `#hl-bar` / `#hl-map` block straight out of `demo.html` — it already
has all of these wired up with the right classes.

### What your content needs

- Your text lives inside the `paneSelector` element(s).
- Text is broken into **block elements** matched by `blockSelector`
  (paragraphs, list items, table cells, headings, or your own `.para-block`
  style divs). This is what proximity uses; if your content is one giant text
  node, proximity treats it as a single block.
- If you have tabs, each pane is an element (shown/hidden via
  `style.display`), and your tab buttons match `tabButtonSelector`. The widget
  reuses your existing tab switch — it just calls `rebuild` afterward.

---

## Notes for integrators

- **Persistence is client-side only.** Keyword profiles are saved in the
  visitor's browser `localStorage` under `storageKey`. Nothing leaves the page.
  It is per-browser, per-origin, and cleared when the user clears site data.
- **No dependencies.** Pure vanilla JS. Uses `Map`, `TreeWalker`, and
  `window.scrollTo({top})` — fine in all evergreen browsers (Chrome, Edge,
  Firefox, Safari). Not IE11.
- **Performance.** Re-highlighting walks the visible panes' text on every
  keyword change; comfortable into the low hundreds of KB of text. Very large
  documents (multi-MB) may want debouncing.
- **Safety.** Matches are wrapped in `<mark>` via DOM `Text.splitText` — it
  never uses `innerHTML` on your content, so it can't inject markup or break
  your DOM. Removing a keyword restores the original text nodes.
- **Print.** The bar and minimap are hidden in print; highlight colours are
  forced on (`print-color-adjust: exact`).
- **Theming.** The accent is `#0050b3` throughout the CSS. Change it there, and
  pass a `colors` palette to `init()` to change the highlight colours.
- **CSP.** No inline scripts required beyond your own `init()` call, and no
  external resources — works under strict Content-Security-Policy.

---

## How it works (1-paragraph summary)

On each change it removes old `<mark>`s, flattens each visible pane into a
string with an offset→DOM-node map (skipping `skipSelector` elements and
recording `blockSelector` boundaries), runs the query (regex for
plain/truncation/boolean; a windowed word-pair scan for proximity), then wraps
the resulting character ranges back into `<mark>` elements using DOM Ranges.
The minimap reads the wrapped marks' positions per keyword into colour lanes.
