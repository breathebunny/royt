import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch, extensionWorker, setStorage } from './lib.mjs';
import { buildTestExtension } from './test-extension.mjs';
import { createMockServer } from '../mock-server.mjs';

const server = createMockServer();
const port = await server.start();

const testExtension = buildTestExtension();
const { context } = await launch({
  headless: true,
  profile: 'mock-' + Date.now(),
  viewport: { width: 1440, height: 1000 },
  extensionPath: testExtension,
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

async function setSyncStorage(values) {
  await worker.evaluate(async (payload) => {
    await chrome.storage.sync.set(payload);
  }, values);
}

await setSyncStorage({
  hiddenPostScoreThreshold: -1,
  hiddenCommentScoreThreshold: -1,
  defaultDisplayAction: 'royt',
  threadSortType: 'confidence',
  showDiagnostics: true,
  preferMirror: false,
  excludedSubredditsSelectedByUser: [],
  channelDisplayActions: {},
});

await context.route('https://www.youtube.com/**', async (route) => {
  const url = route.request().url();
  if (url.includes('/watch')) {
    const fixture = url.includes('noComments1')
      ? 'tests/fixtures/youtube-comments-disabled.html'
      : 'tests/fixtures/youtube.html';
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: fs.readFileSync(fixture, 'utf8'),
    });
    return;
  }
  await route.fulfill({ status: 204, body: '' });
});

async function clearCache() {
  await worker.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const keys = Object.keys(all).filter((key) => key.startsWith('royt:cache:'));
    if (keys.length) await chrome.storage.local.remove(keys);
  });
}

const consoleErrors = [];

