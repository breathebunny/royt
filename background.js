/*
 * RoYT background service worker.
 *
 * All network access is funnelled through this worker instead of the content
 * script.  Content scripts are bound by the CORS policy of the page they run
 * in (youtube.com), which means they cannot read Reddit's JSON/HTML directly.
 * An extension background context with host permissions can, and it can also
 * attach the user's Reddit session cookies.
 *
 * The worker adds the behaviour the 2.x extension never had:
 *   - per-host request queues and polite rate limiting
 *   - timeouts and retries with backoff
 *   - response caching
 *   - a safe host allow-list
 *   - diagnostics for the UI error panel
 */
"use strict";

const DEFAULTS = {
  reddit: "https://www.reddit.com",
  oldReddit: "https://old.reddit.com",
  arctic: "https://arctic-shift.photon-reddit.com",
  pullpush: "https://api.pullpush.io",
  ueddit: "https://www.ueddit.com",
};

const MIN_INTERVAL = {
  "arctic-shift.photon-reddit.com": 1200,
  "api.pullpush.io": 400,
  "www.reddit.com": 250,
  "old.reddit.com": 250,
};

const CACHE_PREFIX = "royt:cache:v1:";
const CACHE_LIMIT = 80;
const MAX_BODY_BYTES = 8 * 1024 * 1024;

let endpointsPromise = null;
let queue = Promise.resolve();
const hostLastRequest = new Map();
const hostCooldown = new Map();
const diagnostics = [];
let requestCounter = 0;

function now() {
  return Date.now();
}

function storageGet(keys) {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get(keys, (value) => {
        if (chrome.runtime.lastError) {
          console.warn("[RoYT] storage.get failed:", chrome.runtime.lastError.message);
          resolve({});
        } else {
          resolve(value || {});
        }
      });
    } catch (error) {
      console.warn("[RoYT] storage.get threw:", error);
      resolve({});
    }
  });
}

function storageSet(value) {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.set(value, () => {
        if (chrome.runtime.lastError) {
          console.warn("[RoYT] storage.set failed:", chrome.runtime.lastError.message);
        }
        resolve();
      });
    } catch (error) {
      console.warn("[RoYT] storage.set threw:", error);
      resolve();
    }
  });
}

async function getEndpoints() {
  if (!endpointsPromise) {
    endpointsPromise = storageGet("royt:endpoints").then((stored) => {
      const custom = stored && stored["royt:endpoints"];
      const merged = Object.assign({}, DEFAULTS);
      if (custom && typeof custom === "object") {
        for (const key of Object.keys(DEFAULTS)) {
          if (typeof custom[key] === "string" && custom[key]) {
            merged[key] = custom[key].replace(/\/+$/, "");
          }
        }
      }
      return merged;
    });
  }
  return endpointsPromise;
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (error) {
    return null;
  }
}

function allowedHost(host, endpoints) {
  if (!host) return false;
  const configured = new Set(
    Object.values(endpoints).map((value) => hostOf(value)).filter(Boolean)
  );
  if (configured.has(host)) return true;
  if (host === "127.0.0.1" || host === "localhost") return true;
  if (host === "www.reddit.com" || host === "old.reddit.com" || host === "api.reddit.com") {
    return true;
  }
  if (host.endsWith(".reddit.com")) return true;
  if (host.endsWith(".youtube.com") || host === "youtube.com" || host === "youtu.be") {
    return true;
  }
  if (host.endsWith(".ueddit.com")) return true;
  return false;
}

