import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServerApp } from '../server/index.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc2web-smoke-'));
const app = createServerApp({ dataDir, quiet: false, autosaveMs: 1000 });
const addr = await app.listen(0, '127.0.0.1');
const url = `http://127.0.0.1:${addr.port}/`;
console.log('server', url);

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text()); });
page.on('pageerror', (e) => { errors.push(String(e)); console.log('[pageerror]', e); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(3000);
console.log('state', await page.evaluate(() => ({
  hasApp: !!window.__mc2web,
  state: window.__mc2web?.game?.state,
  screen: window.__mc2web?.ui?.screen,
  pano: window.__mc2web?.game?._panoActive,
  panoLoading: window.__mc2web?.game?._panoLoading,
  fps: window.__mc2web?.game?.fps,
  gl: !!window.__mc2web?.renderer?.renderer,
})));
await page.screenshot({ path: '/tmp/opencode/shot-title.png' });
console.log('errors', errors);
await browser.close();
await app.close();
fs.rmSync(dataDir, { recursive: true, force: true });