async function openPage(videoId) {
  const page = await context.newPage();
  page.on('pageerror', (error) => consoleErrors.push({ videoId, error: error.message }));
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      !/ERR_CERT|Failed to load resource|\[RoYT\]/.test(message.text())
    ) {
      consoleErrors.push({ videoId, error: message.text() });
    }
  });
  await page.goto(`https://www.youtube.com/watch?v=${videoId}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return page;
}

async function roytInfo(page) {
  return page.evaluate(() => {
    const root = document.getElementById('royt');
    if (!root) return { present: false };
    return {
      present: true,
      state: root.dataset.roytState,
      videoId: root.dataset.roytVideoId,
      source: root.dataset.roytSource,
      threads: Number(root.dataset.roytThreads || 0),
      comments: Number(root.dataset.roytComments || 0),
      error: root.dataset.roytError,
      signedIn: root.dataset.roytSignedIn === 'true',
      text: root.innerText,
      tabs: [...root.querySelectorAll('.royt_tab')].map((tab) => tab.innerText.replace(/\s+/g, ' ').trim()),
      firstTitle: root.querySelector('.royt_thread_title_link')?.innerText.trim() || '',
      articles: [...root.querySelectorAll('article.royt_comment')].map((article) => ({
        id: article.dataset.id,
        text: article.innerText.slice(0, 300),
      })),
      hasLoadMore: Boolean(root.querySelector('button[data-action="load-more"]')),
      hasRetry: Boolean(root.querySelector('button[data-action="retry"]')),
      hasScript: Boolean(root.querySelector('script')),
      hasIframe: Boolean(root.querySelector('iframe')),
      dangerousAttributes: [...root.querySelectorAll('*')].some(
        (node) => [...node.attributes].some((attribute) => attribute.name.startsWith('on'))
      ),
      youtubeHidden: (document.querySelector('ytd-comments#comments #sections') || {}).style?.display === 'none',
      sortValue: root.querySelector('select[data-action="sort"]')?.value,
    };
  });
}

async function waitForState(page, states, timeout = 30000) {
  await page.waitForFunction(
    (wanted) => {
      const root = document.getElementById('royt');
      return root && wanted.includes(root.dataset.roytState);
    },
    states,
    { timeout }
  );
  return roytInfo(page);
}

async function clickAction(page, action, selector) {
  const target = selector || `[data-action="${action}"]`;
  await page.locator(target).first().click();
}

async function waitForRequest(predicate, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const found = server.requests().filter(predicate);
    if (found.length) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timed out waiting for request');
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('PASS', name);
  } catch (error) {
    results.push({ name, ok: false, error: error.message, stack: error.stack });
    console.log('FAIL', name, '\n  ' + error.message);
  }
}

await test('happy path renders Reddit threads and comments', async () => {
  server.reset('happy');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  const info = await waitForState(page, ['ready', 'error', 'empty']);
  assert.equal(info.state, 'ready');
  assert.equal(info.source, 'reddit');
  assert.equal(info.threads, 2);
  assert.equal(info.signedIn, true);
  assert.deepEqual(info.tabs, ['r/testsub', 'r/othersub']);
  assert.equal(info.comments, 3);
  assert.match(info.firstTitle, /A & test thread with "quotes"/);
  assert.equal(info.sortValue, 'confidence');
  assert.equal(info.youtubeHidden, true);
  assert.match(info.text, /1,234 points/);
  assert.equal(info.hasLoadMore, true);
  assert.match(info.text, /Load 3 more replies/);
  await page.close();
});

await test('comment HTML is sanitised (no script, iframe or event handlers)', async () => {
  server.reset('happy');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  const info = await waitForState(page, ['ready', 'error', 'empty']);
  assert.equal(info.hasScript, false);
  assert.equal(info.hasIframe, false);
  assert.equal(info.dangerousAttributes, false);
  const xss = await page.evaluate(() => window.__royt_xss);
  assert.equal(xss, undefined);
  assert.match(info.text, /First comment/);
  assert.match(info.text, /A reply that tries XSS/);
  await page.close();
});

await test('mirror fallback when Reddit is signed out and blocking', async () => {
  server.reset('mirror');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  const info = await waitForState(page, ['ready', 'error', 'empty']);
  assert.equal(info.state, 'ready');
  assert.equal(info.source, 'arctic');
  assert.equal(info.threads, 1);
  assert.deepEqual(info.tabs, ['r/mirrorsub']);
  assert.equal(info.signedIn, false);
  assert.equal(info.comments, 2);
  assert.match(info.text, /Comment served by the Arctic Shift mirror/);
  const disabledVotes = await page.evaluate(
    () => document.querySelectorAll('#royt .royt_vote:disabled').length
  );
  assert.ok(disabledVotes >= 2, 'vote buttons should be disabled when signed out');
  await page.close();
});

await test('empty state when no thread links to the video', async () => {
  server.reset('empty');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  const info = await waitForState(page, ['ready', 'error', 'empty']);
  assert.equal(info.state, 'empty');
  assert.match(info.text, /No Reddit threads found/);
  assert.equal(info.hasRetry, true);
  await page.close();
});

await test('error state when every search source fails', async () => {
  server.reset('error');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  const info = await waitForState(page, ['ready', 'error', 'empty']);
  assert.equal(info.state, 'error');
  assert.equal(info.error, 'UNAVAILABLE');
  assert.match(info.text, /Every source RoYT tried failed/);
  assert.match(info.text, /What RoYT tried/);
  assert.equal(info.hasRetry, true);
  await page.close();
});

await test('thread error shows per-source attempts', async () => {
  server.reset('threadError');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  const info = await waitForState(page, ['ready', 'error', 'empty']);
  assert.equal(info.state, 'error');
  assert.match(info.text, /What RoYT tried/);
  assert.match(info.text, /arctic/);
  assert.equal(info.hasRetry, true);
  await page.close();
});

await test('malformed Reddit JSON falls back to the mirror', async () => {
  server.reset('malformed');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  const info = await waitForState(page, ['ready', 'error', 'empty']);
  assert.equal(info.state, 'ready');
  assert.equal(info.source, 'arctic');
  assert.match(info.text, /Nested mirror reply/);
  await page.close();
});

await test('load more comments appends replies', async () => {
  server.reset('happy');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  await waitForState(page, ['ready', 'error', 'empty']);
  await page.locator('#royt button[data-action="load-more"]').first().click();
  await page.waitForSelector('#royt article[data-id="t1_c9"]', { timeout: 10000 });
  const info = await roytInfo(page);
  assert.equal(info.comments, 4);
  assert.match(info.text, /A comment loaded from morechildren/);
  const posts = await waitForRequest((request) => request.path === '/api/morechildren');
  assert.match(posts[0].body, /children=c9%2Cc10%2Cc11/);
  await page.close();
});

await test('reply form posts a comment, then edits and deletes it', async () => {
  server.reset('happy');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  await waitForState(page, ['ready', 'error', 'empty']);

  await page.locator('#royt button[data-action="reply"][data-id="t1_c1"]').first().click();
  await page.waitForSelector('#royt .royt_comment_form textarea');
  await page.locator('#royt .royt_comment_form textarea').fill('Hello from the E2E suite.');
  await page.locator('#royt .royt_comment_form button[type="submit"]').click();

  await page.waitForSelector('#royt article[data-id="t1_newcomment"]', { timeout: 10000 });
  const posted = await waitForRequest((request) => request.path === '/api/comment');
  assert.match(posted[0].body, /thing_id=t1_c1/);
  assert.match(posted[0].body, /Hello\+from\+the\+E2E\+suite/);
  assert.match(await page.locator('#royt article[data-id="t1_newcomment"]').innerText(), /Hello from the E2E suite/);

  await page.locator('#royt article[data-id="t1_newcomment"] button[data-action="edit"]').click();
  await page.waitForSelector('#royt .royt_comment_form textarea');
  await page.locator('#royt .royt_comment_form textarea').fill('Edited by the E2E suite.');
  await page.locator('#royt .royt_comment_form button[type="submit"]').click();
  await waitForRequest((request) => request.path === '/api/editusertext');
  await page.waitForFunction(() =>
    document.querySelector('#royt article[data-id="t1_newcomment"]')?.innerText.includes('Edited by the E2E suite.')
  );

  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('#royt article[data-id="t1_newcomment"] button[data-action="delete"]').click();
  await waitForRequest((request) => request.path === '/api/del');
  await page.waitForFunction(() => !document.querySelector('#royt article[data-id="t1_newcomment"]'));
  await page.close();
});

await test('vote and save round-trips send the right Reddit API calls', async () => {
  server.reset('happy');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  await waitForState(page, ['ready', 'error', 'empty']);

  const comment = page.locator('#royt article[data-id="t1_c1"]');
  await comment.locator('> .royt_comment_main .royt_vote_up').click();
  const votesUp = await waitForRequest((request) => request.path === '/api/vote');
  assert.match(votesUp[0].body, /dir=1/);

  await comment.locator('> .royt_comment_main .royt_vote_up').click();
  const votesNone = await waitForRequest((request) => request.path === '/api/vote' && /dir=0/.test(request.body));
  assert.ok(votesNone.length >= 1);

  await comment.locator('> .royt_comment_main .royt_save_comment').click();
  await waitForRequest((request) => request.path === '/api/save');
  await comment.locator('> .royt_comment_main .royt_save_comment').click();
  await waitForRequest((request) => request.path === '/api/unsave');
  await page.close();
});

await test('report dialog sends a report to Reddit', async () => {
  server.reset('happy');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  await waitForState(page, ['ready', 'error', 'empty']);
  await page.locator('#royt article[data-id="t1_c1"] > .royt_comment_main button[data-action="report"]').click();
  await page.waitForSelector('#royt .royt_overlay');
  await page.locator('#royt .royt_overlay button[type="submit"]').click();
  const reports = await waitForRequest((request) => request.path === '/api/report');
  assert.match(reports[0].body, /thing_id=t1_c1/);
  assert.match(reports[0].body, /reason=spam/);
  await page.waitForFunction(() => !document.querySelector('#royt .royt_overlay'));
  assert.match(await page.locator('#royt .royt_toast').innerText(), /Report sent/);
  await page.close();
});

await test('SPA navigation tears down and reloads for the new video', async () => {
  server.reset('happy');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  const first = await waitForState(page, ['ready', 'error', 'empty']);
  assert.equal(first.state, 'ready');

  await page.evaluate(() => {
    history.pushState({}, '', '/watch?v=QQQQQQQQQQQ');
    window.dispatchEvent(new Event('yt-navigate-finish'));
  });
  const second = await waitForState(page, ['empty', 'error']);
  assert.equal(second.videoId, 'QQQQQQQQQQQ');
  assert.equal(second.state, 'empty');

  await page.evaluate(() => {
    history.pushState({}, '', '/watch?v=dQw4w9WgXcQ');
    window.dispatchEvent(new Event('yt-navigate-finish'));
  });
  const third = await waitForState(page, ['ready', 'error']);
  assert.equal(third.state, 'ready');
  assert.equal(third.videoId, 'dQw4w9WgXcQ');
  await page.close();
});

await test('switching to YouTube comments shows YouTube and the return pill', async () => {
  server.reset('happy');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  await waitForState(page, ['ready', 'error', 'empty']);
  await page.locator('#royt button[data-action="switch-youtube"]').click();
  const switched = await page.evaluate(() => {
    const root = document.getElementById('royt');
    const sections = document.querySelector('ytd-comments#comments #sections');
    const pill = document.getElementById('royt_show_reddit');
    return {
      roytHidden: root.style.display === 'none',
      youtubeVisible: sections.style.display !== 'none',
      pill: pill ? pill.textContent : null,
    };
  });
  assert.equal(switched.roytHidden, true);
  assert.equal(switched.youtubeVisible, true);
  assert.match(switched.pill, /Show Reddit comments/);

  await page.locator('#royt_show_reddit').click();
  const restored = await page.evaluate(() => ({
    roytVisible: document.getElementById('royt').style.display !== 'none',
    youtubeHidden: document.querySelector('ytd-comments#comments #sections').style.display === 'none',
    pill: Boolean(document.getElementById('royt_show_reddit')),
  }));
  assert.equal(restored.roytVisible, true);
  assert.equal(restored.youtubeHidden, true);
  assert.equal(restored.pill, false);
  await page.close();
});

await test('channel toggle persists and hides Reddit per channel', async () => {
  server.reset('happy');
  await clearCache();
  await setSyncStorage({ channelDisplayActions: {} });
  const page = await openPage('dQw4w9WgXcQ');
  await waitForState(page, ['ready', 'error', 'empty']);
  const toggle = page.locator('#royt input[data-action="toggle-channel"]');
  assert.equal(await toggle.isChecked(), true);
  await toggle.uncheck();
  await page.waitForTimeout(400);
  assert.equal(
    await page.evaluate(() => document.querySelector('ytd-comments#comments #sections').style.display === 'none'),
    false
  );
  const stored = await worker.evaluate(async () => (await chrome.storage.sync.get('channelDisplayActions')).channelDisplayActions);
  assert.equal(stored.TestChannel, 'gplus');
  await page.close();
  await setSyncStorage({ channelDisplayActions: {} });
});

await test('preferMirror uses Arctic Shift even when signed in', async () => {
  server.reset('happy');
  await clearCache();
  await setSyncStorage({ preferMirror: true });
  const page = await openPage('dQw4w9WgXcQ');
  const info = await waitForState(page, ['ready', 'error', 'empty']);
  assert.equal(info.state, 'ready');
  assert.equal(info.source, 'arctic');
  assert.deepEqual(info.tabs, ['r/mirrorsub']);
  const redditSearchCalls = server.requests().filter((request) => request.path === '/search/');
  assert.equal(redditSearchCalls.length, 0);
  await page.close();
  await setSyncStorage({ preferMirror: false });
});

await test('settings gear opens the options page', async () => {
  server.reset('happy');
  await clearCache();
  const page = await openPage('dQw4w9WgXcQ');
  await waitForState(page, ['ready', 'error', 'empty']);
  const popupPromise = context.waitForEvent('page', { timeout: 10000 });
  await page.locator('#royt button[data-action="open-options"]').click();
  const popup = popupPromise ? await popupPromise : null;
  assert.ok(popup, 'options page did not open');
  await popup.waitForLoadState('domcontentloaded');
  assert.match(popup.url(), /options\/options\.html$/);
  await popup.close();
  await page.close();
});

await test('options page renders, saves and clears cache', async () => {
  const workerUrl = worker.url();
  const extensionId = new URL(workerUrl).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options/options.html`);
  await page.waitForSelector('#preferMirror');
  assert.equal(await page.locator('#showDiagnostics').isChecked(), true);
  await page.locator('#preferMirror').check();
  await page.locator('#hiddenCommentScoreThreshold').fill('5');
  await page.locator('button.primary').click();
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('saved'));
  const stored = await worker.evaluate(async () => {
    const result = await chrome.storage.sync.get(null);
    return { preferMirror: result.preferMirror, threshold: result.hiddenCommentScoreThreshold };
  });
  assert.equal(stored.preferMirror, true);
  assert.equal(stored.threshold, 5);
  await page.locator('#clearCache').click();
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('Cleared'));
  await page.close();
  await setSyncStorage({ preferMirror: false, hiddenCommentScoreThreshold: -1 });
});

await test('no uncaught page errors during the suite', async () => {
  assert.deepEqual(consoleErrors, []);
});

console.log('\nSummary:', results.filter((result) => result.ok).length + '/' + results.length + ' passed');
fs.mkdirSync('evidence', { recursive: true });
fs.writeFileSync(
  'evidence/e2e-report.json',
  JSON.stringify({ when: new Date().toISOString(), results, consoleErrors, scenarios: Object.keys((await import('../mock-server.mjs')).SCENARIOS) }, null, 2)
);

await context.close();
await server.stop();
if (results.some((result) => !result.ok)) process.exit(1);