function hashString(input) {
  let hash = 5381;
  for (let index = 0; index < input.length; index += 1) {
    hash = ((hash << 5) + hash + input.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

function record(entry) {
  diagnostics.push(Object.assign({ at: now() }, entry));
  while (diagnostics.length > 60) diagnostics.shift();
}

async function readCache(key) {
  const stored = await storageGet(CACHE_PREFIX + key);
  const entry = stored[CACHE_PREFIX + key];
  if (!entry || typeof entry !== "object") return null;
  if (typeof entry.expires === "number" && entry.expires < now()) {
    chrome.storage.local.remove(CACHE_PREFIX + key);
    return null;
  }
  return entry;
}

async function writeCache(key, value, ttlMs) {
  if (!ttlMs || ttlMs <= 0) return;
  const fullKey = CACHE_PREFIX + key;
  const payload = {
    value: value,
    expires: now() + ttlMs,
  };
  await storageSet({ [fullKey]: payload });
  // Best-effort pruning.  chrome.storage.local is small; without this the
  // cache would slowly fill up over months of use.
  const all = await storageGet(null);
  const cacheKeys = Object.keys(all).filter((name) => name.startsWith(CACHE_PREFIX));
  if (cacheKeys.length > CACHE_LIMIT) {
    cacheKeys
      .map((name) => ({ name, expires: (all[name] && all[name].expires) || 0 }))
      .sort((a, b) => a.expires - b.expires)
      .slice(0, cacheKeys.length - CACHE_LIMIT)
      .forEach((item) => chrome.storage.local.remove(item.name));
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHost(host) {
  const last = hostLastRequest.get(host) || 0;
  const interval = MIN_INTERVAL[host] || 300;
  const wait = last + interval - now();
  if (wait > 0) await sleep(wait);
  hostLastRequest.set(host, now());
}

function retryDelayMs(attempt, response, error) {
  let delay = 500 * Math.pow(2, attempt - 1);
  if (response) {
    const retryAfter = response.headers.get("retry-after");
    if (retryAfter) {
      const seconds = Number.parseFloat(retryAfter);
      if (Number.isFinite(seconds)) delay = Math.max(delay, seconds * 1000);
    }
    const reset = response.headers.get("x-ratelimit-reset");
    if (reset) {
      const seconds = Number.parseFloat(reset);
      if (Number.isFinite(seconds)) delay = Math.max(delay, seconds * 1000);
    }
  }
  if (error && error.name === "AbortError") return 0;
  return Math.min(delay, 5000);
}

function classifyNetworkError(error, host) {
  if (error && error.name === "AbortError") {
    return { code: "TIMEOUT", message: "The request to " + host + " timed out before it answered." };
  }
  return {
    code: "NETWORK",
    message: (error && error.message) || "Network request failed.",
  };
}

async function performFetch(spec, endpoints) {
  const host = hostOf(spec.url);
  if (!host || !allowedHost(host, endpoints)) {
    return {
      ok: false,
      error: {
        code: "FORBIDDEN_HOST",
        message: "RoYT refused to request an unlisted host: " + host,
      },
    };
  }

  const method = (spec.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "POST") {
    return {
      ok: false,
      error: { code: "BAD_REQUEST", message: "Unsupported HTTP method: " + method },
    };
  }

  const credentials = spec.credentials === "omit" ? "omit" : "include";
  const timeoutMs = Math.min(Math.max(Number(spec.timeoutMs) || 12000, 1000), 45000);
  const cacheKey =
    method +
    " " +
    spec.url +
    (spec.body ? " " + hashString(String(spec.body)) : "");
  if (method === "GET" && !spec.noCache) {
    const cached = await readCache(cacheKey);
    if (cached) {
      return {
        ok: true,
        status: cached.value.status,
        statusText: cached.value.statusText,
        headers: cached.value.headers || {},
        body: cached.value.body,
        finalUrl: cached.value.finalUrl || spec.url,
        fromCache: true,
        attempts: [],
      };
    }
  }

  const cooldown = hostCooldown.get(host);
  if (cooldown && cooldown.until > now() && !spec.bypassCooldown) {
    return {
      ok: false,
      error: {
        code: "RATE_LIMIT",
        message: cooldown.message || "Rate limited by " + host + ".",
        retryAfterMs: cooldown.until - now(),
        url: spec.url,
      },
    };
  }

  const attempts = [];
  const maxAttempts = Number(spec.attempts) || 3;
  let lastFailure = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const attemptStart = now();
    if (attempt > 1) {
      const delay = retryDelayMs(attempt - 1, lastFailure && lastFailure.response, lastFailure && lastFailure.error);
      if (delay > 0) await sleep(delay);
    }
    await waitForHost(host);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response = null;
    try {
      response = await fetch(spec.url, {
        method: method,
        credentials: credentials,
        redirect: "follow",
        headers: Object.assign(
          {
            Accept: spec.accept || "text/html,application/json;q=0.9,*/*;q=0.8",
          },
          spec.headers || {}
        ),
        body: method === "POST" ? spec.body : undefined,
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      attempts.push({
        attempt: attempt,
        status: 0,
        ms: now() - attemptStart,
        error: error && error.name === "AbortError" ? "timeout" : String(error && error.message),
      });
      lastFailure = { error: error, response: null };
      record({ url: spec.url, status: 0, ms: now() - attemptStart, attempt: attempt, error: "network" });
      if (attempt === maxAttempts) {
        const classified = classifyNetworkError(error, host);
        return {
          ok: false,
          error: Object.assign(classified, {
            attempts: attempts,
            url: spec.url,
          }),
        };
      }
      continue;
    } finally {
      clearTimeout(timer);
    }

    const ms = now() - attemptStart;
    if (!response.ok) {
      attempts.push({ attempt: attempt, status: response.status, ms: ms });
      record({ url: spec.url, status: response.status, ms: ms, attempt: attempt });
      lastFailure = { response: response, error: null };

      const retryable =
        response.status === 429 ||
        response.status === 422 ||
        response.status >= 500 ||
        response.status === 408;
      if (retryable && attempt < maxAttempts) {
        continue;
      }

      if (response.status === 429 || response.status === 422) {
        const wait = Math.max(
          5000,
          Math.min(retryDelayMs(attempt, response, null), 30000)
        );
        hostCooldown.set(host, {
          until: now() + wait,
          message: host + " asked RoYT to slow down. Retry in about " + Math.ceil(wait / 1000) + "s.",
        });
      }

      let body = "";
      try {
        body = (await response.text()).slice(0, 2000);
      } catch (error) {
        body = "";
      }
      return {
        ok: false,
        error: {
          code: statusCode(response.status),
          message: statusMessage(response.status, host),
          status: response.status,
          retryAfterMs: cooldownFor(host),
          bodySnippet: body,
          attempts: attempts,
          url: spec.url,
        },
      };
    }

    let text = "";
    try {
      text = await response.text();
    } catch (error) {
      attempts.push({ attempt: attempt, status: response.status, ms: now() - attemptStart, error: "body-read" });
      return {
        ok: false,
        error: {
          code: "BODY",
          message: "The response body could not be read.",
          status: response.status,
          attempts: attempts,
          url: spec.url,
        },
      };
    }

    if (text.length > MAX_BODY_BYTES) {
      return {
        ok: false,
        error: {
          code: "TOO_LARGE",
          message: "The response was unexpectedly large (" + text.length + " bytes).",
          status: response.status,
          attempts: attempts,
          url: spec.url,
        },
      };
    }

    const headers = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });

    attempts.push({ attempt: attempt, status: response.status, ms: now() - attemptStart });
    record({ url: spec.url, status: response.status, ms: now() - attemptStart, attempt: attempt });

    const result = {
      ok: true,
      status: response.status,
      statusText: response.statusText,
      headers: headers,
      body: text,
      finalUrl: response.url || spec.url,
      fromCache: false,
      attempts: attempts,
    };

    if (method === "GET" && spec.cacheTtlMs) {
      await writeCache(cacheKey, {
        status: result.status,
        statusText: result.statusText,
        headers: result.headers,
        body: result.body,
        finalUrl: result.finalUrl,
      }, spec.cacheTtlMs);
    }

    return result;
  }

  return {
    ok: false,
    error: {
      code: "UNKNOWN",
      message: "The request failed for an unknown reason.",
      attempts: attempts,
      url: spec.url,
    },
  };
}

function cooldownFor(host) {
  const cooldown = hostCooldown.get(host);
  return cooldown ? Math.max(0, cooldown.until - now()) : 0;
}

function statusCode(status) {
  switch (status) {
    case 401:
      return "AUTH";
    case 403:
      return "BLOCKED";
    case 404:
      return "NOT_FOUND";
    case 429:
      return "RATE_LIMIT";
    case 422:
      return "RATE_LIMIT";
    default:
      if (status >= 500) return "SERVER";
      return "HTTP";
  }
}

function statusMessage(status, host) {
  switch (status) {
    case 401:
      return "Reddit says this request needs a signed-in session.";
    case 403:
      return host + " blocked the request (HTTP 403). This usually means Reddit's bot protection rejected it.";
    case 404:
      return "The requested page or API endpoint does not exist (HTTP 404).";
    case 429:
      return host + " is rate limiting RoYT (HTTP 429).";
    case 422:
      return host + " could not answer in time (HTTP 422) and asked RoYT to slow down.";
    default:
      if (status >= 500) return host + " returned a server error (HTTP " + status + ").";
      return "The request failed with HTTP " + status + ".";
  }
}

async function handleMessage(message) {
  const endpoints = await getEndpoints();

  if (message.type === "royt:http") {
    const spec = message.spec || {};
    const result = await performFetch(spec, endpoints);
    return result;
  }

  if (message.type === "royt:identity") {
    const result = await performFetch(
      {
        url: endpoints.reddit + "/api/me.json",
        credentials: "include",
        timeoutMs: 10000,
        noCache: true,
        attempts: 2,
      },
      endpoints
    );
    if (!result.ok) return result;
    let data;
    try {
      data = JSON.parse(result.body);
    } catch (error) {
      return {
        ok: false,
        error: { code: "PARSE", message: "Reddit returned an unreadable identity response." },
      };
    }
    const user = data && data.data;
    if (!user || !user.name) {
      return {
        ok: false,
        error: { code: "AUTH", message: "Not signed in to Reddit." },
      };
    }
    return {
      ok: true,
      user: {
        name: user.name,
        modhash: user.modhash || "",
        id: user.id || "",
      },
    };
  }

  if (message.type === "royt:open-options") {
    try {
      if (chrome.runtime.openOptionsPage) {
        await chrome.runtime.openOptionsPage();
      } else {
        chrome.tabs.create({ url: chrome.runtime.getURL("options/options.html") });
      }
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: { code: "OPTIONS", message: "Could not open the RoYT settings page: " + error.message },
      };
    }
  }

  if (message.type === "royt:diag") {
    return { ok: true, entries: diagnostics.slice().reverse() };
  }

  if (message.type === "royt:clear-cache") {
    const all = await storageGet(null);
    const keys = Object.keys(all).filter((name) => name.startsWith(CACHE_PREFIX));
    keys.forEach((name) => chrome.storage.local.remove(name));
    return { ok: true, cleared: keys.length };
  }

  return { ok: false, error: { code: "BAD_MESSAGE", message: "Unknown RoYT message." } };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string" || !message.type.startsWith("royt:")) {
    return undefined;
  }
  requestCounter += 1;
  const id = requestCounter;
  const started = now();
  handleMessage(message).then(
    (result) => {
      record({
        id: id,
        kind: message.type,
        ms: now() - started,
        ok: !!result.ok,
        status: result.status || (result.error && result.error.status) || 0,
      });
      sendResponse(result);
    },
    (error) => {
      console.error("[RoYT] background handler crashed:", error);
      sendResponse({
        ok: false,
        error: { code: "WORKER", message: String((error && error.message) || error) },
      });
    }
  );
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  console.info("[RoYT] installed; background worker ready.");
});
