#!/usr/bin/env node
/**
 * Builds MarkSnip for a local Chrome install ("Load unpacked").
 *
 *   npm run build:local                 build .build/chrome, check it, print install steps
 *   npm run build:local -- --try [url]  also open a separate Chromium window (temporary
 *                                       profile) with the build already loaded
 *
 * Chrome does not let a script install an unpacked extension into your everyday
 * profile, so the first run needs the one-time "Load unpacked" step it prints.
 * After later builds, click Reload on the extension card instead.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildBrowserManifests } = require('./generate-browser-manifests');

const SRC_DIR = path.resolve(__dirname, '..');
const BUILD_ROOT = path.join(SRC_DIR, '.build');
const CHROME_DIR = path.join(BUILD_ROOT, 'chrome');

function parseArgs(argv) {
  const args = { tryIt: false, url: 'https://example.com/' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--try') {
      args.tryIt = true;
      if (argv[index + 1] && !argv[index + 1].startsWith('--')) {
        args.url = argv[index + 1];
        index += 1;
      }
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    }
  }
  return args;
}

/** Every file the manifest and the offscreen page load must exist in the build. */
function verifyBuild(buildDir) {
  const missing = [];
  const requireFile = (relativePath, from) => {
    const cleaned = relativePath.replace(/^\//, '');
    if (!fs.existsSync(path.join(buildDir, cleaned))) {
      missing.push(`${cleaned} (referenced by ${from})`);
    }
  };

  const manifestPath = path.join(buildDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`No manifest.json in ${buildDir}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  if (manifest.background?.service_worker) {
    requireFile(manifest.background.service_worker, 'manifest background');
  }
  if (manifest.action?.default_popup) {
    requireFile(manifest.action.default_popup, 'manifest action');
  }
  if (manifest.options_ui?.page) {
    requireFile(manifest.options_ui.page, 'manifest options_ui');
  }
  Object.values(manifest.icons || {}).forEach(icon => requireFile(icon, 'manifest icons'));

  const offscreenHtml = path.join(buildDir, 'offscreen', 'offscreen.html');
  if (fs.existsSync(offscreenHtml)) {
    const html = fs.readFileSync(offscreenHtml, 'utf8');
    Array.from(html.matchAll(/<script src="([^"]+)"/g), match => match[1]).forEach(src => {
      requireFile(path.posix.join('offscreen', src), 'offscreen.html');
    });
  }

  // Scripts the service worker loads with importScripts() and injects into tabs.
  const serviceWorker = path.join(buildDir, 'service-worker.js');
  if (fs.existsSync(serviceWorker)) {
    const source = fs.readFileSync(serviceWorker, 'utf8');
    const imports = source.match(/importScripts\(([\s\S]*?)\);/);
    if (imports) {
      Array.from(imports[1].matchAll(/['"]([^'"]+\.js)['"]/g), match => match[1])
        .forEach(file => requireFile(file, 'service-worker importScripts'));
    }
    Array.from(source.matchAll(/["'](\/(?:contentScript|shared)\/[\w./-]+\.js)["']/g), match => match[1])
      .forEach(file => requireFile(file, 'service-worker executeScript'));
  }

  return { manifest, missing };
}

/** Resolves "__MSG_key__" manifest strings from the default locale's messages. */
function localizedManifestString(buildDir, manifest, value) {
  const match = /^__MSG_(\w+)__$/.exec(String(value || ''));
  if (!match) {
    return value;
  }
  const messagesPath = path.join(buildDir, '_locales', manifest.default_locale || 'en', 'messages.json');
  try {
    const messages = JSON.parse(fs.readFileSync(messagesPath, 'utf8'));
    return messages[match[1]]?.message || value;
  } catch {
    return value;
  }
}

function copyToClipboard(text) {
  if (process.platform !== 'darwin') {
    return false;
  }
  const result = spawnSync('pbcopy', { input: text });
  return result.status === 0;
}

async function tryInChromium(buildDir, url) {
  let chromium;
  try {
    ({ chromium } = require('@playwright/test'));
  } catch {
    throw new Error('Playwright is not installed. Run `npm install` in src/ first.');
  }
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marksnip-try-'));
  console.log(`\nOpening Chromium with MarkSnip loaded (temporary profile ${profileDir}).`);
  console.log('Close the window to finish.\n');
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    viewport: null,
    args: [
      `--disable-extensions-except=${buildDir}`,
      `--load-extension=${buildDir}`
    ]
  });
  const page = context.pages()[0] || await context.newPage();
  await page.goto(url).catch(error => console.warn(`Could not open ${url}: ${error.message}`));
  await new Promise(resolve => context.on('close', resolve));
  fs.rmSync(profileDir, { recursive: true, force: true });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
    return;
  }

  buildBrowserManifests({ srcDir: SRC_DIR, buildRoot: BUILD_ROOT, logger: () => {} });
  const { manifest, missing } = verifyBuild(CHROME_DIR);
  if (missing.length) {
    console.error('Build is missing files:');
    missing.forEach(file => console.error(`  - ${file}`));
    process.exit(1);
  }

  const copied = copyToClipboard(CHROME_DIR);
  console.log(`Built ${localizedManifestString(CHROME_DIR, manifest, manifest.name)} ${manifest.version} for Chrome:`);
  console.log(`  ${CHROME_DIR}${copied ? '   (path copied to clipboard)' : ''}\n`);
  console.log('First install:');
  console.log('  1. Open chrome://extensions and turn on Developer mode (top right).');
  console.log('  2. Click "Load unpacked" and choose the folder above' + (copied ? ' (Cmd+Shift+G, then paste).' : '.'));
  console.log('  3. Disable the Chrome Web Store copy of MarkSnip if you have it (same shortcuts and menus).');
  console.log('After rebuilding:');
  console.log('  Click the reload icon on the MarkSnip card, then refresh the tabs you want to clip.');

  if (args.tryIt) {
    await tryInChromium(CHROME_DIR, args.url);
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message || error);
    process.exit(1);
  });
}

module.exports = { verifyBuild };
