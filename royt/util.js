/*
 * RoYT shared utilities.
 *
 * This file is deliberately free of network and DOM-construction code so it
 * can be unit tested in Node (with jsdom providing DOMParser).
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.RoYT = root.RoYT || {};
    root.RoYT.util = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

  /**
   * A structured error used for every failure the UI might display.
   */
  class RoYTError extends Error {
    constructor(code, message, details) {
      super(message);
      this.name = "RoYTError";
      this.code = code || "ERROR";
      this.details = details || {};
    }
  }

  function getLocationHref() {
    try {
      return (root.location && root.location.href) || "https://www.youtube.com/";
    } catch (error) {
      return "https://www.youtube.com/";
    }
  }

  /**
   * Extract a YouTube video id from any common YouTube URL form.
   * Returns null when the URL is not a video page.
   */
  function getVideoId(href) {
    if (!href || typeof href !== "string") return null;
    let url;
    try {
      url = new URL(href, getLocationHref());
    } catch (error) {
      return null;
    }
    const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
    const isYouTubeHost =
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtu.be" ||
      host.endsWith(".youtu.be") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com");
    if (!isYouTubeHost) return null;
    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0];
      return VIDEO_ID_PATTERN.test(id || "") ? id : null;
    }
    const queryId = url.searchParams.get("v");
    if (queryId && VIDEO_ID_PATTERN.test(queryId)) return queryId;
    const match = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
    return match && VIDEO_ID_PATTERN.test(match[1]) ? match[1] : null;
  }

  function videoUrl(videoId) {
    return "https://www.youtube.com/watch?v=" + encodeURIComponent(videoId);
  }

  function shortVideoUrl(videoId) {
    return "https://youtu.be/" + encodeURIComponent(videoId);
  }

  /**
   * Does a Reddit "url" field point at this YouTube video?
   * Handles youtube.com/watch, youtu.be, shorts, embed and extra parameters.
   */
  function urlMatchesVideo(rawUrl, videoId) {
    if (!rawUrl || !videoId) return false;
    const matched = getVideoId(rawUrl);
    return matched === videoId;
  }

  function safeUrl(rawUrl, base) {
    if (!rawUrl) return null;
    try {
      const url = new URL(rawUrl, base || getLocationHref());
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      return url;
    } catch (error) {
      return null;
    }
  }

  function redditUrl(pathOrUrl) {
    if (!pathOrUrl) return "https://www.reddit.com/";
    try {
      const url = new URL(pathOrUrl, "https://www.reddit.com");
      if (url.protocol !== "https:" && url.protocol !== "http:") return "https://www.reddit.com/";
      if (url.hostname !== "reddit.com" && !url.hostname.endsWith(".reddit.com")) {
        return "https://www.reddit.com/";
      }
      return url.toString();
    } catch (error) {
      return "https://www.reddit.com/";
    }
  }

  function uedditUrl(post) {
    if (!post) return "https://www.ueddit.com/";
    if (post.permalink) {
      const clean = String(post.permalink).replace(/^https?:\/\/(?:www\.|old\.)?reddit\.com/i, "");
      return "https://www.ueddit.com" + (clean.startsWith("/") ? clean : "/" + clean);
    }
    if (post.subreddit && post.id) {
      return "https://www.ueddit.com/r/" + encodeURIComponent(post.subreddit) + "/comments/" + encodeURIComponent(post.id);
    }
    return "https://www.ueddit.com/";
  }


  const ALLOWED_TAGS = new Set([
    "a", "p", "br", "hr", "strong", "b", "em", "i", "u", "del", "s", "strike",
    "code", "pre", "blockquote", "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6",
    "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption",
    "sup", "sub", "span", "div", "img", "small",
  ]);
  const DROP_TAGS = new Set([
    "script", "style", "iframe", "object", "embed", "template", "svg", "math",
    "form", "input", "button", "textarea", "select", "option", "link", "meta",
    "base", "video", "audio", "source", "track", "canvas", "map", "area",
  ]);

  /**
   * Sanitise Reddit-generated HTML before it is inserted into YouTube.
   *
   * Uses an inert <template>, an element allow-list, an attribute allow-list
   * and URL scheme checks.  This replaces the 2.x `parseHTML` helper whose
   * loops mixed array lengths (bodies.length was used for styles/scripts) and
   * which therefore threw or left tags behind depending on the input.
   */
  function sanitizeHTML(html, doc) {
    const documentRef = doc || root.document;
    if (!documentRef) {
      throw new RoYTError("DOM", "sanitizeHTML requires a document.");
    }
    if (typeof root.DOMParser !== "function") {
      throw new RoYTError("DOM", "sanitizeHTML requires DOMParser.");
    }

    /* Parse into an inert document.  DOMParser never executes scripts and the
       content is never attached to the page until it has been cleaned. */
    const parsed = new root.DOMParser().parseFromString(
      '<div id="royt-sanitize-root">' + String(html == null ? "" : html) + "</div>",
      "text/html"
    );
    const container = parsed.getElementById("royt-sanitize-root");
    if (!container) return documentRef.createDocumentFragment();

    function cleanAttributes(element) {
      const tag = element.tagName.toLowerCase();
      for (const attribute of Array.from(element.attributes)) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith("on")) {
          element.removeAttribute(attribute.name);
          continue;
        }
        if (
          name === "style" ||
          name === "class" ||
          name === "id" ||
          name === "srcset" ||
          name === "action" ||
          name === "formaction"
        ) {
          element.removeAttribute(attribute.name);
          continue;
        }
        if (tag === "a") {
          if (name !== "href" && name !== "title") element.removeAttribute(attribute.name);
          continue;
        }
        if (tag === "img") {
          if (!["src", "alt", "title", "width", "height"].includes(name)) {
            element.removeAttribute(attribute.name);
          }
          continue;
        }
        if (tag === "td" || tag === "th") {
          if (!["colspan", "rowspan"].includes(name)) element.removeAttribute(attribute.name);
          continue;
        }
        if (tag === "ol") {
          if (name !== "start") element.removeAttribute(attribute.name);
          continue;
        }
        element.removeAttribute(attribute.name);
      }

      if (tag === "a") {
        const href = element.getAttribute("href");
        if (!href) return;
        if (href.startsWith("/")) {
          element.setAttribute("href", "https://www.reddit.com" + href);
        } else if (href.startsWith("#")) {
          /* In-page anchor: leave it alone. */
        } else {
          const url = safeUrl(href);
          if (!url) {
            element.removeAttribute("href");
            return;
          }
          element.setAttribute("href", url.toString());
        }
        element.setAttribute("target", "_blank");
        element.setAttribute("rel", "noopener noreferrer nofollow");
      }

      if (tag === "img") {
        const src = element.getAttribute("src");
        const url = safeUrl(src);
        if (!url) {
          element.remove();
          return;
        }
        element.setAttribute("src", url.toString());
        element.setAttribute("loading", "lazy");
        element.setAttribute("referrerpolicy", "no-referrer");
        element.setAttribute("alt", element.getAttribute("alt") || "");
      }
    }

    function clean(parent) {
      for (const child of Array.from(parent.childNodes)) {
        if (child.nodeType === 3) continue;
        if (child.nodeType !== 1) {
          child.remove();
          continue;
        }
        const tag = child.tagName.toLowerCase();
        if (DROP_TAGS.has(tag)) {
          child.remove();
          continue;
        }
        clean(child);
        if (!ALLOWED_TAGS.has(tag)) {
          /* Unwrap unknown-but-harmless elements (e.g. <font>) so their text
             survives while the tag itself disappears. */
          const fragment = child.ownerDocument.createDocumentFragment();
          while (child.firstChild) fragment.appendChild(child.firstChild);
          child.replaceWith(fragment);
          continue;
        }
        cleanAttributes(child);
      }
    }

    clean(container);
    const fragment = documentRef.createDocumentFragment();
    while (container.firstChild) {
      fragment.appendChild(documentRef.adoptNode(container.firstChild));
    }
    return fragment;
  }


  function unescapeHTML(value) {
    const text = String(value == null ? "" : value);
    if (text.indexOf("&") === -1) return text;
    if (typeof root.DOMParser === "function") {
      try {
        return new root.DOMParser().parseFromString(text, "text/html").documentElement.textContent || text;
      } catch (error) {
        /* fall through to the regex replacement */
      }
    }
    return text
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, " ");
  }

  function escapeHTML(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function parseNumber(value, fallback) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value !== "string") return fallback;
    const cleaned = value.replace(/[^0-9.\-]/g, "");
    if (!cleaned) return fallback;
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function toEpochSeconds(value) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return value > 100000000000 ? Math.floor(value / 1000) : value;
    }
    if (typeof value === "string" && value.trim()) {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
    }
    return null;
  }

  function formatRelativeTime(epochSeconds, nowMs) {
    const epoch = toEpochSeconds(epochSeconds);
    if (!epoch) return "";
    const now = (nowMs || Date.now()) / 1000;
    const delta = Math.round(epoch - now);
    const abs = Math.abs(delta);
    const units = [
      ["year", 31536000],
      ["month", 2592000],
      ["day", 86400],
      ["hour", 3600],
      ["minute", 60],
      ["second", 1],
    ];
    let value = delta;
    let unit = "second";
    for (const [name, seconds] of units) {
      if (abs >= seconds || name === "second") {
        value = Math.round(delta / seconds);
        unit = name;
        break;
      }
    }
    try {
      const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
      return formatter.format(value, unit);
    } catch (error) {
      const suffix = Math.abs(value) === 1 ? unit : unit + "s";
      return value < 0 ? Math.abs(value) + " " + suffix + " ago" : "in " + value + " " + suffix;
    }
  }

  function formatNumber(value, options) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "0";
    try {
      return new Intl.NumberFormat(undefined, options).format(number);
    } catch (error) {
      return String(number);
    }
  }

  function compactNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "0";
    try {
      return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(number);
    } catch (error) {
      return String(number);
    }
  }

  function truncate(value, maxLength) {
    const text = String(value == null ? "" : value);
    if (text.length <= maxLength) return text;
    return text.slice(0, Math.max(0, maxLength - 1)).trimEnd() + "\u2026";
  }

  function t(key, fallback, substitutions) {
    try {
      const i18n = (root.browser && root.browser.i18n) || (root.chrome && root.chrome.i18n);
      if (i18n && typeof i18n.getMessage === "function") {
        const translated = substitutions ? i18n.getMessage(key, substitutions) : i18n.getMessage(key);
        if (translated) return translated;
      }
    } catch (error) {
      /* i18n is optional; fall through to the built-in English string. */
    }
    return fallback == null ? key : fallback;
  }

  function safeJsonParse(text) {
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch (error) {
      return { ok: false, error: error };
    }
  }

  function isListing(value) {
    return !!value && typeof value === "object" && value.kind === "Listing" && value.data && Array.isArray(value.data.children);
  }

  /**
   * Validate and normalise a post from any source (Reddit JSON, old Reddit
   * HTML, Arctic Shift, PullPush).
   */
  function normalisePost(data, source) {
    if (!data || typeof data !== "object") {
      throw new RoYTError("PARSE", "A Reddit post was missing its data object.");
    }
    const id = String(data.id || (data.name ? String(data.name).replace(/^t3_/, "") : "")).trim();
    if (!/^[a-z0-9]+$/i.test(id)) {
      throw new RoYTError("PARSE", "A Reddit post had an invalid id.");
    }
    const subreddit = String(data.subreddit || "").replace(/^r\//, "").trim();
    if (!/^[A-Za-z0-9_+]{2,24}$/.test(subreddit)) {
      throw new RoYTError("PARSE", "A Reddit post had an invalid subreddit.");
    }
    const permalink = data.permalink
      ? String(data.permalink).replace(/^https?:\/\/(?:www\.|old\.)?reddit\.com/i, "")
      : "/r/" + subreddit + "/comments/" + id + "/";
    return {
      id: id,
      name: data.name || "t3_" + id,
      subreddit: subreddit,
      title: truncate(String(data.title || "(untitled)"), 300),
      author: String(data.author || "[deleted]"),
      score: parseNumber(data.score, 0),
      num_comments: parseNumber(data.num_comments, 0),
      created_utc: toEpochSeconds(data.created_utc) || 0,
      permalink: permalink.startsWith("/") ? permalink : "/" + permalink,
      url: String(data.url || ""),
      domain: String(data.domain || "").replace(/^www\./, ""),
      over_18: Boolean(data.over_18),
      spoiler: Boolean(data.spoiler),
      link_flair_text: data.link_flair_text ? String(data.link_flair_text) : "",
      author_flair_text: data.author_flair_text ? String(data.author_flair_text) : "",
      selftext: String(data.selftext || ""),
      likes: data.likes === true ? true : data.likes === false ? false : null,
      saved: Boolean(data.saved),
      gilded: parseNumber(data.gilded, 0),
      distinguished: data.distinguished || null,
      archived: data.archived === true ? true : data.archived === false ? false : null,
      locked: Boolean(data.locked),
      source: source || "unknown",
    };
  }

  /**
   * Reddit preserves (archives) posts after roughly six months.  Archived
   * threads can still be read but no longer accept votes or replies.
   */
  function isPreserved(post, nowMs) {
    if (!post) return false;
    if (post.archived === true) return true;
    if (post.archived === false) return false;
    if (!post.created_utc) return false;
    const now = (nowMs || Date.now()) / 1000;
    return now - post.created_utc >= 15552000;
  }

  /**
   * Normalise a Reddit comment listing (including "more" markers) into plain
   * objects.  Caps prevent a pathological thread from freezing YouTube.
   */
  function normaliseComments(children, options) {
    const config = Object.assign(
      { maxComments: 700, maxDepth: 12, postPermalink: "" },
      options || {}
    );
    let total = 0;
    let truncated = false;
    let omitted = 0;
    let invalid = 0;

    function walk(nodes, depth) {
      const result = [];
      if (!Array.isArray(nodes)) return result;
      for (const node of nodes) {
        if (!node || typeof node !== "object") {
          invalid += 1;
          continue;
        }
        if (node.kind === "more") {
          const moreData = node.data || {};
          result.push({
            kind: "more",
            id: String(moreData.id || moreData.name || "more"),
            name: String(moreData.name || ""),
            count: parseNumber(moreData.count, 0),
            children: Array.isArray(moreData.children) ? moreData.children.slice(0, 100) : [],
            depth: depth,
          });
          continue;
        }
        if (node.kind !== "t1" || !node.data || typeof node.data !== "object") {
          invalid += 1;
          continue;
        }
        if (total >= config.maxComments || depth > config.maxDepth) {
          truncated = true;
          omitted += 1;
          continue;
        }
        const data = node.data;
        if (!data.id || typeof data.body !== "string") {
          invalid += 1;
          continue;
        }
        total += 1;
        const comment = {
          kind: "t1",
          id: String(data.id),
          name: String(data.name || "t1_" + data.id),
          parent_id: String(data.parent_id || ""),
          author: String(data.author || "[deleted]"),
          body: data.body,
          score: parseNumber(data.score, 0),
          likes: data.likes === true ? true : data.likes === false ? false : null,
          saved: Boolean(data.saved),
          created_utc: toEpochSeconds(data.created_utc) || 0,
          edited: data.edited ? toEpochSeconds(data.edited) : null,
          distinguished: data.distinguished || null,
          author_flair_text: data.author_flair_text ? String(data.author_flair_text) : "",
          gilded: parseNumber(data.gilded, 0),
          archived: Boolean(data.archived),
          locked: Boolean(data.locked),
          stickied: Boolean(data.stickied),
          permalink:
            (config.postPermalink || "") +
            String(data.id || "").replace(/^t1_/, "") +
            "/",
          depth: depth,
          replies: [],
        };
        checkCommentBody(comment);
        if (data.replies && typeof data.replies === "object" && data.replies.data) {
          comment.replies = walk(data.replies.data.children, depth + 1);
        }
        result.push(comment);
      }
      return result;
    }

    const comments = walk(children, 0);
    return { comments, total, truncated, omitted, invalid };
  }

  function checkCommentBody(comment) {
    if (!comment.body || comment.body === "[removed]") {
      comment.body = comment.body || "[removed]";
    }
    if (comment.body.length > 40000) {
      comment.body = comment.body.slice(0, 40000) + "\n\n*[comment truncated by RoYT]*";
    }
  }

  /**
   * Rebuild a comment tree from a flat list of comments (PullPush, or Reddit's
   * morechildren response).
   */
  function buildCommentTree(flatComments, postName) {
    const list = Array.isArray(flatComments) ? flatComments : [];
    const byName = new Map();
    const roots = [];
    for (const comment of list) {
      if (!comment || !comment.name) continue;
      comment.replies = [];
      byName.set(comment.name, comment);
    }
    for (const comment of byName.values()) {
      const parent = byName.get(comment.parent_id);
      if (parent && parent !== comment) {
        parent.replies.push(comment);
      } else if (comment.parent_id && comment.parent_id !== postName) {
        // Parent was not returned by the mirror.  Keep the comment visible at
        // the root instead of silently dropping it.
        roots.push(comment);
      } else {
        roots.push(comment);
      }
    }
    return roots;
  }

  function hotScore(score, createdUtc) {
    const order = Math.log(Math.max(Math.abs(score), 1));
    const sign = score > 0 ? 1 : score < 0 ? -1 : 0;
    const seconds = (createdUtc || 0) - 1134028003;
    return order + (sign * seconds) / 45000;
  }

  /**
   * Sort comment nodes recursively.  Reddit sorts server-side for the JSON
   * source; mirrors do not, so the same sorter is applied everywhere.
   */
  function sortComments(nodes, sortType) {
    const type = sortType || "confidence";
    const compare = (a, b) => {
      if (a.kind === "more" && b.kind !== "more") return 1;
      if (b.kind === "more" && a.kind !== "more") return -1;
      if (a.kind !== "t1" || b.kind !== "t1") return 0;
      switch (type) {
        case "top":
          return b.score - a.score;
        case "new":
          return b.created_utc - a.created_utc;
        case "old":
          return a.created_utc - b.created_utc;
        case "controversial":
          return a.score - b.score;
        case "qa":
          return (b.score || 0) - (a.score || 0);
        case "confidence":
        default:
          return hotScore(b.score, b.created_utc) - hotScore(a.score, a.created_utc);
      }
    };
    const sorted = (nodes || []).slice().sort(compare);
    for (const node of sorted) {
      if (node && node.kind === "t1" && Array.isArray(node.replies)) {
        node.replies = sortComments(node.replies, type);
      }
    }
    return sorted;
  }

  function countRenderedComments(nodes) {
    let count = 0;
    for (const node of nodes || []) {
      if (node && node.kind === "t1") {
        count += 1 + countRenderedComments(node.replies);
      }
    }
    return count;
  }

  function countComments(nodes) {
    let count = 0;
    for (const node of nodes || []) {
      if (node && node.kind === "t1") {
        count += 1 + countComments(node.replies);
      } else if (node && node.kind === "more") {
        count += Number(node.count) || 0;
      }
    }
    return count;
  }

  function groupBySubreddit(threads) {
    const groups = new Map();
    for (const thread of threads || []) {
      if (!groups.has(thread.subreddit)) groups.set(thread.subreddit, []);
      groups.get(thread.subreddit).push(thread);
    }
    return Array.from(groups.entries()).map(([subreddit, posts]) => ({
      subreddit,
      posts: posts.slice().sort((a, b) => b.score - a.score),
    }));
  }

  function sortGroups(groups) {
    return groups.slice().sort((a, b) => {
      const scoreA = a.posts[0] ? a.posts[0].score : 0;
      const scoreB = b.posts[0] ? b.posts[0].score : 0;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return a.subreddit.localeCompare(b.subreddit);
    });
  }

  /**
   * Parse the server-rendered HTML of old Reddit's search page.
   *
   * The extension prefers this over mirrors when the user is signed in: it is
   * Reddit's own index, it is exact, and it is not rate limited.  If Reddit
   * answers with the new (React) interface there are no `.search-result-link`
   * nodes and the caller falls back to Arctic Shift.
   */
  function parseRedditSearchHTML(html, videoId) {
    if (typeof html !== "string" || !html.trim()) {
      throw new RoYTError("PARSE", "Reddit returned an empty search page.");
    }
    if (typeof root.DOMParser !== "function") {
      throw new RoYTError("PARSE", "DOMParser is unavailable.");
    }
    const doc = new root.DOMParser().parseFromString(html, "text/html");
    const nodes = Array.from(doc.querySelectorAll(".search-result-link[data-fullname]"));
    const results = [];
    const seen = new Set();
    let skipped = 0;

    for (const node of nodes) {
      try {
        const fullname = node.getAttribute("data-fullname") || "";
        if (!fullname.startsWith("t3_")) {
          skipped += 1;
          continue;
        }
        const permalinkAnchor = node.querySelector("a.search-title");
        if (!permalinkAnchor) {
          skipped += 1;
          continue;
        }
        const permalink = permalinkAnchor.getAttribute("href") || "";
        const externalAnchor = node.querySelector(".search-result-footer a.search-link");
        const external = externalAnchor ? externalAnchor.getAttribute("href") : null;
        if (!urlMatchesVideo(external, videoId)) {
          skipped += 1;
          continue;
        }
        const id = fullname.slice(3);
        if (seen.has(id)) continue;
        const scoreText = node.querySelector(".search-score");
        const commentsAnchor = node.querySelector(".search-comments");
        const timeNode = node.querySelector("time[datetime]");
        const subredditNode = node.querySelector(".search-subreddit-link");
        const authorNode = node.querySelector(".search-author a");
        const flairNode = node.querySelector(".linkflairlabel");
        const subreddit =
          (subredditNode && subredditNode.textContent.trim().replace(/^r\//, "")) ||
          (permalink.match(/\/r\/([^/]+)\//) || [])[1] ||
          "";
        if (!/^[A-Za-z0-9_+]{2,24}$/.test(subreddit)) {
          skipped += 1;
          continue;
        }
        const post = normalisePost(
          {
            id: id,
            name: fullname,
            subreddit: subreddit,
            title: permalinkAnchor.textContent.trim(),
            author: authorNode ? authorNode.textContent.trim() : "[deleted]",
            score: parseNumber(scoreText && scoreText.textContent, 0),
            num_comments: parseNumber(commentsAnchor && commentsAnchor.textContent, 0),
            created_utc: timeNode ? toEpochSeconds(timeNode.getAttribute("datetime")) : 0,
            permalink: permalink,
            url: external,
            domain: (safeUrl(external) || {}).hostname || "",
            over_18: Boolean(node.querySelector(".over18, .nsfw-stamp, .stamp.nsfw")),
            spoiler: Boolean(node.querySelector(".spoiler-stamp")),
            link_flair_text: flairNode ? flairNode.textContent.trim() : "",
            selftext: "",
          },
          "reddit-search"
        );
        seen.add(id);
        results.push(post);
      } catch (error) {
        skipped += 1;
      }
    }

    const loginForm = doc.querySelector('form[action*="/login"], .login-form');
    const title = (doc.querySelector("title") || {}).textContent || "";
    return {
      results,
      skipped,
      authRequired: results.length === 0 && (Boolean(loginForm) || /login/i.test(title) || /over18/i.test(doc.location ? doc.location.href : "")),
    };
  }

  function classifyError(error) {
    if (!error) return { code: "UNKNOWN", message: "Unknown error." };
    if (error instanceof RoYTError) return { code: error.code, message: error.message, details: error.details };
    if (error.name === "AbortError") return { code: "ABORTED", message: "The request was cancelled." };
    return { code: "ERROR", message: String(error.message || error) };
  }

  function redditSearchUrl(videoId) {
    return (
      "https://www.reddit.com/search/?q=" +
      encodeURIComponent('url:"' + videoId + '"') +
      "&sort=relevance&t=all&limit=100"
    );
  }

  function uedditSearchUrl(videoId) {
    return "https://www.ueddit.com/search?q=" + encodeURIComponent('url:"' + videoId + '"');
  }

  return {
    VIDEO_ID_PATTERN,
    RoYTError,
    getVideoId,
    videoUrl,
    shortVideoUrl,
    urlMatchesVideo,
    safeUrl,
    redditUrl,
    uedditUrl,
    uedditSearchUrl,
    redditSearchUrl,
    escapeHTML,
    unescapeHTML,
    parseNumber,
    toEpochSeconds,
    formatRelativeTime,
    formatNumber,
    compactNumber,
    truncate,
    t,
    safeJsonParse,
    isListing,
    normalisePost,
    isPreserved,
    normaliseComments,
    buildCommentTree,
    hotScore,
    sortComments,
    countComments,
    countRenderedComments,
    groupBySubreddit,
    sortGroups,
    parseRedditSearchHTML,
    classifyError,
    sanitizeHTML,
  };
});
