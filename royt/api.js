/*
 * RoYT data layer.
 *
 * Responsibilities:
 *   - find Reddit threads for a YouTube video
 *   - download a thread (post + comment tree) from the best available source
 *   - normalise every source into the same shape
 *   - fall over between sources when one is blocked, rate limited or down
 *   - perform authenticated write operations (vote/save/comment/report)
 *
 * Sources, in priority order:
 *   1. Reddit itself (requires the user to be signed in; Reddit blocks
 *      anonymous JSON listing requests with an HTML 403 page)
 *   2. Arctic Shift (public Reddit archive, JSON, no login required)
 *   3. PullPush (public Reddit archive, JSON, no login required)
 *   4. ueddit.com (human-facing Redlib redirect; used as an "open in browser"
 *      fallback because Redlib instances sit behind anti-bot walls)
 */
(function (root) {
  "use strict";

  const RoYT = root.RoYT || (root.RoYT = {});
  const util = RoYT.util;
  const RoYTError = util.RoYTError;

  const DEFAULTS = {
    reddit: "https://www.reddit.com",
    oldReddit: "https://old.reddit.com",
    arctic: "https://arctic-shift.photon-reddit.com",
    pullpush: "https://api.pullpush.io",
    ueddit: "https://www.ueddit.com",
  };

  const CACHE_TTL = {
    search: 10 * 60 * 1000,
    thread: 3 * 60 * 1000,
    post: 30 * 60 * 1000,
  };

  let endpointsCache = null;
  let identityCache = null;
  let identityFetchedAt = 0;

  function storageGet(keys) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(keys, (value) => {
          if (chrome.runtime.lastError) {
            resolve({});
          } else {
            resolve(value || {});
          }
        });
      } catch (error) {
        resolve({});
      }
    });
  }

  async function endpoints() {
    if (endpointsCache) return endpointsCache;
    const stored = await storageGet("royt:endpoints");
    const merged = Object.assign({}, DEFAULTS);
    const custom = stored && stored["royt:endpoints"];
    if (custom && typeof custom === "object") {
      for (const key of Object.keys(DEFAULTS)) {
        if (typeof custom[key] === "string" && custom[key]) {
          merged[key] = custom[key].replace(/\/+$/, "");
        }
      }
    }
    endpointsCache = merged;
    return merged;
  }

  function sendMessage(message, timeoutMs) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new RoYTError("TIMEOUT", "The RoYT background worker did not answer in time."));
      }, timeoutMs || 60000);

      const finish = (callback) => {
        return (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          callback(value);
        };
      };

      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            finish(reject)(
              new RoYTError(
                "WORKER_DOWN",
                "The RoYT background worker is unavailable: " + chrome.runtime.lastError.message
              )
            );
            return;
          }
          finish(resolve)(response);
        });
      } catch (error) {
        finish(reject)(
          new RoYTError("WORKER_DOWN", "Could not contact the RoYT background worker: " + error.message)
        );
      }
    });
  }

  /**
   * Perform one HTTP request through the background worker.
   * Throws RoYTError with a machine-readable code on failure.
   */
  async function request(spec) {
    const response = await sendMessage({ type: "royt:http", spec: spec });
    if (!response) {
      throw new RoYTError("WORKER_DOWN", "The RoYT background worker returned no response.");
    }
    if (!response.ok) {
      const error = response.error || {};
      let message = error.message || "The request failed.";
      if (error.bodySnippet) {
        const body = util.safeJsonParse(error.bodySnippet);
        if (body.ok && body.value && typeof body.value.message === "string" && body.value.message) {
          message = body.value.message;
        }
      }
      if (!message) message = "The request failed.";
      throw new RoYTError(error.code || "HTTP", message, {
        status: error.status,
        retryAfterMs: error.retryAfterMs,
        attempts: error.attempts,
        url: error.url,
        bodySnippet: error.bodySnippet,
      });
    }
    return response;
  }

  function attemptEntry(source, ok, detail) {
    return Object.assign({ source: source, ok: ok, at: Date.now() }, detail || {});
  }

  async function getIdentity(force) {
    const now = Date.now();
    if (!force && identityCache && now - identityFetchedAt < 5 * 60 * 1000) {
      return identityCache;
    }
    try {
      const response = await sendMessage({ type: "royt:identity" }, 20000);
      if (response && response.ok && response.user && response.user.name) {
        identityCache = response.user;
        identityFetchedAt = now;
        return identityCache;
      }
      identityCache = null;
      identityFetchedAt = now;
      return null;
    } catch (error) {
      identityCache = null;
      identityFetchedAt = now;
      return null;
    }
  }

  function isSignedIn(identity) {
    return Boolean(identity && identity.name);
  }

  /**
   * Search old Reddit's server-rendered search page.  This only works for a
   * signed-in session; Reddit redirects anonymous visitors to the login page.
   */
  async function searchRedditHTML(videoId) {
    /* Reddit serves server-rendered, old-style search results on
       www.reddit.com/search/ for accounts with the legacy preference and for
       most signed-in sessions.  old.reddit.com is blocked for extension
       requests on some networks (HTTP 403), so www is the primary host. */
    const base = (await endpoints()).reddit;
    const url =
      base +
      "/search/?q=" +
      encodeURIComponent('url:"' + videoId + '"') +
      "&sort=relevance&t=all&limit=100";
    const response = await request({
      url: url,
      credentials: "include",
      accept: "text/html",
      timeoutMs: 15000,
      attempts: 2,
      cacheTtlMs: CACHE_TTL.search,
    });
    const parsed = util.parseRedditSearchHTML(response.body, videoId);
    if (parsed.results.length === 0 && parsed.authRequired) {
      throw new RoYTError("AUTH", "Reddit search requires a signed-in session.");
    }
    if (parsed.results.length === 0 && parsed.skipped > 0) {
      throw new RoYTError(
        "PARSE",
        "Reddit search returned " + parsed.skipped + " results, but none pointed at this video."
      );
    }
    return parsed.results;
  }

  async function searchArctic(videoId, alternate) {
    const base = (await endpoints()).arctic;
    const target = alternate ? util.shortVideoUrl(videoId) : util.videoUrl(videoId);
    const url =
      base +
      "/api/posts/search?url=" +
      encodeURIComponent(target) +
      "&limit=100&sort=desc&fields=" +
      encodeURIComponent(
        "id,subreddit,title,author,score,num_comments,created_utc,url,over_18,spoiler,link_flair_text,selftext"
      );
    const response = await request({
      url: url,
      credentials: "omit",
      accept: "application/json",
      timeoutMs: 20000,
      attempts: 2,
      cacheTtlMs: CACHE_TTL.search,
    });
    const parsed = util.safeJsonParse(response.body);
    if (!parsed.ok) {
      throw new RoYTError("PARSE", "Arctic Shift returned invalid JSON.");
    }
    if (parsed.value && parsed.value.error) {
      throw new RoYTError("MIRROR", "Arctic Shift: " + parsed.value.error);
    }
    const data = parsed.value && Array.isArray(parsed.value.data) ? parsed.value.data : [];
    const results = [];
    const seen = new Set();
    for (const raw of data) {
      try {
        if (!util.urlMatchesVideo(raw.url, videoId)) continue;
        if (raw.removed_by_category && !raw.num_comments) continue;
        const post = util.normalisePost(raw, "arctic");
        if (seen.has(post.id)) continue;
        seen.add(post.id);
        results.push(post);
      } catch (error) {
        /* Malformed rows are skipped; a single bad row must not empty the UI. */
      }
    }
    return results;
  }

  /**
   * Find every Reddit thread whose link points at this video.
   * @returns {Promise<{threads: Array, attempts: Array, source: string}>}
   */
  async function searchThreads(videoId, options) {
    const config = options || {};
    const attempts = [];
    const identity = config.identity === undefined ? await getIdentity() : config.identity;
    const signedIn = isSignedIn(identity);
    const preferMirror = config.preferMirror === true;
    const order = preferMirror ? ["arctic", "reddit-search"] : ["reddit-search", "arctic"];
    let threads = [];
    let source = null;
    let hadSuccessfulResponse = false;

    for (const candidate of order) {
      if (candidate === "reddit-search") {
        if (!signedIn) {
          attempts.push(
            attemptEntry("reddit-search", false, {
              code: "AUTH",
              message: "Skipped: not signed in to Reddit.",
            })
          );
          continue;
        }
        try {
          threads = await searchRedditHTML(videoId);
          hadSuccessfulResponse = true;
          attempts.push(attemptEntry("reddit-search", true, { count: threads.length }));
          if (threads.length > 0) {
            return { threads: threads, attempts: attempts, source: "reddit-search" };
          }
          /* Zero results is a valid answer, but mirrors occasionally have
             older data Reddit's relevance search missed.  The next source
             gets a chance unless this is already the fallback. */
        } catch (error) {
          attempts.push(
            attemptEntry("reddit-search", false, {
              code: error.code || "ERROR",
              message: error.message,
              status: error.details && error.details.status,
            })
          );
        }
        continue;
      }

      try {
        threads = await searchArctic(videoId, false);
        source = "arctic";
        hadSuccessfulResponse = true;
        attempts.push(attemptEntry("arctic-shift", true, { count: threads.length }));
        if (threads.length === 0) {
          try {
            const shortResults = await searchArctic(videoId, true);
            if (shortResults.length > 0) {
              threads = shortResults;
              attempts.push(attemptEntry("arctic-shift (youtu.be)", true, { count: threads.length }));
            }
          } catch (error) {
            attempts.push(
              attemptEntry("arctic-shift (youtu.be)", false, {
                code: error.code || "ERROR",
                message: error.message,
                status: error.details && error.details.status,
              })
            );
          }
        }
      } catch (error) {
        attempts.push(
          attemptEntry("arctic-shift", false, {
            code: error.code || "ERROR",
            message: error.message,
            status: error.details && error.details.status,
          })
        );
        try {
          threads = await searchArctic(videoId, true);
          source = "arctic";
          attempts.push(attemptEntry("arctic-shift (youtu.be)", true, { count: threads.length }));
        } catch (secondError) {
          attempts.push(
            attemptEntry("arctic-shift (youtu.be)", false, {
              code: secondError.code || "ERROR",
              message: secondError.message,
              status: secondError.details && secondError.details.status,
            })
          );
        }
      }

      /* A successful mirror answer (even zero results) is authoritative when
         the user is signed out or when Reddit was already tried.  In
         mirror-first mode with a signed-in session, zero Arctic results still
         fall through to Reddit so a brand-new thread is not missed. */
      if (source === "arctic") {
        if (threads.length > 0 || !signedIn || !preferMirror) {
          return { threads: threads || [], attempts: attempts, source: source };
        }
        source = null;
      }
    }

    if (!hadSuccessfulResponse) {
      throw new RoYTError(
        "UNAVAILABLE",
        "Every source RoYT tried failed to search Reddit. Reddit may be blocking this network and the public mirrors may be rate limited.",
        { attempts: attempts }
      );
    }
    return { threads: threads || [], attempts: attempts, source: source };
  }

  function parseRedditThreadJSON(json, postHint) {
    if (!Array.isArray(json) || json.length < 2 || !util.isListing(json[0]) || !util.isListing(json[1])) {
      throw new RoYTError("PARSE", "Reddit returned an unexpected comment thread shape.");
    }
    const postData = json[0].data.children[0] && json[0].data.children[0].data;
    if (!postData) {
      throw new RoYTError("NOT_FOUND", "The Reddit post could not be found.");
    }
    const post = util.normalisePost(Object.assign({}, postHint || {}, postData), "reddit");
    const normalised = util.normaliseComments(json[1].data.children, { postPermalink: post.permalink });
    return {
      post: post,
      comments: normalised.comments,
      totalComments: normalised.total,
      truncated: normalised.truncated,
      invalidComments: normalised.invalid,
      omitted: normalised.omitted,
      modhash: String(json[0].data.modhash || ""),
      source: "reddit",
    };
  }

  async function fetchRedditThread(post, sort, options) {
    const base = (await endpoints()).reddit;
    const url =
      base +
      "/r/" +
      encodeURIComponent(post.subreddit) +
      "/comments/" +
      encodeURIComponent(post.id) +
      ".json?sort=" +
      encodeURIComponent(sort) +
      "&limit=500&raw_json=1&sr_detail=true&include_over_18=on";
    const response = await request({
      url: url,
      credentials: "include",
      accept: "application/json",
      timeoutMs: 20000,
      attempts: 2,
      cacheTtlMs: CACHE_TTL.thread,
      noCache: options && options.bust === true,
    });
    const parsed = util.safeJsonParse(response.body);
    if (!parsed.ok) {
      throw new RoYTError("PARSE", "Reddit returned an unreadable JSON response.");
    }
    return parseRedditThreadJSON(parsed.value, post);
  }

  async function fetchArcticThread(post, sort) {
    const base = (await endpoints()).arctic;
    let rawPost = null;
    try {
      const details = await request({
        url:
          base +
          "/api/posts/ids?ids=" +
          encodeURIComponent(post.id) +
          "&fields=" +
          encodeURIComponent("id,subreddit,title,author,score,num_comments,created_utc,url,over_18,spoiler,link_flair_text,selftext"),
        credentials: "omit",
        accept: "application/json",
        timeoutMs: 20000,
        attempts: 2,
        cacheTtlMs: CACHE_TTL.post,
      });
      const detailsJson = util.safeJsonParse(details.body);
      if (detailsJson.ok && detailsJson.value && Array.isArray(detailsJson.value.data)) {
        rawPost = detailsJson.value.data[0] || null;
      }
    } catch (error) {
      /* Post metadata is optional; the search result already has enough. */
    }
    const tree = await request({
      url:
        base +
        "/api/comments/tree?link_id=" +
        encodeURIComponent("t3_" + post.id) +
        "&limit=500&start_breadth=50&start_depth=20",
      credentials: "omit",
      accept: "application/json",
      timeoutMs: 25000,
      attempts: 2,
      cacheTtlMs: CACHE_TTL.thread,
    });

    const treeJson = util.safeJsonParse(tree.body);
    if (!treeJson.ok) {
      throw new RoYTError("PARSE", "Arctic Shift returned unreadable JSON.");
    }
    const mergedPost = util.normalisePost(Object.assign({}, post, rawPost || {}), "arctic");
    const children = treeJson.value && Array.isArray(treeJson.value.data) ? treeJson.value.data : [];
    const normalised = util.normaliseComments(children, { postPermalink: mergedPost.permalink });
    return {
      post: mergedPost,
      comments: util.sortComments(normalised.comments, sort),
      totalComments: normalised.total,
      truncated: normalised.truncated,
      invalidComments: normalised.invalid,
      omitted: normalised.omitted,
      modhash: "",
      source: "arctic",
    };
  }

  async function fetchPullPushThread(post, sort) {
    const base = (await endpoints()).pullpush;
    const response = await request({
      url: base + "/reddit/search/comment/?link_id=" + encodeURIComponent(post.id) + "&size=100&sort=desc",
      credentials: "omit",
      accept: "application/json",
      timeoutMs: 20000,
      attempts: 2,
      cacheTtlMs: CACHE_TTL.thread,
    });
    const parsed = util.safeJsonParse(response.body);
    if (!parsed.ok) throw new RoYTError("PARSE", "PullPush returned unreadable JSON.");
    const data = parsed.value && Array.isArray(parsed.value.data) ? parsed.value.data : [];
    if (data.length === 0) {
      throw new RoYTError("EMPTY", "PullPush has no comments archived for this thread.");
    }
    const flat = [];
    let invalid = 0;
    for (const raw of data) {
      try {
        const wrapped = { kind: "t1", data: raw };
        const normalised = util.normaliseComments([wrapped], { postPermalink: post.permalink });
        if (normalised.comments.length > 0) {
          flat.push(normalised.comments[0]);
        } else {
          invalid += 1;
        }
      } catch (error) {
        invalid += 1;
      }
    }
    const roots = util.buildCommentTree(flat, post.name);
    return {
      post: post,
      comments: util.sortComments(roots, sort),
      totalComments: flat.length,
      truncated: false,
      omitted: 0,
      invalidComments: invalid,
      modhash: "",
      source: "pullpush",
    };
  }

  /**
   * Download a thread, trying Reddit first when signed in and the public
   * archives afterwards.  The returned object always includes `attempts` so
   * the error panel can explain what happened.
   */
  async function getThread(post, sort, options) {
    const config = options || {};
    const identity = config.identity === undefined ? await getIdentity() : config.identity;
    const attempts = [];
    const order = config.preferMirror
      ? ["arctic", "pullpush", "reddit"]
      : isSignedIn(identity)
        ? ["reddit", "arctic", "pullpush"]
        : ["arctic", "reddit", "pullpush"];
    let lastError = null;

    for (const source of order) {
      try {
        let result;
        if (source === "reddit") result = await fetchRedditThread(post, sort, { bust: config.bust });
        else if (source === "arctic") result = await fetchArcticThread(post, sort);
        else result = await fetchPullPushThread(post, sort);
        attempts.push(attemptEntry(source, true, { count: result.totalComments }));
        return Object.assign(result, { attempts: attempts, signedIn: isSignedIn(identity) });
      } catch (error) {
        lastError = error;
        attempts.push(
          attemptEntry(source, false, {
            code: error.code || "ERROR",
            message: error.message,
            status: error.details && error.details.status,
          })
        );
      }
    }

    throw new RoYTError(
      lastError ? lastError.code : "UNAVAILABLE",
      "No source could load this thread. " + (lastError ? lastError.message : ""),
      { attempts: attempts, post: post }
    );
  }

  /**
   * Expand a "load more comments" placeholder.
   *
   * Reddit has two response shapes here depending on the account's UI
   * preference: normal JSON t1 objects, or (for legacy/old Reddit sessions)
   * rendered HTML inside a `content` field.  Items without a body are resolved
   * one by one through the /z/<id>.json endpoint, which always returns proper
   * JSON.
   */
  async function loadMoreComments(thread, more, sort) {
    const base = (await endpoints()).reddit;
    const children = (more.children || []).slice(0, 100);
    if (children.length === 0) {
      throw new RoYTError("EMPTY", "There are no comment ids to load.");
    }
    const identity = await getIdentity();
    const params = new URLSearchParams({
      api_type: "json",
      link_id: thread.post.name,
      children: children.join(","),
      sort: sort || "confidence",
    });
    if (identity && identity.modhash) params.set("uh", identity.modhash);

    let things = [];
    try {
      const response = await request({
        url: base + "/api/morechildren",
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
        accept: "application/json",
        timeoutMs: 20000,
        attempts: 1,
        noCache: true,
      });
      const parsed = util.safeJsonParse(response.body);
      if (parsed.ok && parsed.value) {
        things =
          (parsed.value.json && parsed.value.json.data && parsed.value.json.data.things) ||
          parsed.value.things ||
          [];
      }
    } catch (error) {
      /* Fall through to the per-child endpoint.  Reddit blocks some
         extension-origin API requests, but the /z/ path is part of the
         comment tree and uses the same route as the thread JSON. */
    }

    const normalised = [];
    const pendingChildIds = [];
    if (Array.isArray(things)) {
      for (const thing of things) {
        if (!thing || !thing.data) continue;
        if (thing.kind === "more") {
          const moreNodes = util.normaliseComments([thing], {
            postPermalink: thread.post.permalink,
            maxComments: 100,
          });
          normalised.push(...moreNodes.comments);
          continue;
        }
        if (typeof thing.data.body === "string" && thing.data.author) {
          const result = util.normaliseComments([thing], {
            postPermalink: thread.post.permalink,
            maxComments: 100,
          });
          normalised.push(...result.comments);
        } else {
          const id = String(thing.data.id || thing.data.name || "").replace(/^t1_/, "");
          if (id) pendingChildIds.push(id);
        }
      }
    }

    if (normalised.length === 0 && pendingChildIds.length === 0) {
      pendingChildIds.push(...children);
    }

    for (const childId of pendingChildIds.slice(0, 50)) {
      try {
        const comment = await fetchChildComment(thread.post, childId, sort);
        if (comment) normalised.push(comment);
      } catch (error) {
        /* A single missing child must not fail the whole expansion. */
      }
    }

    if (normalised.length === 0) {
      throw new RoYTError(
        "EMPTY",
        "Reddit did not return any additional comments. This can happen when the thread is archived or the comments were removed."
      );
    }
    return normalised.filter((comment) => comment.kind === "t1");
  }

  async function fetchChildComment(post, childId, sort) {
    const base = (await endpoints()).reddit;
    const url =
      base +
      "/r/" +
      encodeURIComponent(post.subreddit) +
      "/comments/" +
      encodeURIComponent(post.id) +
      "/z/" +
      encodeURIComponent(childId) +
      ".json?raw_json=1&sort=" +
      encodeURIComponent(sort || "confidence");
    const response = await request({
      url: url,
      credentials: "include",
      accept: "application/json",
      timeoutMs: 20000,
      attempts: 1,
      cacheTtlMs: CACHE_TTL.thread,
    });
    const parsed = util.safeJsonParse(response.body);
    if (!parsed.ok || !Array.isArray(parsed.value) || parsed.value.length < 2) return null;
    if (!util.isListing(parsed.value[1])) return null;
    const result = util.normaliseComments(parsed.value[1].data.children, {
      postPermalink: post.permalink,
      maxComments: 100,
    });
    return result.comments.find((comment) => comment.kind === "t1") || null;
  }

  async function apiPost(path, params) {
    const base = (await endpoints()).reddit;
    const response = await request({
      url: base + path,
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      accept: "application/json",
      timeoutMs: 20000,
      attempts: 1,
      noCache: true,
    });
    const parsed = util.safeJsonParse(response.body);
    if (parsed.ok && parsed.value && parsed.value.json && Array.isArray(parsed.value.json.errors)) {
      if (parsed.value.json.errors.length > 0) {
        const errors = parsed.value.json.errors
          .map((entry) => (Array.isArray(entry) ? entry[1] : String(entry)))
          .join("; ");
        throw new RoYTError("REDDIT", errors || "Reddit rejected the request.");
      }
    }
    return parsed.ok ? parsed.value : null;
  }

  async function requireModhash() {
    const identity = await getIdentity(true);
    if (!identity) {
      throw new RoYTError("AUTH", "You need to be signed in to Reddit to do that.");
    }
    if (!identity.modhash) {
      throw new RoYTError("AUTH", "Reddit did not provide a session token. Reload the page and try again.");
    }
    return identity;
  }

  async function vote(thingName, direction) {
    const identity = await requireModhash();
    await apiPost("/api/vote", new URLSearchParams({ uh: identity.modhash, id: thingName, dir: String(direction) }));
  }

  async function save(thingName, shouldSave) {
    const identity = await requireModhash();
    const path = shouldSave ? "/api/save" : "/api/unsave";
    await apiPost(path, new URLSearchParams({ uh: identity.modhash, id: thingName }));
  }

  async function submitComment(thingName, text, post) {
    const identity = await requireModhash();
    const response = await apiPost(
      "/api/comment",
      new URLSearchParams({
        uh: identity.modhash,
        thing_id: thingName,
        text: text,
        api_type: "json",
        raw_json: "1",
      })
    );
    const thing =
      response && response.json && response.json.data && response.json.data.things
        ? response.json.data.things[0]
        : null;
    if (!thing || !thing.data) {
      throw new RoYTError("REDDIT", "Reddit accepted the request but returned no comment.");
    }

    /* New-style accounts return a normal t1 object.  Accounts using old
       Reddit receive a rendered-HTML "content" payload with only id, parent
       and contentText.  Resolve that through /z/<id>.json when possible so
       the new comment has markdown, score and timestamps. */
    if (typeof thing.data.body === "string" && thing.data.author) {
      const normalised = util.normaliseComments([thing], { postPermalink: post ? post.permalink : "" });
      if (!normalised.comments.length) {
        throw new RoYTError("REDDIT", "Reddit returned an unreadable comment.");
      }
      return normalised.comments[0];
    }

    const rawId = String(thing.data.id || thing.data.name || "");
    const childId = rawId.replace(/^t1_/, "");
    if (!childId) {
      throw new RoYTError("REDDIT", "Reddit returned a comment without an id.");
    }
    if (post) {
      try {
        const fetched = await fetchChildComment(post, childId, "confidence");
        if (fetched) return fetched;
      } catch (error) {
        /* Fall back to the legacy payload below. */
      }
    }
    return {
      kind: "t1",
      id: childId,
      name: "t1_" + childId,
      parent_id: String(thing.data.parent || thingName || ""),
      author: identity.name,
      body: thing.data.contentText || text,
      score: 1,
      likes: true,
      saved: false,
      created_utc: Math.floor(Date.now() / 1000),
      edited: null,
      distinguished: null,
      author_flair_text: "",
      gilded: 0,
      archived: false,
      locked: false,
      stickied: false,
      permalink: (post && post.permalink ? post.permalink : "") + childId + "/",
      depth: 0,
      replies: [],
    };
  }

  async function editComment(thingName, text) {
    const identity = await requireModhash();
    await apiPost(
      "/api/editusertext",
      new URLSearchParams({ uh: identity.modhash, thing_id: thingName, text: text, api_type: "json", raw_json: "1" })
    );
  }

  async function deleteThing(thingName) {
    const identity = await requireModhash();
    await apiPost("/api/del", new URLSearchParams({ uh: identity.modhash, id: thingName }));
  }

  async function reportThing(thingName, reason, otherReason) {
    const identity = await requireModhash();
    await apiPost(
      "/api/report",
      new URLSearchParams({
        api_type: "json",
        thing_id: thingName,
        reason: reason || "",
        other_reason: otherReason || "",
        uh: identity.modhash,
      })
    );
  }

  async function openOptions() {
    const response = await sendMessage({ type: "royt:open-options" }, 10000);
    if (!response || !response.ok) {
      throw new RoYTError(
        (response && response.error && response.error.code) || "OPTIONS",
        (response && response.error && response.error.message) || "Could not open the RoYT settings page."
      );
    }
    return true;
  }

  async function diagnostics() {
    try {
      return await sendMessage({ type: "royt:diag" }, 10000);
    } catch (error) {
      return { ok: false, entries: [] };
    }
  }

  RoYT.api = {
    DEFAULTS,
    endpoints,
    request,
    getIdentity,
    isSignedIn,
    searchThreads,
    getThread,
    loadMoreComments,
    vote,
    save,
    submitComment,
    editComment,
    deleteThing,
    reportThing,
    diagnostics,
    openOptions,
    searchRedditHTML,
    searchArctic,
    fetchRedditThread,
    fetchArcticThread,
    fetchPullPushThread,
    parseRedditThreadJSON,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
