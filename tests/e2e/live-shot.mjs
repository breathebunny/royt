import fs from 'node:fs';
import { launch, extensionWorker, setStorage, waitForState, redactUser } from './lib.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).map((value) => {
    const [key, ...rest] = value.replace(/^--/, '').split('=');
    return [key, rest.join('=')];
  })
);
const videoId = args.video || 'dQw4w9WgXcQ';
const withCookies = args.mode !== 'anon';
const shot = args.shot || `/tmp/royt-live-${withCookies ? 'auth' : 'anon'}.png`;
const jsonPath = args.json || '';

const { context, page } = await launch({
  headless: true,
  profile: `live-shot-${withCookies ? 'auth' : 'anon'}-${Date.now()}`,
  withCookies,
  viewport: { width: 1440, height: 1000 },
});
if (args.endpoints) {
  const worker = await extensionWorker(context);
  const base = args.endpoints;
  await setStorage(context, { 'royt:endpoints': { reddit: base, oldReddit: base, arctic: base, pullpush: base, ueddit: base } });
}
const logs = [];
page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
page.on('pageerror', (error) => logs.push(`[pageerror] ${error.message}`));

await page.goto(`https://www.youtube.com/watch?v=${videoId}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForTimeout(4000);
const info = await waitForState(page, ['ready', 'error', 'empty'], 90000);
await page.evaluate(() => {
  const root = document.getElementById('royt');
  if (root) window.scrollTo(0, root.getBoundingClientRect().top + window.scrollY - 70);
});
await page.waitForTimeout(800);
await redactUser(page);
fs.mkdirSync(shot.split('/').slice(0, -1).join('/') || '.', { recursive: true });
await page.screenshot({ path: shot, scale: 'css' });
const visible = await page.evaluate(() => {
  const root = document.getElementById('royt');
  return {
    state: root.dataset.roytState,
    videoId: root.dataset.roytVideoId,
    source: root.dataset.roytSource,
    threads: Number(root.dataset.roytThreads || 0),
    comments: Number(root.dataset.roytComments || 0),
    signedIn: root.dataset.roytSignedIn === 'true',
    error: root.dataset.roytError,
    archived: /archived/i.test(root.innerText),
    tabs: [...root.querySelectorAll('.royt_tab')].map((tab) => tab.innerText.trim()),
    tabSelect: root.querySelector('.royt_tab_select')?.value || null,
  };
});
console.log(JSON.stringify(visible, null, 1));
console.log('LOGS', logs.filter((line) => line.includes('RoYT') || line.includes('pageerror')).slice(-20).join('\n'));
if (jsonPath) fs.writeFileSync(jsonPath, JSON.stringify({ videoId, withCookies, ...visible, logs: logs.filter((line) => line.includes('RoYT')) }, null, 2));
await context.close();
