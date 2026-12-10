/**
 * Fidelity cases: saved pages under tests/functional/<case>/ with
 *   input.html          the page as saved (SingleFile, self-contained)
 *   input.hinted.html   the same page captured in Chromium with style hints
 *                       (scripts/capture-fidelity-fixture.js); used when present
 *   source.json         { url, liveTitle, viewport, template? } (template defaults to
 *                       the extension's default front matter)
 *   assertions.json     page-specific checks (see checkAssertions)
 *   expected_output.md  reviewed golden Markdown (UPDATE_FIDELITY=1 rewrites it)
 *
 * Conversion goes through the production pipeline (offscreen-pipeline.js).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadOffscreenWindow, extractArticle } = require('./offscreen-pipeline');

const CASES_ROOT = path.join(__dirname, '..', 'functional');

function readJson(file, fallback) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
}

function listCases() {
  if (!fs.existsSync(CASES_ROOT)) {
    return [];
  }
  return fs.readdirSync(CASES_ROOT)
    .filter(name => fs.existsSync(path.join(CASES_ROOT, name, 'source.json')))
    .sort();
}

function loadCase(name) {
  const dir = path.join(CASES_ROOT, name);
  const hintedPath = path.join(dir, 'input.hinted.html');
  const inputPath = fs.existsSync(hintedPath) ? hintedPath : path.join(dir, 'input.html');
  return {
    name,
    dir,
    inputPath,
    hinted: inputPath === hintedPath,
    source: readJson(path.join(dir, 'source.json'), {}),
    assertions: readJson(path.join(dir, 'assertions.json'), {}),
    expectedOutputPath: path.join(dir, 'expected_output.md')
  };
}

/** Inline data: images become a short hash; trailing spaces and blank-line runs collapse. */
function normalizeMarkdown(markdown) {
  return String(markdown || '')
    .replace(/\((data:[^)\s]+)\)/g, (_, uri) => `(img:${crypto.createHash('sha1').update(uri).digest('hex').slice(0, 8)})`)
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
}

/** Extracts and converts a case with the extension defaults (or source.json "template"). */
function runCase(fidelityCase) {
  const html = fs.readFileSync(fidelityCase.inputPath, 'utf8');
  const article = extractArticle(html, fidelityCase.source.url);
  if (!article) {
    throw new Error(`Extraction failed for ${fidelityCase.name}`);
  }
  const win = loadOffscreenWindow();
  win.__fidelityArticle = article;
  win.__fidelityTemplate = fidelityCase.source.template ?? null;
  const markdown = win.eval(`(() => {
    const options = {
      ...defaultOptions,
      downloadImages: false,
      ...(window.__fidelityTemplate === null
        ? {}
        : { includeTemplate: true, frontmatter: window.__fidelityTemplate, backmatter: '' })
    };
    const effective = createEffectiveMarkdownOptions(window.__fidelityArticle, options, false);
    return turndown(window.__fidelityArticle.content, effective, window.__fidelityArticle).markdown;
  })()`);
  return { article, markdown: normalizeMarkdown(markdown) };
}

/** Markdown tables in order: column count and body-row count. */
function tablesIn(markdown) {
  const tables = [];
  let current = null;
  markdown.split('\n').forEach(line => {
    if (/^\|.*\|$/.test(line.trim())) {
      if (!current) {
        current = [];
        tables.push(current);
      }
      current.push(line.trim());
    } else {
      current = null;
    }
  });
  return tables.map(lines => ({
    cols: lines[0].slice(1, -1).split(/(?<!\\)\|/).length,
    bodyRows: Math.max(0, lines.length - 2)
  }));
}

/**
 * assertions.json:
 *   mustContain / mustNotContain  substrings
 *   tables                        [{ cols, bodyRows }] for the first tables, in order
 * Returns [{ id, ok, message }], one per check.
 */
function checkAssertions(markdown, assertions = {}) {
  const results = [];
  (assertions.mustContain || []).forEach(snippet => results.push({
    id: `contains: ${snippet}`, ok: markdown.includes(snippet), message: `missing: ${snippet}`
  }));
  (assertions.mustNotContain || []).forEach(snippet => results.push({
    id: `excludes: ${snippet}`, ok: !markdown.includes(snippet), message: `should not contain: ${snippet}`
  }));
  if (Array.isArray(assertions.tables)) {
    const actual = tablesIn(markdown);
    assertions.tables.forEach((expected, index) => {
      const table = actual[index];
      results.push({
        id: `table ${index + 1}: ${expected.cols} cols × ${expected.bodyRows} body rows`,
        ok: !!table && table.cols === expected.cols && table.bodyRows === expected.bodyRows,
        message: `got ${table ? JSON.stringify(table) : 'no table'}`
      });
    });
  }
  return results;
}

module.exports = { CASES_ROOT, listCases, loadCase, normalizeMarkdown, runCase, tablesIn, checkAssertions };
