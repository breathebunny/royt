import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

export const EXTENSION_PATH = process.env.ROYT_EXT_PATH
  ? path.resolve(process.env.ROYT_EXT_PATH)
  : path.resolve('.');

export function redditCookies() {
  const file = process.env.ROYT_COOKIES || '/tmp/reddit-cookies.json';
  if (!fs.existsSync(file)) return [];
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return raw.map((cookie) => ({
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    expires: cookie.expires > 0 ? Math.floor(cookie.expires) : -1,
    httpOnly: Boolean(cookie.httpOnly),
    secure: Boolean(cookie.secure),
    sameSite: cookie.sameSite === 'None' ? 'None' : cookie.sameSite === 'Strict' ? 'Strict' : 'Lax',
  }));
}

export async function launch({ headless = true, profile = 'default', withCookies = false, viewport, extensionPath } = {}) {
  const extension = extensionPath || EXTENSION_PATH;
  const userDataDir = `/tmp/royt-e2e-profile-${profile}`;
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless,
    channel: 'chromium',
    viewport: viewport || { width: 1440, height: 1000 },
    locale: 'en-US',
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
  if (withCookies) {
    const cookies = redditCookies();
    if (cookies.length) await context.addCookies(cookies);
  }
  const page = await context.newPage();
  return { context, page };
}

export async function extensionWorker(context) {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  return worker;
}

export async function setStorage(context, entries) {
  const worker = await extensionWorker(context);
  await worker.evaluate(async (payload) => {
    await chrome.storage.local.set(payload);
  }, entries);
}

export async function getRoYTDebug(page) {
  return page.evaluate(() => {
    const root = document.getElementById('royt');
    if (!root) return { present: false };
    return {
      present: true,
      state: root.dataset.roytState,
      source: root.dataset.roytSource,
      threads: Number(root.dataset.roytThreads || 0),
      comments: Number(root.dataset.roytComments || 0),
      error: root.dataset.roytError,
      signedIn: root.dataset.roytSignedIn,
      truncated: root.dataset.roytTruncated,
      text: root.innerText.slice(0, 4000),
      tabs: [...root.querySelectorAll('.royt_tab')].map((tab) => tab.innerText.trim()),
      titles: [...root.querySelectorAll('.royt_thread_title_link')].map((node) => node.innerText.trim()),
      commentsRendered: root.querySelectorAll('article.royt_comment').length,
    };
  });
}

export async function waitForState(page, states, timeout = 60000) {
  const wanted = Array.isArray(states) ? states : [states];
  await page.waitForFunction(
    (expected) => {
      const root = document.getElementById('royt');
      if (!root) return false;
      return expected.includes(root.dataset.roytState);
    },
    wanted,
    { timeout }
  );
  return getRoYTDebug(page);
}

export async function redactUser(page, username = process.env.ROYT_REDACT_USERNAME) {
  if (!username) return;
  await page.evaluate((name) => {
    const root = document.getElementById('royt');
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (node.nodeValue && node.nodeValue.includes(name)) {
        node.nodeValue = node.nodeValue.split(name).join('redacted-user');
      }
    }
    for (const element of root.querySelectorAll('[data-username]')) {
      element.setAttribute('data-username', 'redacted-user');
    }
    for (const anchor of root.querySelectorAll('a[href*="/user/"]')) {
      if (anchor.href.includes(name)) anchor.href = anchor.href.split(name).join('redacted-user');
    }
  }, username);
}

export function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}
