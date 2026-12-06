"use strict";

const DEFAULTS = {
  hiddenPostScoreThreshold: -1,
  hiddenCommentScoreThreshold: -1,
  defaultDisplayAction: "royt",
  threadSortType: "confidence",
  showDiagnostics: true,
  preferMirror: false,
  excludedSubredditsSelectedByUser: [],
};

let excludedSubreddits = [];

function $(id) {
  return document.getElementById(id);
}

function getStorage() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(null, (value) => {
      if (chrome.runtime.lastError) {
        console.warn("storage.get failed:", chrome.runtime.lastError.message);
        resolve({});
      } else {
        resolve(value || {});
      }
    });
  });
}

function setStorage(value) {
  return new Promise((resolve, reject) => {
    chrome.storage.sync.set(value, () => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve();
    });
  });
}

function clearStorage() {
  return new Promise((resolve) => {
    chrome.storage.sync.clear(() => resolve());
  });
}

function status(message, type) {
  const node = $("status");
  node.textContent = message || "";
  node.className = type || "";
  if (message) {
    clearTimeout(status.timer);
    status.timer = setTimeout(() => {
      node.textContent = "";
      node.className = "";
    }, 4000);
  }
}

function renderExcluded() {
  const list = $("excludedSubreddits");
  list.replaceChildren();
  for (const subreddit of excludedSubreddits) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = "r/" + subreddit;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.title = "Remove";
    remove.setAttribute("aria-label", "Remove r/" + subreddit);
    remove.textContent = "\u00d7";
    remove.addEventListener("click", () => {
      excludedSubreddits = excludedSubreddits.filter((entry) => entry !== subreddit);
      renderExcluded();
    });
    item.append(label, remove);
    list.appendChild(item);
  }
}

function addExcludedSubreddit() {
  const input = $("addSubredditsForExclusion");
  let value = input.value.trim().toLowerCase().replace(/^r\//, "");
  if (!value) {
    status("Enter a subreddit name first.", "error");
    return;
  }
  if (!/^[a-z0-9_+]{2,24}$/.test(value)) {
    status("That is not a valid subreddit name.", "error");
    return;
  }
  if (excludedSubreddits.includes(value)) {
    status("r/" + value + " is already excluded.", "error");
    input.value = "";
    return;
  }
  excludedSubreddits.push(value);
  input.value = "";
  renderExcluded();
  status("Added r/" + value + ". Save settings to keep it.", "success");
}

async function restore() {
  const result = await getStorage();
  $("hiddenPostScoreThreshold").value =
    Number.isFinite(Number(result.hiddenPostScoreThreshold)) ? Number(result.hiddenPostScoreThreshold) : -1;
  $("hiddenCommentScoreThreshold").value =
    Number.isFinite(Number(result.hiddenCommentScoreThreshold)) ? Number(result.hiddenCommentScoreThreshold) : -1;
  $("defaultDisplayAction").value = result.defaultDisplayAction === "gplus" ? "gplus" : "royt";
  $("threadSortType").value = ["confidence", "top", "new", "controversial", "old", "qa"].includes(result.threadSortType)
    ? result.threadSortType
    : "confidence";
  $("showDiagnostics").checked = result.showDiagnostics !== false;
  $("preferMirror").checked = result.preferMirror === true;

  excludedSubreddits = Array.isArray(result.excludedSubredditsSelectedByUser)
    ? result.excludedSubredditsSelectedByUser
        .map((value) => String(value).toLowerCase().replace(/^r\//, ""))
        .filter((value) => /^[a-z0-9_+]{2,24}$/.test(value))
    : [];
  renderExcluded();

  const manifest = chrome.runtime.getManifest();
  $("version").textContent = manifest.version;
}

async function save(event) {
  event.preventDefault();
  const postThreshold = Number($("hiddenPostScoreThreshold").value);
  const commentThreshold = Number($("hiddenCommentScoreThreshold").value);
  if (!Number.isFinite(postThreshold) || postThreshold < -1) {
    status("Post score threshold must be -1 or greater.", "error");
    return;
  }
  if (!Number.isFinite(commentThreshold) || commentThreshold < -1) {
    status("Comment score threshold must be -1 or greater.", "error");
    return;
  }
  try {
    await setStorage({
      hiddenPostScoreThreshold: Math.floor(postThreshold),
      hiddenCommentScoreThreshold: Math.floor(commentThreshold),
      defaultDisplayAction: $("defaultDisplayAction").value,
      threadSortType: $("threadSortType").value,
      showDiagnostics: $("showDiagnostics").checked,
      preferMirror: $("preferMirror").checked,
      excludedSubredditsSelectedByUser: excludedSubreddits,
    });
    status("Settings saved.", "success");
  } catch (error) {
    status("Could not save settings: " + error.message, "error");
  }
}

async function reset() {
  if (!window.confirm("Reset all RoYT settings to their defaults?")) return;
  await clearStorage();
  await restore();
  status("Settings reset.", "success");
}

async function clearCache() {
  try {
    chrome.runtime.sendMessage({ type: "royt:clear-cache" }, (response) => {
      if (chrome.runtime.lastError) {
        status("Could not clear cache: " + chrome.runtime.lastError.message, "error");
      } else if (response && response.ok) {
        status("Cleared " + response.cleared + " cached responses.", "success");
      } else {
        status("Cache clear failed.", "error");
      }
    });
  } catch (error) {
    status("Could not clear cache: " + error.message, "error");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  restore().catch((error) => status("Could not load settings: " + error.message, "error"));
  $("options").addEventListener("submit", save);
  $("addSubredditToList").addEventListener("click", addExcludedSubreddit);
  $("addSubredditsForExclusion").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      addExcludedSubreddit();
    }
  });
  $("reset").addEventListener("click", reset);
  $("clearCache").addEventListener("click", clearCache);
});
