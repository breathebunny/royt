/*
 * RoYT application bootstrap.
 *
 * Watches YouTube's SPA navigation, keeps exactly one comment section alive,
 * and coordinates the data layer (RoYT.api) with the renderer (RoYT.UI).
 */
(function (root) {
  "use strict";

  const RoYT = root.RoYT || (root.RoYT = {});
  const util = RoYT.util;
  const api = RoYT.api;
  const LOG = "[RoYT]";
  const COMMENTS_SELECTORS = ["ytd-comments#comments", "ytd-comments", "#comments"];

  function storageGet() {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.get(null, (value) => {
          if (chrome.runtime.lastError) {
            console.warn(LOG, "storage.sync failed:", chrome.runtime.lastError.message);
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

  function storageSet(value) {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.set(value, () => resolve());
      } catch (error) {
        resolve();
      }
    });
  }

  function debounce(fn, delay) {
    let timer = null;
    return function debounced() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn();
      }, delay);
    };
  }

  function waitForElement(selectors, timeoutMs) {
    return new Promise((resolve) => {
      const existing = selectors.map((selector) => document.querySelector(selector)).find(Boolean);
      if (existing) {
        resolve(existing);
        return;
      }
      let finished = false;
      const observer = new MutationObserver(() => {
        const found = selectors.map((selector) => document.querySelector(selector)).find(Boolean);
        if (found) finish(found);
      });
      const timer = setTimeout(() => finish(null), timeoutMs);
      function finish(element) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        observer.disconnect();
        resolve(element);
      }
      observer.observe(document.documentElement, { childList: true, subtree: true });
    });
  }

  class App {
    constructor() {
      this.state = {
        phase: "idle",
        videoId: null,
        identity: null,
        signedIn: false,
        groups: [],
        activeGroupIndex: 0,
        activePostIndex: 0,
        thread: null,
        sort: "confidence",
        error: null,
        attempts: [],
        source: "",
        busy: false,
        channelName: "",
        channelEnabled: true,
        showDiagnostics: true,
        collapsed: new Set(),
        emptyMessage: "",
        version: "",
      };
      this.prefs = {
        excludedSubreddits: [],
        postScoreThreshold: -Infinity,
        commentScoreThreshold: -Infinity,
        threadSortType: "confidence",
        defaultDisplayAction: "royt",
        channelDisplayActions: {},
        showDiagnostics: true,
        preferMirror: false,
      };
      this.generation = 0;
      this.ui = null;
      this.host = null;
      this.youtubeVisible = false;
      this.navigationTimer = null;
      this.appObserver = null;
      this.pill = null;
      this.started = false;
    }

    async init() {
      if (root.top !== root.self) return;
      if (this.started) return;
      this.started = true;
      this.state.version = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || "";
      await this.loadPrefs();
      this.state.sort = this.prefs.threadSortType;
      this.installNavigationListeners();
      console.info(LOG, "content script ready (v" + this.state.version + ")");
      await this.tick(true);
    }

    async loadPrefs() {
      const raw = await storageGet();
      const postThreshold = Number(raw.hiddenPostScoreThreshold);
      const commentThreshold = Number(raw.hiddenCommentScoreThreshold);
      this.prefs = {
        excludedSubreddits: Array.isArray(raw.excludedSubredditsSelectedByUser)
          ? raw.excludedSubredditsSelectedByUser.map((value) => String(value).toLowerCase()).filter(Boolean)
          : [],
        postScoreThreshold: Number.isFinite(postThreshold) && postThreshold >= 0 ? postThreshold : -Infinity,
        commentScoreThreshold:
          Number.isFinite(commentThreshold) && commentThreshold >= 0 ? commentThreshold : -Infinity,
        threadSortType: typeof raw.threadSortType === "string" ? raw.threadSortType : "confidence",
        defaultDisplayAction: raw.defaultDisplayAction === "gplus" ? "gplus" : "royt",
        channelDisplayActions:
          raw.channelDisplayActions && typeof raw.channelDisplayActions === "object"
            ? raw.channelDisplayActions
            : {},
        showDiagnostics: raw.showDiagnostics !== false,
        preferMirror: raw.preferMirror === true,
      };
      this.state.showDiagnostics = this.prefs.showDiagnostics;
    }

    installNavigationListeners() {
      const schedule = debounce(() => this.tick(false), 350);
      for (const eventName of ["yt-navigate-finish", "yt-page-data-updated", "yt-page-data-fetched", "popstate"]) {
        window.addEventListener(eventName, schedule, false);
      }
      const target = document.querySelector("ytd-app") || document.documentElement;
      this.appObserver = new MutationObserver(debounce(() => this.ensureMounted(), 450));
      this.appObserver.observe(target, { childList: true, subtree: true });
      window.addEventListener(
        "beforeunload",
        () => {
          if (this.appObserver) this.appObserver.disconnect();
        },
        { once: true }
      );
    }

    async tick(initial) {
      const videoId = util.getVideoId(window.location.href);
      if (!videoId) {
        if (this.state.videoId) {
          console.info(LOG, "left a video page; tearing down.");
          this.teardown();
        }
        return;
      }
      if (videoId === this.state.videoId && this.ui && this.ui.root && this.ui.root.isConnected) {
        this.ensureMounted();
        return;
      }
      if (videoId === this.state.videoId && this.ui && !this.ui.root.isConnected) {
        this.ensureMounted();
        return;
      }
      await this.startVideo(videoId, initial);
    }

    async startVideo(videoId, initial) {
      const generation = ++this.generation;
      if (this.ui) {
        /* The SPA may reuse the #royt element; remove the previous instance's
           listeners before mounting a new one. */
        this.ui.unmount();
        this.ui = null;
      }
      this.resetState(videoId);
      const host = await waitForElement(COMMENTS_SELECTORS, initial ? 20000 : 12000);
      if (generation !== this.generation) return;
      if (!host) {
        console.warn(LOG, "YouTube comments container not found; RoYT cannot place its UI.");
        this.showFallbackNotice("RoYT could not find YouTube's comments area on this page.");
        return;
      }

      this.host = host;
      this.ui = new RoYT.UI(this);
      this.ui.mount(host);
      this.state.phase = "loading-search";
      this.ui.render();

      let identity = null;
      try {
        identity = await api.getIdentity();
      } catch (error) {
        console.warn(LOG, "Could not determine Reddit identity:", error.message);
      }
      if (generation !== this.generation) return;
      this.state.identity = identity;
      this.state.signedIn = Boolean(identity && identity.name);
      this.state.channelName = this.getChannelName();
      this.state.channelEnabled = this.getChannelPreference(this.state.channelName);

      console.info(
        LOG,
        "video=" + videoId,
        "channel=" + (this.state.channelName || "unknown"),
        "signedIn=" + this.state.signedIn
      );

      try {
        const result = await api.searchThreads(videoId, {
          identity: identity,
          preferMirror: this.prefs.preferMirror,
        });
        if (generation !== this.generation) return;
        this.state.attempts = result.attempts || [];
        this.state.source = result.source || "";
        const groups = this.prepareGroups(result.threads);
        this.state.groups = groups;
        this.state.collapsed = new Set();

        if (!groups.length) {
          this.state.phase = "empty";
          if ((result.threads || []).length > 0) {
            this.state.emptyMessage =
              "Reddit threads exist, but all of them were hidden by your RoYT filters (score threshold or excluded subreddits).";
          }
          this.ui.render();
          this.loadDiagnostics();
          this.applyChannelVisibility();
          return;
        }

        this.state.activeGroupIndex = 0;
        this.state.activePostIndex = 0;
        await this.loadActiveThread(generation);
        this.applyChannelVisibility();
      } catch (error) {
        if (generation !== this.generation) return;
        this.fail(error);
      }
    }

    resetState(videoId) {
      this.state = Object.assign({}, this.state, {
        phase: "loading-search",
        videoId: videoId,
        identity: null,
        signedIn: false,
        groups: [],
        activeGroupIndex: 0,
        activePostIndex: 0,
        thread: null,
        error: null,
        attempts: [],
        source: "",
        busy: false,
        emptyMessage: "",
        collapsed: new Set(),
        channelName: "",
      });
      this.youtubeVisible = false;
    }

    prepareGroups(threads) {
      const seen = new Set();
      const filtered = [];
      for (const thread of threads || []) {
        if (!thread || !thread.id || !thread.subreddit) continue;
        if (seen.has(thread.id)) continue;
        if (this.prefs.excludedSubreddits.includes(String(thread.subreddit).toLowerCase())) continue;
        /* Posts made on a user profile ("u_someone") are not communities and
           only add noise to the subreddit picker. */
        if (/^u_[A-Za-z0-9_-]+$/.test(String(thread.subreddit))) continue;
        if (thread.score < this.prefs.postScoreThreshold) continue;
        seen.add(thread.id);
        filtered.push(thread);
      }
      return util.sortGroups(util.groupBySubreddit(filtered));
    }

    async loadActiveThread(generation) {
      const group = this.state.groups[this.state.activeGroupIndex];
      const post = group && group.posts[this.state.activePostIndex];
      if (!post) {
        this.fail(new util.RoYTError("EMPTY", "The selected Reddit thread is no longer available."));
        return;
      }
      this.state.phase = "loading-thread";
      this.state.thread = null;
      this.state.error = null;
      this.ui.render();

      try {
        const thread = await api.getThread(post, this.state.sort, {
          identity: this.state.identity,
          preferMirror: this.prefs.preferMirror,
          bust: this.pendingBust === true,
        });
        this.pendingBust = false;
        if (generation !== this.generation) return;
        this.state.thread = thread;
        this.state.source = thread.source;
        this.state.attempts = (this.state.attempts || []).concat(thread.attempts || []);
        this.state.phase = "ready";
        this.state.busy = false;
        this.ui.render();
        this.loadDiagnostics();
        this.applyChannelVisibility();
        console.info(
          LOG,
          "loaded " + thread.totalComments + " comments from " + thread.source + " for r/" + thread.post.subreddit
        );
      } catch (error) {
        if (generation !== this.generation) return;
        this.fail(error);
      }
    }

    fail(error) {
      const info = util.classifyError(error);
      const details = (error && error.details) || {};
      this.state.error = {
        code: info.code,
        message: info.message,
        details: details,
        attempts: details.attempts || this.state.attempts || [],
      };
      this.state.phase = "error";
      this.state.busy = false;
      if (this.ui) this.ui.render();
      console.error(LOG, "failed:", info.code, info.message, details);
      this.loadDiagnostics();
      this.applyChannelVisibility();
    }

    async loadDiagnostics() {
      if (!this.prefs.showDiagnostics || !this.ui) return;
      try {
        const result = await api.diagnostics();
        if (result && result.entries && this.ui) this.ui.showDiagnostics(result.entries);
      } catch (error) {
        /* Diagnostics are a nicety; never break the page for them. */
      }
    }

    applyChannelVisibility() {
      if (this.state.channelEnabled === false) {
        this.setYouTubeVisible(true);
      } else {
        this.setYouTubeVisible(false);
      }
    }

    getChannelPreference(channelName) {
      if (!channelName) return this.prefs.defaultDisplayAction !== "gplus";
      const action = this.prefs.channelDisplayActions[channelName] || this.prefs.defaultDisplayAction;
      return action !== "gplus";
    }

    getChannelName() {
      try {
        const owner = document.querySelector("#owner ytd-channel-name");
        if (owner) {
          const text = owner.innerText || owner.textContent || "";
          const cleaned = text.replace(/\s+/g, " ").trim();
          if (cleaned) return cleaned;
        }
        const ownerLink = document.querySelector("#owner-name a, #attributed-channel-name a");
        if (ownerLink && ownerLink.textContent.trim()) return ownerLink.textContent.trim();
        const authorMeta = document.querySelector('meta[itemprop="author"]');
        if (authorMeta && authorMeta.content) return authorMeta.content.trim();
        const title = document.title || "";
        return title.replace(/\s*-\s*YouTube\s*$/, "").trim();
      } catch (error) {
        return "";
      }
    }

    setYouTubeVisible(visible) {
      const host = this.host && this.host.isConnected ? this.host : document.querySelector("ytd-comments#comments");
      if (!host) return;
      const sections = host.querySelector("#sections");
      if (sections) sections.style.display = visible ? "" : "none";
      if (this.ui && this.ui.root) this.ui.root.style.display = visible ? "none" : "";
      this.youtubeVisible = visible;
      this.updatePill();
    }

    updatePill() {
      const host = this.host || document.querySelector("ytd-comments#comments");
      if (!host) return;
      let pill = document.getElementById("royt_show_reddit");
      if (!this.youtubeVisible) {
        if (pill) pill.remove();
        return;
      }
      if (!pill) {
        pill = document.createElement("button");
        pill.id = "royt_show_reddit";
        pill.type = "button";
        pill.className = "royt_show_reddit";
        pill.addEventListener("click", () => {
          this.state.channelEnabled = true;
          this.prefs.channelDisplayActions[this.state.channelName] = "royt";
          storageSet({ channelDisplayActions: this.prefs.channelDisplayActions });
          this.setYouTubeVisible(false);
          if (this.state.groups.length === 0) this.startVideo(this.state.videoId, false);
        });
      }
      const count = this.state.thread ? this.state.thread.totalComments : 0;
      pill.textContent = count > 0 ? "Show Reddit comments (" + count + ")" : "Show Reddit comments";
      const sections = host.querySelector("#sections");
      if (sections) host.insertBefore(pill, sections);
      else host.appendChild(pill);
    }

    ensureMounted() {
      const videoId = util.getVideoId(window.location.href);
      if (!videoId) {
        if (this.state.videoId) this.teardown();
        return;
      }
      if (videoId !== this.state.videoId) {
        this.startVideo(videoId, false);
        return;
      }
      if (!this.ui) return;
      if (this.ui.root && !this.ui.root.isConnected) {
        const host = document.querySelector("ytd-comments#comments");
        if (!host) return;
        console.info(LOG, "YouTube re-rendered the comments area; re-mounting RoYT.");
        this.host = host;
        this.ui.mount(host);
        this.ui.render();
        this.setYouTubeVisible(this.youtubeVisible);
      }
    }

    teardown() {
      this.generation += 1;
      if (this.ui) {
        this.ui.unmount();
        this.ui = null;
      }
      const sections = document.querySelector("ytd-comments#comments #sections");
      if (sections) sections.style.display = "";
      const pill = document.getElementById("royt_show_reddit");
      if (pill) pill.remove();
      this.host = null;
      this.state.videoId = null;
      this.state.thread = null;
      this.state.groups = [];
      this.state.phase = "idle";
    }

    showFallbackNotice(message) {
      let notice = document.getElementById("royt_fallback_notice");
      if (!notice) {
        notice = document.createElement("div");
        notice.id = "royt_fallback_notice";
        notice.className = "royt_fallback_notice";
        document.body.appendChild(notice);
      }
      notice.textContent = message;
      notice.classList.add("royt_visible");
      setTimeout(() => notice.classList.remove("royt_visible"), 6000);
    }

    findComment(name, nodes, parent) {
      const list = nodes || (this.state.thread ? this.state.thread.comments : []);
      for (const node of list) {
        if (!node) continue;
        if (node.name === name) return { node: node, parent: parent || null };
        if (node.replies && node.replies.length) {
          const found = this.findComment(name, node.replies, node);
          if (found) return found;
        }
      }
      return null;
    }

    findMore(id, nodes, parent) {
      const list = nodes || (this.state.thread ? this.state.thread.comments : []);
      for (const node of list) {
        if (!node) continue;
        if (node.kind === "more" && node.id === id) return { node: node, parent: parent || null };
        if (node.replies && node.replies.length) {
          const found = this.findMore(id, node.replies, node);
          if (found) return found;
        }
      }
      return null;
    }

    removeNode(target) {
      const list = target.parent ? target.parent.replies : this.state.thread.comments;
      const index = list.indexOf(target.node);
      if (index !== -1) list.splice(index, 1);
    }

    async action(name, data, element, event) {
      const safeData = data || {};
      switch (name) {
        case "reload":
        case "retry":
          if (this.state.videoId) {
            this.teardown();
            this.startVideo(this.state.videoId, false);
          }
          return;
        case "open-options":
          try {
            await api.openOptions();
          } catch (error) {
            this.ui.toast("Could not open settings: " + error.message, "error");
          }
          return;
        case "open-reddit":
        case "open-thread": {
          const post = this.state.thread && this.state.thread.post;
          window.open(post ? util.redditUrl(post.permalink) : "https://www.reddit.com/", "_blank", "noopener");
          return;
        }
        case "open-ueddit": {
          const post = this.state.thread && this.state.thread.post;
          window.open(post ? util.uedditUrl(post) : "https://www.ueddit.com/", "_blank", "noopener");
          return;
        }
        case "open-reddit-search":
          window.open(util.redditSearchUrl(this.state.videoId), "_blank", "noopener");
          return;
        case "open-ueddit-search":
          window.open(util.uedditSearchUrl(this.state.videoId), "_blank", "noopener");
          return;
        case "switch-youtube":
          this.setYouTubeVisible(true);
          return;
        case "toggle-channel": {
          const checked = Boolean(event && event.target && event.target.checked);
          this.state.channelEnabled = checked;
          this.prefs.channelDisplayActions[this.state.channelName] = checked ? "royt" : "gplus";
          await storageSet({ channelDisplayActions: this.prefs.channelDisplayActions });
          this.setYouTubeVisible(!checked);
          return;
        }
        case "select-group": {
          const index = Number(safeData.index != null ? safeData.index : element && element.value);
          if (!Number.isInteger(index) || !this.state.groups[index]) return;
          this.state.activeGroupIndex = index;
          this.state.activePostIndex = 0;
          await this.loadActiveThread(this.generation);
          return;
        }
        case "select-post": {
          const index = Number(element.value);
          if (!Number.isInteger(index)) return;
          this.state.activePostIndex = index;
          await this.loadActiveThread(this.generation);
          return;
        }
        case "sort": {
          const sort = element.value;
          if (!RoYT.UI.SORT_TYPES.includes(sort)) return;
          this.state.sort = sort;
          this.prefs.threadSortType = sort;
          await storageSet({ threadSortType: sort });
          if (this.state.thread) {
            this.state.thread.comments = util.sortComments(this.state.thread.comments, sort);
            if (this.ui) this.ui.render();
          } else {
            await this.loadActiveThread(this.generation);
          }
          return;
        }
        case "refresh-thread":
          this.pendingBust = true;
          if (this.state.groups.length === 0 && this.state.videoId) {
            await this.startVideo(this.state.videoId, false);
          } else {
            await this.loadActiveThread(this.generation);
          }
          return;
        case "vote":
          await this.vote(safeData.id, Number(safeData.direction));
          return;
        case "save":
          await this.toggleSave(safeData.id);
          return;
        case "reply": {
          const post = this.state.thread && this.state.thread.post;
          const isThread = post && safeData.id === post.name;
          this.ui.openCommentForm({
            parentId: isThread ? "thread" : safeData.id,
            thingId: safeData.id,
            mode: "reply",
          });
          return;
        }
        case "edit": {
          const found = this.findComment(safeData.id);
          if (!found) return;
          this.ui.openCommentForm({
            parentId: found.node.name,
            thingId: found.node.name,
            mode: "edit",
            initialText: found.node.body,
          });
          return;
        }
        case "delete":
          await this.deleteComment(safeData.id);
          return;
        case "report": {
          const post = this.state.thread && this.state.thread.post;
          this.ui.openReportDialog(safeData.id, post && safeData.id === post.name);
          return;
        }
        case "report-submit":
          await this.submitReport(safeData);
          return;
        case "submit-comment":
          await this.submitComment(safeData);
          return;
        case "load-more":
          await this.loadMore(safeData);
          return;
        default:
          return;
      }
    }

    async vote(thingName, direction) {
      const found = this.findComment(thingName);
      const post = this.state.thread && this.state.thread.post;
      if (!found && !(post && post.name === thingName)) return;
      const target = found ? found.node : post;
      const previous = { score: target.score, likes: target.likes };
      let nextScore = target.score;
      let nextLikes = target.likes;
      let apiDirection = direction;
      if (target.likes === true && direction === 1) {
        nextLikes = null;
        nextScore -= 1;
        apiDirection = 0;
      } else if (target.likes === false && direction === -1) {
        nextLikes = null;
        nextScore += 1;
        apiDirection = 0;
      } else if (direction === 1) {
        nextScore += target.likes === false ? 2 : 1;
        nextLikes = true;
      } else {
        nextScore -= target.likes === true ? 2 : 1;
        nextLikes = false;
      }
      target.score = nextScore;
      target.likes = nextLikes;
      if (found) this.ui.updateCommentScore(thingName, nextScore, nextLikes);
      else if (this.ui) this.ui.render();
      try {
        await api.vote(thingName, apiDirection);
      } catch (error) {
        target.score = previous.score;
        target.likes = previous.likes;
        if (found) this.ui.updateCommentScore(thingName, previous.score, previous.likes);
        else if (this.ui) this.ui.render();
        this.ui.toast("Vote failed: " + error.message, "error");
      }
    }

    async toggleSave(thingName) {
      const found = this.findComment(thingName);
      const post = this.state.thread && this.state.thread.post;
      const target = found ? found.node : post && post.name === thingName ? post : null;
      if (!target) return;
      const next = !target.saved;
      try {
        await api.save(thingName, next);
        target.saved = next;
        this.ui.setSaveState(thingName, next);
      } catch (error) {
        this.ui.toast("Could not save: " + error.message, "error");
      }
    }

    async deleteComment(thingName) {
      const confirmed = window.confirm("Delete this comment from Reddit?");
      if (!confirmed) return;
      try {
        await api.deleteThing(thingName);
        const found = this.findComment(thingName);
        const removedCount = found ? 1 + util.countRenderedComments(found.node.replies) : 1;
        if (found) this.removeNode(found);
        this.ui.removeCommentElement(thingName);
        if (this.state.thread) {
          this.state.thread.totalComments = Math.max(0, this.state.thread.totalComments - removedCount);
          if (this.state.thread.post) {
            this.state.thread.post.num_comments = Math.max(
              0,
              this.state.thread.post.num_comments - removedCount
            );
          }
        }
        this.ui.refreshCounts();
        this.ui.toast("Comment deleted.");
      } catch (error) {
        this.ui.toast("Delete failed: " + error.message, "error");
      }
    }

    async submitReport(data) {
      try {
        await api.reportThing(data.thing, data.reason, data.otherReason);
        this.ui.closeReportDialog();
        this.ui.toast("Report sent to Reddit.");
      } catch (error) {
        this.ui.toast("Report failed: " + error.message, "error");
      }
    }

    async submitComment(data) {
      const submitButton = data.form && data.form.querySelector('button[type="submit"]');
      if (submitButton) submitButton.disabled = true;
      try {
        if (data.mode === "edit") {
          const found = this.findComment(data.thingId);
          await api.editComment(data.thingId, data.text);
          if (found) found.node.body = data.text;
          this.ui.closeCommentForm();
          if (this.ui) this.ui.render();
          this.ui.toast("Comment updated.");
        } else {
          const comment = await api.submitComment(
            data.thingId,
            data.text,
            this.state.thread && this.state.thread.post
          );
          const post = this.state.thread && this.state.thread.post;
          if (this.state.thread) this.state.thread.totalComments += 1;
          if (post) post.num_comments += 1;
          if (data.parentId === "thread" || (post && data.thingId === post.name)) {
            this.state.thread.comments.push(comment);
            this.ui.appendReplies("thread", [comment]);
          } else {
            const found = this.findComment(data.thingId);
            if (found) {
              found.node.replies = found.node.replies || [];
              found.node.replies.push(comment);
            }
            this.ui.appendReplies(data.thingId, [comment]);
          }
          this.ui.closeCommentForm();
          this.ui.refreshCounts();
          this.ui.toast("Comment posted.");
        }
      } catch (error) {
        if (submitButton) submitButton.disabled = false;
        this.ui.toast((data.mode === "edit" ? "Edit failed: " : "Comment failed: ") + error.message, "error");
      }
    }

    async loadMore(data) {
      const found = this.findMore(data.id, null, null);
      if (!found) {
        this.ui.toast("This comment group is no longer available. Reload the thread.", "error");
        return;
      }
      const button = this.ui.root.querySelector('button[data-action="load-more"][data-id="' + data.id + '"]');
      if (button) {
        button.disabled = true;
        button.textContent = "Loading\u2026";
      }
      try {
        const comments = await api.loadMoreComments(this.state.thread, found.node, this.state.sort);
        this.removeNode(found);
        if (button) {
          const wrapper = button.closest(".royt_more");
          if (wrapper) wrapper.remove();
        }
        this.ui.appendReplies(data.parent, comments);
        if (this.state.thread) {
          const addedCount = comments.reduce(
            (sum, comment) => sum + 1 + util.countRenderedComments(comment.replies),
            0
          );
          this.state.thread.totalComments += addedCount;
          if (this.state.thread.post) this.state.thread.post.num_comments += addedCount;
        }
        this.ui.refreshCounts();
      } catch (error) {
        if (button) {
          button.disabled = false;
          button.textContent = "Retry loading replies";
        }
        this.ui.toast("Could not load more comments: " + error.message, "error");
      }
    }
  }

  const existing = root.__roytApp;
  if (existing && existing.started) {
    console.info(LOG, "already initialised in this frame.");
  } else {
    const app = new App();
    root.__roytApp = app;
    app.init().catch((error) => {
      console.error(LOG, "fatal initialisation error:", error);
      try {
        app.showFallbackNotice("RoYT failed to initialise: " + error.message);
      } catch (inner) {
        /* nothing else we can do */
      }
    });
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
