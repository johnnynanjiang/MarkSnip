## How does this project work to convert?

### Answer

MarkSnip turns a web page into Markdown in four stages: capture the page, pick the article, clean it up, convert it.

#### 1. Capture (in the page): `contentScript/contentScript.js`

When you clip (from the popup, context menu, a keyboard shortcut, batch, reader view or Agent Bridge), the service worker or popup injects `contentScript.js` into the tab and calls `getSelectionAndDom()`.

- **`getHTMLOfDocument()`** clones the whole `<html>` element, so the live page is never changed. It makes sure there's a `<title>`, and adds a `<base href>` set to the page URL so relative links still resolve later.
- If **Skip Hidden Content** is on, `removeHiddenNodes()` walks the live page and its clone side by side, removing anything rendered `display:none` / `visibility:hidden`.
- It also takes the current text selection, if there is one.
- The element picker and Click & Clip capture one chosen element instead (`cleanElementCloneForMarkdown`).

The result is `{ dom, selection, pageUrl }`: one HTML string, sent to the next stage.

#### 2. Pick the article (offscreen page): `offscreen/offscreen.js`

Conversion runs in a hidden extension page, `offscreen/offscreen.html`. Chrome uses its Offscreen Document API; Firefox opens the same page in a pinned background tab. That page loads Turndown, Readability and the `shared/*.js` helpers.

**`getArticleFromDom()` → `extractArticleWithRecovery()`:**

1. **`prepareDomForReadability()`** parses the HTML, normalises code blocks, records math (MathJax/KaTeX/MathML) so formulas survive, and tags structural elements with `data-marksnip-node-id` anchors.
2. **Readability** (`background/Readability.js`, Mozilla's library) scores the page and keeps the block that looks most like the main article. It also reads the title, byline, site name, publish date and excerpt from meta tags and JSON-LD.
3. **Recovery:** if Readability kept too narrow a slice (e.g. one section of a repeated-section page), `shared/readability-recovery.js` widens it.
4. **`finalizeArticleMetadata()`** runs repair steps from the same file:
   - `restoreSemanticTables` rebuilds ARIA "div tables" as real tables.
   - `restoreMissingPrimaryHeadings` puts back headings Readability dropped.
   - `restoreHiddenContentFromSource` restores collapsed content.

   It then strips the anchors, adds the URL fields (`pageURL`, `host`…), and copies every `<meta>` tag onto the article so templates can use them.

#### 3. Convert to Markdown: `turndown()` in `offscreen.js`

**Turndown** (`background/turndown.js`) walks the article HTML and emits Markdown, configured from the options (heading style, bullet marker, fences, link and image style). MarkSnip adds its own rules:

- **Tables:** a custom rule that builds GFM tables, with pretty-print, centering, link and formatting stripping, `<br>` in cells, and row/col spans.
- **Code:** fenced code blocks with language detection, using a longer fence when the code itself contains ```` ``` ````.
- **Math:** formulas become `$…$` / TeX.
- **Images and links:**
  - Links are resolved to absolute URLs (same-page `#anchors` can be kept).
  - Images can be inline, referenced, Obsidian-style or downloaded.
  - `<mark>` becomes inline code or highlights.

The **frontmatter/backmatter template** (`shared/template-utils.js` `textReplace`) is filled from the article, and goes around the body:

- `{pageTitle}`, `{byline}`, `{pageURL}`, `{date:FORMAT}`, `{publishedTime:FORMAT}` and `{keywords}` are filled in.
- So is any meta tag key.
- Placeholders with no matching value are removed.

#### 4. Output

The service worker then downloads the `.md` file (with images, optionally as a zip), copies it to the clipboard, sends it to Obsidian or a webhook, or shows it in the popup preview or reader view.

#### Why this page lost structure

Every stage only reads **HTML tags**, never how the page *looks*. A `<b>` styled as a 26px title, an `<i>` styled as an upright grey label, or a CSS grid of cards all look like ordinary inline text to Readability and Turndown. Readability can also delete small galleries and link-heavy tables it judges to be clutter. The planned fixes:

- add a style-recording step in stage 1
- add extra repair steps in stage 2
- add table and emphasis transforms before stage 3
