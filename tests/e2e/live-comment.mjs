import fs from 'node:fs';
import { launch, extensionWorker, getRoYTDebug, waitForState, redactUser } from './lib.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).map((value) => {
    const [key, ...rest] = value.replace(/^--/, '').split('=');
    return [key, rest.join('=')];
  })
);
const videoId = args.video || 'C2R_kAGcyfI';
const shotPath = args.shot || '/tmp/royt-live-comment.png';
const jsonPath = args.json || '';
const text = `RoYT extension test comment ${Date.now()} (deleting immediately).`;

const { context, page } = await launch({
  headless: true,
  profile: `live-comment-${Date.now()}`,
  withCookies: true,
  viewport: { width: 1440, height: 1000 },
});
const logs = [];
page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
page.on('pageerror', (error) => logs.push(`[pageerror] ${error.message}`));
page.on('dialog', (dialog) => dialog.accept());

const result = { videoId, text, posted: false, deleted: false, errors: [] };
let worker = null;
try {
  await page.goto(`https://www.youtube.com/watch?v=${videoId}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(4000);
  result.initial = await waitForState(page, ['ready', 'error', 'empty'], 90000);
  if (result.initial.state !== 'ready') throw new Error('RoYT did not reach ready: ' + result.initial.state);

  const testTab = page.locator('#royt .royt_tab', { hasText: 'r/test' });
  if (await testTab.count()) {
    await testTab.first().click();
    await page.waitForTimeout(4000);
  } else if (await page.locator('#royt select[data-action="select-group"]').count()) {
    const select = page.locator('#royt select[data-action="select-group"]');
    const option = await select.locator('option', { hasText: 'r/test' }).getAttribute('value');
    if (option != null) {
      await select.selectOption(option);
      await page.waitForTimeout(4000);
    }
  }
  result.thread = await getRoYTDebug(page);

  await page.locator('#royt .royt_thread button[data-action="reply"]').first().click();
  await page.waitForSelector('#royt .royt_comment_form textarea');
  await page.locator('#royt .royt_comment_form textarea').fill(text);
  await page.locator('#royt .royt_comment_form button[type="submit"]').click();

  const postedArticle = page.locator('#royt article.royt_comment', { hasText: text });
  await postedArticle.first().waitFor({ timeout: 20000 });
  result.posted = true;
  result.postedId = await postedArticle.first().getAttribute('data-id');
  result.postToast = await page.locator('#royt .royt_toast').innerText().catch(() => '');

  const editedText = text + ' [edited]';
  await postedArticle.first().locator('> .royt_comment_main button[data-action="edit"]').click();
  await page.waitForSelector('#royt .royt_comment_form textarea');
  await page.locator('#royt .royt_comment_form textarea').fill(editedText);
  await page.locator('#royt .royt_comment_form button[type="submit"]').click();
  await page.waitForFunction(
    ({ id, needle }) => {
      const article = document.querySelector(`#royt article[data-id="${id}"]`);
      if (!article || article.querySelector('.royt_comment_form')) return false;
      const body = article.querySelector(':scope > .royt_comment_main > .royt_comment_body');
      return Boolean(body && body.innerText.includes(needle));
    },
    { id: result.postedId, needle: editedText },
    { timeout: 20000 }
  );
  result.edited = true;
  result.editToast = await page.locator('#royt .royt_toast').innerText().catch(() => '');

  await page.evaluate((id) => {
    const article = document.querySelector(`#royt article[data-id="${id}"]`);
    if (article) article.scrollIntoView({ block: 'center' });
  }, result.postedId);
  await page.waitForTimeout(500);
  await redactUser(page);
  await page.screenshot({ path: shotPath, scale: 'css' });

  await page.locator(`#royt article[data-id="${result.postedId}"] > .royt_comment_main button[data-action="delete"]`).click();
  await page.waitForFunction(
    (id) => !document.querySelector(`#royt article[data-id="${id}"]`),
    result.postedId,
    { timeout: 15000 }
  );
  result.deleted = true;
  result.deleteToast = await page.locator('#royt .royt_toast').innerText().catch(() => '');
} catch (error) {
  result.errors.push(error.message);
  result.debug = await getRoYTDebug(page).catch(() => null);
} finally {
  if (!result.deleted && result.postedId) {
    try {
      worker = await extensionWorker(context);
      const status = await worker.evaluate(async (name) => {
        const me = await (await fetch('https://www.reddit.com/api/me.json', { credentials: 'include' })).json();
        const response = await fetch('https://www.reddit.com/api/del', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ uh: me.data.modhash, id: name }).toString(),
        });
        return response.status;
      }, result.postedId);
      result.fallbackDeleteStatus = status;
      result.deleted = status === 200;
    } catch (error) {
      result.errors.push('cleanup failed: ' + error.message);
    }
  }
  result.logs = logs.filter((line) => line.includes('RoYT') || line.includes('pageerror'));
  if (jsonPath) fs.writeFileSync(jsonPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 1));
  await context.close();
}
