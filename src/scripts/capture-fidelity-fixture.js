#!/usr/bin/env node
/**
 * Renders a fidelity case's saved page (input.html) in Chromium, runs the real
 * content-script capture on it (including computed-style hints), and writes the
 * captured HTML to input.hinted.html. The Jest fidelity test uses that file, so
 * it can check style-dependent output without a browser.
 *
 * The page is served at its original URL (source.json "url") through request
 * interception, so location and link resolution match a live clip; every other
 * request is blocked, so the capture is offline and deterministic.
 *
 * Usage: node scripts/capture-fidelity-fixture.js [<case-dir>...]   (default: all cases)
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const SRC_ROOT = path.join(__dirname, '..');
const CASES_ROOT = path.join(SRC_ROOT, 'tests', 'functional');
const CONTENT_SCRIPT = path.join(SRC_ROOT, 'contentScript', 'contentScript.js');

const BROWSER_STUB = `
  window.browser = window.browser || {
    runtime: { onMessage: { addListener() {}, removeListener() {} }, sendMessage: async () => ({}), getURL: (p) => p },
    storage: { sync: { get: async () => ({}) }, local: { get: async () => ({}) }, onChanged: { addListener() {} } },
    i18n: { getMessage: () => '' }
  };
`;

function listCaseDirs() {
  return fs.readdirSync(CASES_ROOT)
    .map(name => path.join(CASES_ROOT, name))
    .filter(dir => fs.existsSync(path.join(dir, 'source.json')) && fs.existsSync(path.join(dir, 'input.html')));
}

async function captureCase(browser, caseDir) {
  const source = JSON.parse(fs.readFileSync(path.join(caseDir, 'source.json'), 'utf8'));
  const html = fs.readFileSync(path.join(caseDir, 'input.html'), 'utf8');
  const pageUrl = new URL(source.url);
  const documentUrl = `${pageUrl.origin}${pageUrl.pathname}${pageUrl.search}`;

  // bypassCSP: a saved page's CSP would otherwise block the injected capture script.
  const context = await browser.newContext({
    viewport: source.viewport || { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    bypassCSP: true
  });
  const page = await context.newPage();
  await page.route('**/*', route => (
    route.request().url().split('#')[0] === documentUrl
      ? route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html })
      : route.abort()
  ));

  await page.goto(source.url, { waitUntil: 'load' });
  if (source.liveTitle) {
    // SPA pages set document.title after navigation; a saved copy keeps the old one.
    await page.evaluate(title => { document.title = title; }, source.liveTitle);
  }
  await page.evaluate(`${BROWSER_STUB}\n${fs.readFileSync(CONTENT_SCRIPT, 'utf8')}\n;window.__msCapture = getSelectionAndDom;`);
  const dom = await page.evaluate(() => window.__msCapture({ skipHiddenContent: false })?.dom || '');
  await context.close();

  if (!dom) {
    throw new Error(`Capture returned no DOM for ${caseDir}`);
  }
  const output = path.join(caseDir, 'input.hinted.html');
  fs.writeFileSync(output, `<!DOCTYPE html>\n${dom}`);
  return output;
}

async function main() {
  const args = process.argv.slice(2);
  const caseDirs = args.length ? args.map(arg => path.resolve(arg)) : listCaseDirs();
  const browser = await chromium.launch();
  try {
    for (const caseDir of caseDirs) {
      console.log(`captured ${path.relative(SRC_ROOT, await captureCase(browser, caseDir))}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
