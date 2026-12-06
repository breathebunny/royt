/*
 * RoYT user interface.
 *
 * The UI is built with DOM APIs instead of Handlebars templates.  This removes
 * a 350 KB dependency, avoids innerHTML on remote data, and makes every piece
 * of text go through textContent or the sanitiser.
 */
(function (root) {
  "use strict";

  const RoYT = root.RoYT || (root.RoYT = {});
  const util = RoYT.util;

  const SORT_TYPES = ["confidence", "top", "new", "controversial", "old", "qa"];
  const ERROR_ICONS = {
    BLOCKED: "redditblocked.svg",
    NETWORK: "redditblocked.svg",
    TIMEOUT: "redditoverload.svg",
    RATE_LIMIT: "redditoverload.svg",
    SERVER: "redditoverload.svg",
    NOT_FOUND: "redditbroken.svg",
    EMPTY: "redditbroken.svg",
    DEFAULT: "redditbroken.svg",
  };

  function h(tag, attributes, ...children) {
    const node = document.createElement(tag);
    if (attributes) {
      for (const [name, value] of Object.entries(attributes)) {
        if (value === null || value === undefined || value === false) continue;
        if (name === "class") node.className = value;
        else if (name === "text") node.textContent = value;
        else if (name === "dataset") Object.assign(node.dataset, value);
        else if (name === "style") Object.assign(node.style, value);
        else if (name === "attrs") {
          for (const [attribute, attributeValue] of Object.entries(value)) {
            if (attributeValue !== null && attributeValue !== undefined) {
              node.setAttribute(attribute, String(attributeValue));
            }
          }
        } else if (value === true) node.setAttribute(name, "");
        else node.setAttribute(name, String(value));
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(
        typeof child === "string" || typeof child === "number"
          ? document.createTextNode(String(child))
          : child
      );
    }
    return node;
  }

  function iconUrl(name) {
    try {
      return chrome.runtime.getURL("royt/" + name);
    } catch (error) {
      return "";
    }
  }

  class UI {
    constructor(app) {
      this.app = app;
      this.root = null;
      this.host = null;
      this.tabs = null;
      this.content = null;
      this.statusLine = null;
      this.loadingTimer = null;
      this.toastTimer = null;
      this.reportOverlay = null;
      this.onClick = this.onClick.bind(this);
      this.onChange = this.onChange.bind(this);
      this.onSubmit = this.onSubmit.bind(this);
      this.onKeydown = this.onKeydown.bind(this);
    }

    mount(host) {
      if (!host) throw new Error("RoYT UI needs a host element.");
      this.host = host;
      let rootElement = document.getElementById("royt");
      if (!rootElement) {
        rootElement = h("section", { id: "royt", class: "royt" });
      }

      this.root = rootElement;
      this.root.replaceChildren();
      this.tabs = h("nav", { class: "royt_tabs", attrs: { role: "tablist", "aria-label": "Subreddits" } });
      this.statusLine = h("div", { class: "royt_status", attrs: { role: "status", "aria-live": "polite" } });

      const brand = h(
        "div",
        { class: "royt_brand" },
        h("span", { class: "royt_brand_mark", attrs: { "aria-hidden": "true" } }, "R"),
        h("span", { class: "royt_brand_text" }, "Reddit on YouTube")
      );

      const actions = h(
        "div",
        { class: "royt_bar_actions" },
        h(
          "button",
          { class: "royt_button royt_icon_button", dataset: { action: "reload" }, title: "Reload Reddit comments", attrs: { "aria-label": "Reload Reddit comments" } },
          "\u21bb"
        ),
        h("button", { class: "royt_button", dataset: { action: "open-reddit" }, title: "Open this thread on Reddit" }, "Reddit"),
        h("button", { class: "royt_button", dataset: { action: "open-ueddit" }, title: "Open this thread on the ueddit.com mirror" }, "Mirror"),
        h("button", { class: "royt_button", dataset: { action: "switch-youtube" }, title: "Show YouTube comments instead" }, "YouTube comments"),
        h(
          "button",
          { class: "royt_button royt_icon_button", dataset: { action: "open-options" }, title: "RoYT settings", attrs: { "aria-label": "RoYT settings" } },
          "\u2699"
        )
      );

      this.channelToggle = h(
        "label",
        { class: "royt_channel_toggle", title: "Show Reddit comments on this channel automatically" },
        h("input", { type: "checkbox", dataset: { action: "toggle-channel" } }),
        h("span", {}, "On this channel")
      );

      this.content = h("div", { class: "royt_content" });

      this.root.append(
        h("div", { class: "royt_bar" }, brand, this.tabs, h("div", { class: "royt_bar_right" }, this.channelToggle, actions)),
        this.content,
        this.statusLine
      );

      const sections = host.querySelector("#sections") || host.querySelector("ytd-item-section-renderer");
      if (sections && sections.parentNode === host) {
        host.insertBefore(this.root, sections);
      } else {
        host.appendChild(this.root);
      }

      this.root.addEventListener("click", this.onClick);
      this.root.addEventListener("change", this.onChange);
      this.root.addEventListener("submit", this.onSubmit);
      this.root.addEventListener("keydown", this.onKeydown);
      return this.root;
    }

    unmount() {
      if (this.root) {
        this.root.removeEventListener("click", this.onClick);
        this.root.removeEventListener("change", this.onChange);
        this.root.removeEventListener("submit", this.onSubmit);
        this.root.removeEventListener("keydown", this.onKeydown);
        this.root.remove();
      }
      this.root = null;
      this.tabs = null;
      this.content = null;
      this.statusLine = null;
      this.host = null;
      if (this.loadingTimer) clearTimeout(this.loadingTimer);
      if (this.toastTimer) clearTimeout(this.toastTimer);
    }

    render() {
      if (!this.root) return;
      const state = this.app.state;
      this.root.dataset.roytState = state.phase;
      this.root.dataset.roytVideoId = state.videoId || "";
      this.root.dataset.roytSource = state.source || "";
      this.root.dataset.roytThreads = String((state.groups || []).length);
      this.root.dataset.roytError = state.error ? state.error.code || "ERROR" : "";
      this.root.dataset.roytSignedIn = state.signedIn ? "true" : "false";
      this.root.dataset.roytVersion = state.version || "";
      this.root.classList.toggle("royt_busy", Boolean(state.busy));
      this.channelToggle.querySelector("input").checked = state.channelEnabled !== false;

      this.renderTabs();

      if (this.loadingTimer) {
        clearTimeout(this.loadingTimer);
        this.loadingTimer = null;
      }

      this.content.replaceChildren();
      switch (state.phase) {
        case "loading-search":
          this.renderLoading("Searching Reddit for this video\u2026", "search");
          break;
        case "loading-thread":
          this.renderLoading("Loading the Reddit thread\u2026", "thread");
          break;
        case "empty":
          this.renderEmpty();
          break;
        case "error":
          this.renderError(state.error || { code: "ERROR", message: "Something went wrong." });
          break;
        case "ready":
          this.renderThread();
          break;
        default:
          this.content.appendChild(h("div", { class: "royt_placeholder" }, "Waiting for a YouTube video\u2026"));
      }
      this.renderStatus();
    }

    renderTabs() {
      const state = this.app.state;
      this.tabs.replaceChildren();
      const groups = state.groups || [];
      if (!groups.length) {
        this.tabs.classList.add("royt_tabs_empty");
        return;
      }
      this.tabs.classList.remove("royt_tabs_empty");
      if (groups.length > 8) {
        const select = h(
          "select",
          {
            class: "royt_select royt_tab_select",
            dataset: { action: "select-group" },
            title: groups.length + " subreddits have threads for this video",
          },
          groups.map((group, index) =>
            h(
              "option",
              { value: String(index), selected: index === state.activeGroupIndex },
              "r/" + group.subreddit + " (" + group.posts.length + ")"
            )
          )
        );
        this.tabs.appendChild(select);
        this.tabs.classList.add("royt_tabs_compact");
        return;
      }
      this.tabs.classList.remove("royt_tabs_compact");
      groups.forEach((group, index) => {
        const active = index === state.activeGroupIndex;
        const label = l(group.subreddit);
        const badge = group.posts.length > 1 ? String(group.posts.length) : null;
        const tab = h(
          "button",
          {
            class: "royt_tab" + (active ? " royt_tab_active" : ""),
            dataset: { action: "select-group", index: String(index) },
            attrs: { role: "tab", "aria-selected": active ? "true" : "false", title: group.posts.length + " thread(s)" },
          },
          h("span", { class: "royt_tab_name" }, label),
          badge ? h("span", { class: "royt_tab_badge" }, badge) : null
        );
        this.tabs.appendChild(tab);
      });
    }

    renderLoading(message, kind) {
      const spinner = h("div", { class: "royt_spinner", attrs: { "aria-hidden": "true" } });
      const text = h("p", { class: "royt_loading_text" }, message);
      const hint = h("p", { class: "royt_loading_hint" }, "This can take a few seconds.");
      const panel = h("div", { class: "royt_loading", dataset: { kind: kind } }, spinner, h("div", {}, text, hint));
      this.content.appendChild(panel);
      this.loadingTimer = setTimeout(() => {
        if (text.isConnected) {
          hint.textContent =
            "Still working\u2026 Reddit may be slow. RoYT will automatically try a mirror if Reddit fails.";
        }
      }, 3500);
    }

    renderEmpty() {
      const state = this.app.state;
      const panel = h(
        "div",
        { class: "royt_empty" },
        h("h2", { class: "royt_empty_title" }, "No Reddit threads found"),
        h(
          "p",
          { class: "royt_empty_text" },
          state.emptyMessage ||
            "RoYT could not find a Reddit post that links to this YouTube video. It may never have been posted to Reddit."
        ),
        state.attempts && state.attempts.length
          ? h(
              "details",
              { class: "royt_details" },
              h("summary", {}, "Sources tried: " + state.attempts.map((attempt) => attempt.source).join(", ")),
              h(
                "ul",
                {},
                state.attempts.map((attempt) =>
                  h(
                    "li",
                    {},
                    (attempt.ok ? "\u2713 " : "\u2717 ") +
                      attempt.source +
                      (attempt.status ? " (HTTP " + attempt.status + ")" : "") +
                      (attempt.message ? " \u2014 " + attempt.message : "")
                  )
                )
              )
            )
          : null,
        h(
          "div",
          { class: "royt_actions" },
          h("button", { class: "royt_button royt_button_primary", dataset: { action: "retry" } }, "Try again"),
          h("button", { class: "royt_button", dataset: { action: "open-reddit-search" } }, "Search Reddit"),
          h("button", { class: "royt_button", dataset: { action: "open-ueddit-search" } }, "Search ueddit mirror"),
          h("button", { class: "royt_button", dataset: { action: "switch-youtube" } }, "Show YouTube comments")
        )
      );
      this.content.appendChild(panel);
    }

    renderError(error) {
      const state = this.app.state;
      const icon = iconUrl(ERROR_ICONS[error.code] || ERROR_ICONS.DEFAULT);
      const details = [];
      if (error.message) details.push(error.message);
      if (error.details && error.details.status) details.push("HTTP status: " + error.details.status);
      if (error.details && error.details.retryAfterMs) {
        details.push("Suggested retry in " + Math.ceil(error.details.retryAfterMs / 1000) + "s");
      }
      const attempts = error.attempts || state.attempts || [];
      const panel = h(
        "div",
        { class: "royt_error", dataset: { code: error.code || "ERROR" } },
        icon ? h("img", { class: "royt_error_image", src: icon, alt: "" }) : null,
        h(
          "div",
          { class: "royt_error_body" },
          h("h2", { class: "royt_error_title" }, titleForError(error)),
          h("p", { class: "royt_error_message" }, error.message || "RoYT could not load the Reddit comments."),
          attempts.length
            ? h(
                "details",
                { class: "royt_details" },
                h("summary", {}, "What RoYT tried: " + attempts.map((attempt) => attempt.source).join(", ")),
                h(
                  "ul",
                  {},
                  attempts.map((attempt) =>
                    h(
                      "li",
                      {},
                      (attempt.ok ? "\u2713 " : "\u2717 ") +
                        attempt.source +
                        (attempt.status ? " (HTTP " + attempt.status + ")" : "") +
                        (attempt.message ? " \u2014 " + attempt.message : "")
                    )
                  )
                )
              )
            : null,
          h(
            "div",
            { class: "royt_actions" },
            h("button", { class: "royt_button royt_button_primary", dataset: { action: "retry" } }, "Try again"),
            h("button", { class: "royt_button", dataset: { action: "open-reddit-search" } }, "Open Reddit search"),
            h("button", { class: "royt_button", dataset: { action: "open-ueddit-search" } }, "Open ueddit mirror"),
            h("button", { class: "royt_button", dataset: { action: "switch-youtube" } }, "YouTube comments")
          )
        )
      );
      this.content.appendChild(panel);
    }

    renderThread() {
      const state = this.app.state;
      const thread = state.thread;
      if (!thread) {
        this.renderEmpty();
        return;
      }
      const post = thread.post;

      const score = h(
        "span",
        { class: "royt_thread_score" },
        util.formatNumber(post.score) + (post.score === 1 ? " point" : " points")
      );
      const title = h(
        "a",
        {
          class: "royt_thread_title_link",
          href: util.redditUrl(post.permalink),
          target: "_blank",
          rel: "noopener noreferrer",
        },
        util.unescapeHTML(post.title)
      );

      const meta = h(
        "div",
        { class: "royt_thread_meta" },
        score,
        " \u00b7 ",
        h(
          "a",
          { href: "https://www.reddit.com/user/" + encodeURIComponent(post.author), target: "_blank", rel: "noopener noreferrer" },
          "u/" + post.author
        ),
        " \u00b7 ",
        h(
          "a",
          { href: util.redditUrl(post.permalink), target: "_blank", rel: "noopener noreferrer" },
          h("time", { datetime: new Date(post.created_utc * 1000).toISOString() }, util.formatRelativeTime(post.created_utc))
        ),
        " \u00b7 ",
        h(
          "a",
          { href: util.redditUrl(post.permalink), target: "_blank", rel: "noopener noreferrer", class: "royt_reddit_count" },
          util.formatNumber(post.num_comments) + " comments on Reddit"
        ),
        " \u00b7 ",
        h("span", { class: "royt_thread_subreddit" }, "r/" + post.subreddit),
        post.over_18 ? h("span", { class: "royt_badge royt_badge_nsfw", title: "Not safe for work" }, "NSFW") : null,
        post.spoiler ? h("span", { class: "royt_badge" }, "SPOILER") : null,
        util.isPreserved(post) ? h("span", { class: "royt_badge", title: "Reddit archived this post; voting and replying are closed." }, "archived") : null,
        post.link_flair_text ? h("span", { class: "royt_flair" }, post.link_flair_text) : null
      );

      const sortSelect = h(
        "select",
        { class: "royt_select", dataset: { action: "sort" }, title: "Sort comments", attrs: { "aria-label": "Sort comments" } },
        SORT_TYPES.map((type) =>
          h("option", { value: type, selected: state.sort === type }, util.t("post_sort_" + type, capitalize(type)))
        )
      );

      const threadActions = h(
        "div",
        { class: "royt_thread_actions" },
        h("span", { class: "royt_sort_wrap" }, h("span", { class: "royt_sort_label" }, "Sort:"), sortSelect),
        h("button", { class: "royt_button", dataset: { action: "refresh-thread" } }, "Refresh"),
        h("button", { class: "royt_button", dataset: { action: "open-thread" } }, "Open on Reddit"),
        h("button", { class: "royt_button", dataset: { action: "open-ueddit" } }, "Open on ueddit"),
        state.signedIn
          ? h("button", { class: "royt_button royt_save_thread", dataset: { action: "save", id: post.name } }, post.saved ? "Unsave" : "Save")
          : null,
        state.signedIn && !util.isPreserved(post)
          ? h("button", { class: "royt_button", dataset: { action: "reply", id: post.name } }, "Comment")
          : !state.signedIn
            ? h(
                "a",
                { class: "royt_button royt_signin", href: "https://www.reddit.com/login/", target: "_blank", rel: "noopener noreferrer" },
                "Sign in to Reddit to vote or comment"
              )
            : null
      );

      let postSelector = null;
      if (state.groups[state.activeGroupIndex] && state.groups[state.activeGroupIndex].posts.length > 1) {
        postSelector = h(
          "label",
          { class: "royt_thread_picker" },
          h("span", {}, "Thread:"),
          h(
            "select",
            { class: "royt_select", dataset: { action: "select-post" } },
            state.groups[state.activeGroupIndex].posts.map((candidate, index) =>
              h(
                "option",
                { value: String(index), selected: index === state.activePostIndex },
                candidate.score + " \u00b7 " + util.truncate(candidate.title, 90)
              )
            )
          )
        );
      }

      const header = h(
        "header",
        { class: "royt_thread" },
        h(
          "div",
          { class: "royt_thread_main" },
          h("div", { class: "royt_thread_title" }, title),
          meta,
          h("div", { class: "royt_thread_actions_row" }, threadActions, postSelector)
        )
      );

      const archivedNotice = util.isPreserved(post)
        ? h(
            "div",
            { class: "royt_notice" },
            "This thread is archived on Reddit. You can read it, but voting and replying are closed."
          )
        : null;

      const list = h("div", { class: "royt_comments", attrs: { role: "list" } });
      const comments = thread.comments || [];
      for (const node of comments) {
        if (node.kind === "more") list.appendChild(this.renderMore(node, "thread"));
        else list.appendChild(this.renderComment(node, 0, false));
      }

      const omittedCount = Number(thread.omitted) || 0;
      const truncatedNotice = thread.truncated
        ? h(
            "div",
            { class: "royt_notice" },
            omittedCount > 0
              ? "RoYT omitted " +
                  util.formatNumber(omittedCount) +
                  " comment" +
                  (omittedCount === 1 ? "" : "s") +
                  " because the thread is very deep or exceeded RoYT's safety limit. Open the thread on Reddit to read everything."
              : "This thread is very large. Open it on Reddit to read every comment."
          )
        : null;

      if (!comments.length) {
        list.appendChild(
          h(
            "div",
            { class: "royt_notice" },
            "This post has no comments that RoYT could read. ",
            h("a", { href: util.redditUrl(post.permalink), target: "_blank", rel: "noopener noreferrer" }, "Open it on Reddit.")
          )
        );
      }

      const footer = h(
        "div",
        { class: "royt_thread_footer" },
        h("span", {}, "Source: " + sourceLabel(thread.source)),
        thread.totalComments
          ? h("span", { class: "royt_footer_count" }, thread.totalComments + " comments loaded")
          : null,
        thread.invalidComments
          ? h(
              "span",
              {},
              thread.invalidComments + " unreadable comment" + (thread.invalidComments === 1 ? "" : "s") + " skipped"
            )
          : null,
        h(
          "a",
          {
            class: "royt_footer_link",
            href: util.uedditUrl(post),
            target: "_blank",
            rel: "noopener noreferrer",
          },
          "View on ueddit"
        )
      );

      this.content.append(header, archivedNotice || "", truncatedNotice || "", list, footer);
      this.root.dataset.roytComments = String(list.querySelectorAll("article.royt_comment").length);
      this.root.dataset.roytModhash = thread.modhash ? "present" : "absent";
      this.root.dataset.roytTruncated = thread.truncated ? "true" : "false";
    }

    renderComment(comment, depth, isReply) {
      const state = this.app.state;
      const article = h("article", {
        class: "royt_comment" + (isReply ? " royt_comment_reply" : ""),
        dataset: { id: comment.name, depth: String(depth) },
        attrs: { role: "listitem" },
      });
      if (depth > 0) article.style.setProperty("--royt-depth", String(Math.min(depth, 8)));

      const collapsed = state.collapsed && state.collapsed.has(comment.name);
      article.classList.toggle("royt_collapsed", collapsed);

      const toggle = h(
        "button",
        {
          class: "royt_toggle",
          dataset: { action: "toggle-comment", id: comment.name },
          title: "Collapse or expand this comment",
          attrs: { "aria-expanded": collapsed ? "false" : "true", "aria-label": "Collapse or expand comment" },
        },
        collapsed ? "+" : "\u2212"
      );

      const authorClasses = ["royt_author"];
      if (comment.author === state.thread.post.author) authorClasses.push("royt_author_op");
      const author = h(
        "a",
        {
          class: authorClasses.join(" "),
          href: "https://www.reddit.com/user/" + encodeURIComponent(comment.author),
          target: "_blank",
          rel: "noopener noreferrer",
          dataset: { username: comment.author },
        },
        comment.author
      );

      const score = h(
        "span",
        { class: "royt_comment_score" },
        util.formatNumber(comment.score) + (comment.score === 1 ? " point" : " points")
      );

      const time = h(
        "time",
        {
          class: "royt_comment_time" + (comment.edited ? " royt_edited" : ""),
          datetime: new Date(comment.created_utc * 1000).toISOString(),
          title:
            new Date(comment.created_utc * 1000).toLocaleString() +
            (comment.edited ? " \u00b7 edited " + new Date(comment.edited * 1000).toLocaleString() : ""),
        },
        util.formatRelativeTime(comment.created_utc) + (comment.edited ? " \u00b7 edited" : "")
      );

      const badges = [];
      if (comment.stickied) badges.push(h("span", { class: "royt_badge royt_badge_sticky" }, "stickied"));
      if (comment.distinguished === "moderator") badges.push(h("span", { class: "royt_badge royt_badge_mod" }, "MOD"));
      if (comment.distinguished === "admin") badges.push(h("span", { class: "royt_badge royt_badge_admin" }, "ADMIN"));
      if (comment.gilded > 0) badges.push(h("span", { class: "royt_badge royt_badge_gold", title: "gilded" }, "\u2605" + comment.gilded));

      const vote = this.renderVote(comment, "comment");
      const meta = h(
        "div",
        { class: "royt_comment_meta" },
        toggle,
        vote,
        author,
        comment.author_flair_text ? h("span", { class: "royt_flair" }, comment.author_flair_text) : null,
        ...badges,
        score,
        time
      );

      const body = h("div", { class: "royt_comment_body" });
      try {
        const renderer = root.SnuOwnd && root.SnuOwnd.getParser ? root.SnuOwnd.getParser() : null;
        const markup = renderer ? renderer.render(comment.body) : "";
        if (markup) {
          body.appendChild(util.sanitizeHTML(markup, document));
        } else {
          body.textContent = comment.body;
        }
      } catch (error) {
        console.warn("[RoYT] Markdown rendering failed; falling back to plain text.", error);
        body.textContent = comment.body;
      }
      if (comment.body === "[deleted]" || comment.body === "[removed]") {
        article.classList.add("royt_deleted");
      }
      if (comment.score < (this.app.prefs.commentScoreThreshold || 0)) {
        article.classList.add("royt_low_score");
      }

      const actions = h(
        "div",
        { class: "royt_comment_actions" },
        h(
          "a",
          {
            class: "royt_action_link",
            href: util.redditUrl(comment.permalink),
            target: "_blank",
            rel: "noopener noreferrer",
          },
          "permalink"
        ),
        h("button", { class: "royt_action_link", dataset: { action: "source", id: comment.name } }, "source"),
        state.signedIn
          ? h(
              "button",
              { class: "royt_action_link royt_save_comment", dataset: { action: "save", id: comment.name } },
              comment.saved ? "unsave" : "save"
            )
          : null,
        state.signedIn && !util.isPreserved(state.thread.post) && !comment.archived
          ? h("button", { class: "royt_action_link", dataset: { action: "reply", id: comment.name } }, "reply")
          : null,
        state.signedIn && comment.author === state.identity.name
          ? h("button", { class: "royt_action_link", dataset: { action: "edit", id: comment.name } }, "edit")
          : null,
        state.signedIn && comment.author === state.identity.name
          ? h("button", { class: "royt_action_link royt_danger", dataset: { action: "delete", id: comment.name } }, "delete")
          : null,
        state.signedIn && comment.author !== state.identity.name
          ? h("button", { class: "royt_action_link", dataset: { action: "report", id: comment.name } }, "report")
          : null
      );

      const sourceBox = h("pre", { class: "royt_source", hidden: true }, comment.body);

      const main = h("div", { class: "royt_comment_main" }, meta, body, sourceBox, actions);
      article.appendChild(main);

      if (comment.replies && comment.replies.length) {
        const replies = h("div", { class: "royt_replies" });
        for (const child of comment.replies) {
          if (child.kind === "more") replies.appendChild(this.renderMore(child, comment.name));
          else replies.appendChild(this.renderComment(child, depth + 1, true));
        }
        article.appendChild(replies);
      }
      return article;
    }

    renderVote(comment, kind) {
      const state = this.app.state;
      const archived = util.isPreserved(state.thread && state.thread.post) || Boolean(comment.archived);
      const canVote = state.signedIn && !archived;
      const score = h("span", { class: "royt_vote_score" }, util.formatNumber(comment.score));
      const up = h(
        "button",
        {
          class: "royt_vote royt_vote_up" + (comment.likes === true ? " royt_vote_active" : ""),
          dataset: { action: "vote", id: comment.name, direction: "1", kind: kind },
          title: !state.signedIn ? "Sign in to Reddit to vote" : archived ? "This thread is archived; voting is closed" : "Upvote",
          disabled: !canVote,
          attrs: { "aria-label": "Upvote" },
        },
        "\u25b2"
      );
      const down = h(
        "button",
        {
          class: "royt_vote royt_vote_down" + (comment.likes === false ? " royt_vote_active" : ""),
          dataset: { action: "vote", id: comment.name, direction: "-1", kind: kind },
          title: !state.signedIn ? "Sign in to Reddit to vote" : archived ? "This thread is archived; voting is closed" : "Downvote",
          disabled: !canVote,
          attrs: { "aria-label": "Downvote" },
        },
        "\u25bc"
      );
      return h("span", { class: "royt_vote_box" }, up, score, down);
    }

    renderMore(more, parentId) {
      const count = Number(more.count) || (more.children ? more.children.length : 0);
      return h(
        "div",
        { class: "royt_more", dataset: { moreId: more.id, parentId: parentId || "thread" } },
        h(
          "button",
          {
            class: "royt_button royt_load_more",
            dataset: { action: "load-more", id: more.id, parent: parentId || "thread" },
          },
          count > 0 ? "Load " + count + " more " + (count === 1 ? "reply" : "replies") : "Load more replies"
        )
      );
    }

    renderStatus() {
      const state = this.app.state;
      this.statusLine.replaceChildren();
      if (state.phase === "ready" && state.thread) {
        const bits = [];
        bits.push("Source: " + sourceLabel(state.thread.source));
        if (state.thread.totalComments) bits.push(state.thread.totalComments + " comments loaded");
        if (state.identity) bits.push("signed in as u/" + state.identity.name);
        else bits.push("signed out \u2014 read-only mirror");
        if (state.attempts && state.attempts.some((attempt) => !attempt.ok)) {
          bits.push("source attempts: " + formatAttempts(state.attempts));
        }
        this.statusLine.appendChild(h("span", {}, bits.join("  \u00b7  ")));
      } else if (state.phase === "loading-search" || state.phase === "loading-thread") {
        this.statusLine.appendChild(h("span", {}, "Contacting Reddit\u2026"));
      } else if (state.phase === "error") {
        this.statusLine.appendChild(h("span", {}, "Error " + (state.error ? state.error.code : "") + " \u2014 see details above."));
      } else if (state.phase === "empty") {
        this.statusLine.appendChild(h("span", {}, "No matching Reddit threads."));
      }
    }

    toast(message, type) {
      if (!this.root) return;
      let toast = this.root.querySelector(".royt_toast");
      if (!toast) {
        toast = h("div", { class: "royt_toast", attrs: { role: "alert" } });
        this.root.appendChild(toast);
      }
      toast.textContent = message;
      toast.dataset.type = type || "info";
      toast.classList.add("royt_toast_visible");
      if (this.toastTimer) clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => {
        toast.classList.remove("royt_toast_visible");
      }, 5000);
    }

    findCommentElement(id) {
      if (!this.root) return null;
      return this.root.querySelector('article.royt_comment[data-id="' + cssEscape(id) + '"]');
    }

    updateCommentScore(id, score, likes) {
      const comment = this.findCommentElement(id);
      if (!comment) return;
      comment.querySelector(".royt_comment_score").textContent = util.formatNumber(score) + (score === 1 ? " point" : " points");
      const up = comment.querySelector(".royt_vote_up");
      const down = comment.querySelector(".royt_vote_down");
      const voteScore = comment.querySelector(".royt_vote_score");
      if (voteScore) voteScore.textContent = util.formatNumber(score);
      if (up) up.classList.toggle("royt_vote_active", likes === true);
      if (down) down.classList.toggle("royt_vote_active", likes === false);
    }

    setSaveState(id, saved) {
      const comment = this.findCommentElement(id);
      if (!comment) return;
      const button = comment.querySelector(".royt_save_comment");
      if (button) button.textContent = saved ? "unsave" : "save";
      if (this.app.state.thread && this.app.state.thread.post.name === id) {
        const threadButton = this.root.querySelector(".royt_save_thread");
        if (threadButton) threadButton.textContent = saved ? "Unsave" : "Save";
      }
    }

    removeCommentElement(id) {
      const element = this.findCommentElement(id);
      if (element) element.remove();
      this.refreshCommentCount();
    }

    refreshCommentCount() {
      if (!this.root) return;
      this.root.dataset.roytComments = String(this.root.querySelectorAll("article.royt_comment").length);
    }

    refreshCounts() {
      if (!this.root) return;
      this.refreshCommentCount();
      const thread = this.app.state.thread;
      if (!thread) return;
      const footer = this.root.querySelector(".royt_footer_count");
      if (footer) footer.textContent = thread.totalComments + " comments loaded";
      const redditCount = this.root.querySelector(".royt_reddit_count");
      if (redditCount) {
        redditCount.textContent = util.formatNumber(thread.post.num_comments) + " comments on Reddit";
      }
      this.renderStatus();
    }

    appendReplies(parentId, comments) {
      let container;
      if (!parentId || parentId === "thread" || parentId === "royt") {
        container = this.root.querySelector(".royt_comments");
      } else {
        const parent = this.findCommentElement(parentId);
        container = parent ? parent.querySelector(":scope > .royt_replies") : null;
        if (parent && !container) {
          container = h("div", { class: "royt_replies" });
          parent.appendChild(container);
        }
      }
      if (!container) return;
      let depth = 0;
      if (parentId && parentId !== "thread" && parentId !== "royt") {
        const parent = this.findCommentElement(parentId);
        if (parent) depth = Number(parent.dataset.depth || 0) + 1;
      }
      for (const comment of comments) {
        container.appendChild(this.renderComment(comment, depth, depth > 0));
      }
      this.refreshCommentCount();
    }

    openCommentForm(options) {
      const config = options || {};
      const anchor =
        config.parentId && config.parentId !== "thread"
          ? this.findCommentElement(config.parentId)
          : this.root.querySelector(".royt_thread");
      if (!anchor) return;
      const existing = this.root.querySelector(".royt_comment_form");
      if (existing) existing.remove();

      const anchorPoint = anchor.querySelector(".royt_comment_actions") || anchor.querySelector(".royt_thread_actions_row") || anchor;
      const textarea = h("textarea", {
        class: "royt_textarea",
        rows: "4",
        maxlength: "10000",
        placeholder: "What are your thoughts?",
        attrs: { "aria-label": "Comment text" },
      });
      if (config.initialText) textarea.value = config.initialText;
      const preview = h("div", { class: "royt_comment_body royt_preview", hidden: true });
      const counter = h("span", { class: "royt_char_count" }, "0 / 10000");
      const submit = h("button", { class: "royt_button royt_button_primary", type: "submit" }, config.mode === "edit" ? "Save changes" : "Comment");
      const cancel = h("button", { class: "royt_button", type: "button", dataset: { action: "cancel-form" } }, "Cancel");

      textarea.addEventListener("input", () => {
        counter.textContent = textarea.value.length + " / 10000";
        if (!textarea.value.trim()) {
          preview.hidden = true;
          return;
        }
        try {
          const renderer = root.SnuOwnd && root.SnuOwnd.getParser ? root.SnuOwnd.getParser() : null;
          const markup = renderer ? renderer.render(textarea.value) : "";
          preview.replaceChildren(markup ? util.sanitizeHTML(markup, document) : document.createTextNode(textarea.value));
          preview.hidden = false;
        } catch (error) {
          preview.textContent = textarea.value;
          preview.hidden = false;
        }
      });

      const form = h(
        "form",
        {
          class: "royt_comment_form",
          dataset: {
            parent: config.parentId || "thread",
            thing: config.thingId || "",
            mode: config.mode || "reply",
          },
        },
        textarea,
        preview,
        h("div", { class: "royt_form_row" }, submit, cancel, counter)
      );

      anchorPoint.parentNode.insertBefore(form, anchorPoint.nextSibling);
      textarea.focus();
      form.scrollIntoView({ block: "nearest" });
    }

    closeCommentForm() {
      const form = this.root.querySelector(".royt_comment_form");
      if (form) form.remove();
    }

    openReportDialog(thingId, isThread) {
      if (this.reportOverlay) this.reportOverlay.remove();
      const reasons = [
        ["spam", "Spam"],
        ["vote_manipulation", "Vote manipulation"],
        ["personal_information", "Personal information"],
        ["sexualising_minors", "Sexualising minors"],
        ["breaking_reddit", "Breaking Reddit"],
        ["other", "Other"],
      ];
      const radios = reasons.map(([value, label], index) =>
        h(
          "label",
          { class: "royt_radio" },
          h("input", { type: "radio", name: "royt_report_reason", value: value, checked: index === 0 }),
          h("span", {}, label)
        )
      );
      const otherField = h("input", { type: "text", class: "royt_input", placeholder: "Optional details", maxlength: "200" });
      const overlay = h(
        "div",
        { class: "royt_overlay", attrs: { role: "dialog", "aria-modal": "true", "aria-label": "Report to Reddit" } },
        h(
          "form",
          { class: "royt_modal", dataset: { action: "report-submit", thing: thingId, thread: isThread ? "true" : "false" } },
          h("h3", {}, "Report to Reddit"),
          h("p", { class: "royt_modal_hint" }, "Reports are sent to the moderators of the subreddit."),
          h("div", { class: "royt_radios" }, radios),
          otherField,
          h(
            "div",
            { class: "royt_actions" },
            h("button", { class: "royt_button royt_button_primary", type: "submit" }, "Submit report"),
            h("button", { class: "royt_button", type: "button", dataset: { action: "close-report" } }, "Cancel")
          )
        )
      );
      this.root.appendChild(overlay);
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) overlay.remove();
        this.reportOverlay = overlay;
      });
      this.reportOverlay = overlay;
      const firstRadio = overlay.querySelector("input[type=radio]");
      if (firstRadio) {
        firstRadio.checked = true;
        firstRadio.focus();
      }
    }

    closeReportDialog() {
      if (this.reportOverlay) {
        this.reportOverlay.remove();
        this.reportOverlay = null;
      }
    }

    showDiagnostics(entries) {
      const state = this.app.state;
      if (!state.showDiagnostics) return;
      const existing = this.root.querySelector(".royt_diagnostics");
      if (existing) existing.remove();
      if (!entries || !entries.length) return;
      const list = h(
        "div",
        { class: "royt_diagnostics" },
        h("h4", {}, "Recent RoYT requests"),
        h(
          "ul",
          {},
          entries.slice(0, 12).map((entry) =>
            h(
              "li",
              {},
              new Date(entry.at || Date.now()).toLocaleTimeString() +
                " \u00b7 " +
                (entry.kind || "http") +
                " \u00b7 " +
                (entry.status || (entry.ok ? "ok" : "error")) +
                " \u00b7 " +
                (entry.ms || 0) +
                "ms"
            )
          )
        )
      );
      this.root.appendChild(list);
    }

    onClick(event) {
      const trigger = event.target.closest("[data-action]");
      if (!trigger || !this.root.contains(trigger)) return;
      /* Forms, selects and inputs own their change/submit events.  Without
         this guard a click on a submit button also bubbles to the enclosing
         form's data-action, producing duplicate requests (and empty report
         reasons). */
      if (["FORM", "SELECT", "INPUT", "TEXTAREA"].includes(trigger.tagName)) return;
      const action = trigger.dataset.action;
      if (trigger.tagName === "A") event.preventDefault();
      if (action === "toggle-comment") {
        event.preventDefault();
        const article = trigger.closest("article.royt_comment");
        if (article) {
          const collapsed = article.classList.toggle("royt_collapsed");
          trigger.textContent = collapsed ? "+" : "\u2212";
          trigger.setAttribute("aria-expanded", collapsed ? "false" : "true");
        }
        return;
      }
      if (action === "source") {
        event.preventDefault();
        const comment = trigger.closest("article.royt_comment");
        const source = comment && comment.querySelector(".royt_source");
        if (source) source.hidden = !source.hidden;
        return;
      }
      if (action === "cancel-form") {
        event.preventDefault();
        this.closeCommentForm();
        return;
      }
      if (action === "close-report") {
        event.preventDefault();
        this.closeReportDialog();
        return;
      }
      if (action === "load-more") {
        event.preventDefault();
        this.app.action("load-more", trigger.dataset, trigger);
        return;
      }
      this.app.action(action, trigger.dataset, trigger, event);
    }

    onChange(event) {
      const trigger = event.target.closest("[data-action]");
      if (!trigger || !this.root.contains(trigger)) return;
      this.app.action(trigger.dataset.action, trigger.dataset, trigger, event);
    }

    onSubmit(event) {
      if (!event.target.matches("form")) return;
      event.preventDefault();

      if (event.target.dataset.action === "report-submit") {
        const selected = event.target.querySelector("input[type=radio]:checked");
        const other = event.target.querySelector("input[type=text]");
        this.app.action("report-submit", {
          thing: event.target.dataset.thing,
          isThread: event.target.dataset.thread === "true",
          reason: selected ? selected.value : "other",
          otherReason: other ? other.value : "",
        });
        return;
      }

      if (event.target.classList.contains("royt_comment_form")) {
        const form = event.target;
        const textarea = form.querySelector("textarea");
        const text = textarea ? textarea.value.trim() : "";
        if (!text) {
          this.toast("Write a comment first.", "error");
          return;
        }
        this.app.action("submit-comment", {
          parentId: form.dataset.parent,
          thingId: form.dataset.thing,
          mode: form.dataset.mode,
          text: text,
          form: form,
        });
      }
    }

    onKeydown(event) {
      if (event.key === "Escape") {
        if (this.reportOverlay) {
          this.closeReportDialog();
        } else {
          this.closeCommentForm();
        }
      }
    }
  }

  function l(subreddit) {
    return "r/" + subreddit;
  }

  function capitalize(value) {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  function formatAttempts(attempts) {
    return attempts
      .map((attempt) => (attempt.ok ? "" : "") + attempt.source + (attempt.ok ? " \u2713" : " \u2717"))
      .join(", ");
  }

  function sourceLabel(source) {
    switch (source) {
      case "reddit":
        return "Reddit";
      case "reddit-search":
        return "Reddit search";
      case "arctic":
        return "Arctic Shift mirror";
      case "pullpush":
        return "PullPush mirror";
      case "ueddit":
        return "ueddit mirror";
      default:
        return source || "unknown";
    }
  }

  function titleForError(error) {
    switch (error.code) {
      case "BLOCKED":
        return "Reddit blocked the request";
      case "RATE_LIMIT":
        return "Reddit is rate limiting RoYT";
      case "NETWORK":
      case "TIMEOUT":
        return "Could not reach Reddit";
      case "AUTH":
        return "Reddit needs you to sign in";
      case "NOT_FOUND":
        return "Thread not found";
      case "EMPTY":
        return "No comments available";
      default:
        return "Reddit comments could not be loaded";
    }
  }

  function cssEscape(value) {
    if (root.CSS && typeof root.CSS.escape === "function") return root.CSS.escape(value);
    return String(value).replace(/["\\]/g, "\\$&");
  }

  UI.SORT_TYPES = SORT_TYPES;
  UI.sourceLabel = sourceLabel;
  RoYT.UI = UI;
})(typeof globalThis !== "undefined" ? globalThis : this);
