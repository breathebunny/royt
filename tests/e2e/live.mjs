import { launch, getRoYTDebug, waitForState } from './lib.mjs';
import fs from 'node:fs';

const videoId = process.argv[2] || 'dQw4w9WgXcQ';
const withCookies = process.argv[3] !== 'anon';
const { context, page } = await launch({ headless: true, profile: withCookies ? 'live-auth' : 'live-anon', withCookies });

const logs = [];
page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
page.on('pageerror', (error) => logs.push(`[pageerror] ${error.message}`));
page.on('requestfailed', (request) => {
  if (request.url().includes('reddit') || request.url().includes('arctic') || request.url().includes('pullpush')) {
    logs.push(`[requestfailed] ${request.url()} :: ${request.failure()?.errorText}`);
  }
});

await page.goto(`https://www.youtube.com/watch?v=${videoId}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForTimeout(5000);
await page.evaluate(() => window.scrollBy(0, 900));
try {
  const info = await waitForState(page, ['ready', 'empty', 'error'], 90000);
  console.log(JSON.stringify(info, null, 2));
} catch (error) {
  console.log('WAIT FAILED', error.message);
  console.log(JSON.stringify(await getRoYTDebug(page), null, 2));
}
await page.evaluate(() => {
  const root = document.getElementById('royt');
  if (root) window.scrollTo(0, root.getBoundingClientRect().top + window.scrollY - 70);
});
await page.waitForTimeout(700);
await page.screenshot({ path: `/tmp/royt-live-${withCookies ? 'auth' : 'anon'}.png`, scale: 'css', fullPage: false });
fs.writeFileSync(`/tmp/royt-live-${withCookies ? 'auth' : 'anon'}.log`, logs.join('\n'));
console.log('LOGS\n' + logs.filter((line) => line.includes('RoYT') || line.includes('error') || line.includes('warning')).slice(-40).join('\n'));
await context.close();
