import { launch, getRoYTDebug, waitForState, redactUser } from './lib.mjs';
import fs from 'node:fs';

const args = Object.fromEntries(
  process.argv.slice(2).map((value) => {
    const [key, ...rest] = value.replace(/^--/, '').split('=');
    return [key, rest.join('=')];
  })
);
const videoId = args.video || 'dQw4w9WgXcQ';
const shotPath = args.shot || '/tmp/royt-live-write.png';
const jsonPath = args.json || '';
const { context, page } = await launch({ headless: true, profile: 'live-write-' + Date.now(), withCookies: true });
const logs = [];
page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
page.on('pageerror', (error) => logs.push(`[pageerror] ${error.message}`));

await page.goto(`https://www.youtube.com/watch?v=${videoId}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForTimeout(4000);
const info = await waitForState(page, ['ready', 'error', 'empty'], 90000);
console.log('INITIAL', JSON.stringify({ state: info.state, signedIn: info.signedIn, comments: info.comments, source: info.source }));

const results = {};
const comment = page.locator('#royt article.royt_comment').first();
const commentId = await comment.getAttribute('data-id');
results.commentId = commentId;

const archivedNotice = await page.locator('#royt .royt_notice').first().innerText().catch(() => '');
const isArchived = /archived/i.test(archivedNotice);
const scoreBefore = (await comment.locator('> .royt_comment_main .royt_comment_score').innerText()).trim();
results.archived = {
  isArchived,
  notice: archivedNotice.slice(0, 200),
  disabledVotes: await page.locator('#royt .royt_vote:disabled').count(),
};

if (!isArchived) {
  await comment.locator('> .royt_comment_main .royt_vote_up').click();
  await page.waitForTimeout(1800);
  results.afterUpvote = {
    score: (await comment.locator('> .royt_comment_main .royt_comment_score').innerText()).trim(),
    active: await comment.locator('> .royt_comment_main .royt_vote_up').evaluate((node) => node.classList.contains('royt_vote_active')),
    toast: await page.locator('#royt .royt_toast').innerText().catch(() => ''),
  };
  await comment.locator('> .royt_comment_main .royt_vote_up').click();
  await page.waitForTimeout(1800);
  results.afterUnvote = {
    score: (await comment.locator('> .royt_comment_main .royt_comment_score').innerText()).trim(),
    before: scoreBefore,
    active: await comment.locator('> .royt_comment_main .royt_vote_up').evaluate((node) => node.classList.contains('royt_vote_active')),
    toast: await page.locator('#royt .royt_toast').innerText().catch(() => ''),
  };
} else {
  results.voteCheck = {
    allDisabled: (await page.locator('#royt .royt_vote:disabled').count()) === (await page.locator('#royt .royt_vote').count()),
    signInHint: await page.locator('#royt .royt_signin').innerText().catch(() => ''),
  };
}

const saveButton = comment.locator('> .royt_comment_main .royt_save_comment');
results.saveBefore = (await saveButton.innerText()).trim();
await saveButton.click();
await page.waitForTimeout(1800);
results.afterSave = {
  label: (await saveButton.innerText()).trim(),
  toast: await page.locator('#royt .royt_toast').innerText().catch(() => ''),
};
await saveButton.click();
await page.waitForTimeout(1800);
results.afterUnsave = {
  label: (await saveButton.innerText()).trim(),
  toast: await page.locator('#royt .royt_toast').innerText().catch(() => ''),
};

const loadMore = page.locator('#royt button[data-action="load-more"]').first();
if (await loadMore.count()) {
  const before = await page.locator('#royt article.royt_comment').count();
  await loadMore.click();
  await page.waitForTimeout(5000);
  const after = await page.locator('#royt article.royt_comment').count();
  results.loadMore = { before, after, toast: await page.locator('#royt .royt_toast').innerText().catch(() => '') };
}

await page.evaluate(() => {
  const root = document.getElementById('royt');
  window.scrollTo(0, root.getBoundingClientRect().top + window.scrollY - 70);
});
await page.waitForTimeout(800);
await redactUser(page);
await page.screenshot({ path: shotPath, scale: 'css' });
console.log('RESULTS', JSON.stringify(results, null, 1));
if (jsonPath) fs.writeFileSync(jsonPath, JSON.stringify({ videoId, results }, null, 2));
fs.writeFileSync('/tmp/royt-live-write.log', logs.join('\n'));
console.log('ERRORS', logs.filter((line) => line.includes('error') || line.includes('failed')).slice(-20).join('\n'));
await context.close();
