import fs from 'node:fs';
import path from 'node:path';
import { launch, extensionWorker, setStorage, getRoYTDebug } from './lib.mjs';
import { createMockServer } from '../mock-server.mjs';
import { buildTestExtension } from './test-extension.mjs';

const server = createMockServer();
await server.start();
const { context } = await launch({
  headless: true,
  profile: 'shots-' + Date.now(),
  viewport: { width: 1440, height: 1000 },
  extensionPath: buildTestExtension(),
});
const worker = await extensionWorker(context);
await setStorage(context, {
  'royt:endpoints': {
    reddit: server.baseUrl,
    oldReddit: server.baseUrl,
    arctic: server.baseUrl,
    pullpush: server.baseUrl,
    ueddit: server.baseUrl,
  },
});
await context.route('https://www.youtube.com/**', async (route) => {
  const url = route.request().url();
  if (url.includes('/watch')) {
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: fs.readFileSync('tests/fixtures/youtube.html', 'utf8'),
    });
    return;
  }
  await route.fulfill({ status: 204, body: '' });
});

fs.mkdirSync('evidence', { recursive: true });

for (const scenario of ['happy', 'mirror', 'empty', 'error']) {
  server.reset(scenario);
  await worker.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const keys = Object.keys(all).filter((key) => key.startsWith('royt:cache:'));
    if (keys.length) await chrome.storage.local.remove(keys);
  });
  const page = await context.newPage();
  await page.goto('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const root = document.getElementById('royt');
      return root && ['ready', 'empty', 'error'].includes(root.dataset.roytState);
    },
    null,
    { timeout: 30000 }
  );
  await page.waitForTimeout(500);
  await page.screenshot({ path: `evidence/mock-${scenario}.png`, scale: 'css' });
  const info = await getRoYTDebug(page);
  fs.writeFileSync(`evidence/mock-${scenario}.json`, JSON.stringify({ scenario, state: info.state, source: info.source, threads: info.threads, comments: info.comments, error: info.error }, null, 2));
  await page.close();
}

const extensionId = new URL(worker.url()).host;
const options = await context.newPage();
await options.goto(`chrome-extension://${extensionId}/options/options.html`);
await options.waitForSelector('#preferMirror');
await options.screenshot({ path: 'evidence/options.png', scale: 'css' });
await options.close();

await context.close();
await server.stop();
console.log('screenshots written to evidence/');
