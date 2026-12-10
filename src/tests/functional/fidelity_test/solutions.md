# Solutions

## 1. What is the minimum effort to retain high level layout and text size applied by CSS?

The minimum is three captured style facts plus one transform that runs after Readability. That's roughly 300 lines of code across 4 files, plus tests: about 1–2 days.

### Minimum viable design

**1. Capture three facts** (`contentScript.js`, about 80 lines)

During clone capture, walk the live page and its clone side by side, call `getComputedStyle` on each element, and write an attribute only where something changes:

| Hint | Captures | Needed for |
|---|---|---|
| `data-ms-grid="N"` | Column count of the computed `grid-template-columns` | Grid layout → tables |
| `data-ms-d="b"` | An inline tag (`span`, `i`, `b`, `em`…) shown as a block | Line breaks between stacked labels/values |
| `data-ms-sz="1.47"` + `data-ms-w="7"` | Font size relative to body (only when ≥ 1.25×) and bold (weight ≥ 600), written where they change from the parent | Text size and prominence |

Add an element budget (e.g. 15k elements / 150 ms) so huge pages fall back to today's output. Leave italics and borders out of the minimum.

**2. Keep the hints alive through Readability** (about 15 lines)

Readability replaces inline-only `div`s with a bare `<p>` and drops their attributes. So before Readability runs, retag hinted inline-only `div`s as `<p>` yourself, keeping the attributes. Without this, hints silently disappear on common markup.

**3. One transform after extraction** (new `shared/style-hints.js`, about 150 lines), called in `finalizeArticleMetadata`, which then strips the `data-ms-*` attributes:

1. **Grid → table:** a `[data-ms-grid ≥ 2]` container whose children are matching cards of 2–3 short parts becomes one table per visual row. The first part goes in the header, the rest in the body.
2. **Block separation:** `[data-ms-d=b]` → `div`, or a `div` wrapper around `b`/`a`/`strong` so their meaning is kept.
3. **Text size:** a bold block at ≥ 1.25× size becomes `**bold**` if it reads as a sentence. If it's a short line, it becomes `h2`/`h3`/`h4` by size ratio.

**4. Required guards** (about 20 lines). Every one of these came from real regressions in the 11-page comparison:

- ignore hints on and inside `code`, `pre`, `kbd`, math (`.katex`, `mjx-container`, `math`) and `svg`
- don't create blocks inside headings or links
- don't turn numbers, or anything inside a grid, table or list, into headings
- if a block lands inside a `<p>`, turn the `<p>` into a `<div>`, or it won't survive re-parsing

**Wiring:** one `<script>` line in `offscreen.html` and about 10 lines in `offscreen.js`. Default on, no settings UI yet.

### What it fixes on this page

| Item | Minimum version |
|---|---|
| KPI strip → 6-column table | ✅ |
| 能学什么… tiles → two 2-column tables | ✅ (tiles are `div > dt + dd`, so the card rule works) |
| Section 03 label/value tiles | ✅ (also a 2-column grid at desktop width) |
| Lead sentence large and bold | ✅ as `**…**` (the blockquote needs the extra left-border hint) |
| Glued labels (`**投没投广告**Meta…`, section 04) | ✅ via block separation |
| False italics on grey labels | ❌ (adding the `font-style: normal` hint is about 5 more lines) |
| Title header and 赛道 card | ❌ content outside Readability's pick, a separate fix |
| Gallery and competitor table | ❌ deleted by Readability, a separate fix |

### Verification

- **Unit tests** on hand-written hinted HTML, one per rule and per guard. No browser needed.
- **One fixture:** this page captured once in Chromium with hints (the small Playwright capture script), plus assertions for the KPI table, the tiles and the bold lead.
- **Before shipping:** the HEAD vs new comparison on the 11 live pages. It's what caught every guard above.

### What I'd still recommend adding soon (each small)

- **The upright-italics hint** (about 5 lines): fixes the `_估算月收入_` false italics.
- **A `preserveVisualStructure` switch** (about 15 lines plus a setting) so users can turn it off.
- **Title/lead-in and cleaned-block recovery:** content fixes, not layout, and they're what bring back the 赛道 card and the missing tables.

---

## 2. What is the minimum effort to add metadata from the original page at the top of the same output Markdown file?

Target block:

```
## Original source

Url - https://stringers.io/appdb/#app/ios_6775767149
Title - Widget Vocabulary: Learn Words
Author -
Date -
```

No code is needed: MarkSnip's existing front-matter template can produce exactly that block at the top of the same Markdown file.

### Steps (settings only)

1. **Options → Templates → Front matter**, replace the default with:

   ```
   ## Original source

   Url - {pageURL}
   Title - {pageTitle}
   Author - {byline}
   Date - {publishedTime:YYYY-MM-DD}

   ---

   ```

2. **Turn on "Include template"** (`includeTemplate`), which is off by default. Without it the front matter is ignored (`shared/markdown-options.js:121`).
3. **Optional: limit it to one site.** Add a site rule for `https://stringers.io/*` that sets *Include template* and *Front matter*. Both are already supported site-rule overrides, so other clips keep the default YAML header.

### What each line gives on this page

| Line | Variable | Result |
|---|---|---|
| Url | `{pageURL}` | `https://stringers.io/appdb/#app/ios_6775767149`: the tab's URL, with the `#app/…` part kept |
| Title | `{pageTitle}` | `Widget Vocabulary: Learn Words`: the live tab's title. The site sets it after loading, so a saved copy of the page shows the generic `App 库 · 什么值得做` instead |
| Author | `{byline}` | Empty: the page has no author meta tag, JSON-LD or byline. Orbit Studios is the app's developer, not the page's author |
| Date | `{publishedTime:YYYY-MM-DD}` | Empty: the page has no publish date. With no value, the placeholder is removed and the line ends after `Date - ` |

That gives the target block. Empty Author and Date are correct here, because the page doesn't provide them.

### Only if more than the page provides is wanted

- **A date on every clip:** add `Clipped - {date:YYYY-MM-DD}`. That's the clip date, which also needs no code.
- **Fallbacks for site name, extra date sources, or the visual title** (e.g. `Site - 什么值得做`): this needs a small gap-filling helper, `shared/page-metadata.js`. That's about 150 lines and a one-line call in `finalizeArticleMetadata`, plus tests.
