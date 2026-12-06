/*
 * Reproduces several defects in the original 2.4.5 content script.
 * The unmodified script is kept in legacy/original/script.js.
 */
import fs from "node:fs";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  runScripts: "outside-only",
});
dom.window.browser = {
  extension: { getURL: (path) => "moz-extension://test-id/" + path },
  storage: { sync: { get: () => Promise.resolve({}) } },
  i18n: { getMessage: () => "" },
  runtime: { getManifest: () => ({ version: "2.4.5" }) },
};
dom.window.requestAnimationFrame = () => 0;
const legacyCode = fs.readFileSync("legacy/original/script.js", "utf8") + "\n;window.RoYT_LEGACY = RoYT;";
dom.window.eval(legacyCode);
const RoYT = dom.window.RoYT_LEGACY;

const findings = [];
function record(name, value) {
  findings.push({ name, value });
}

const dirty = RoYT.Utilities.parseHTML(
  '<p>hello</p><script>window.__legacy_pwned = 1;</script><iframe src="https://evil.example"></iframe><style>body{display:none}</style>'
);
record("parseHTML output", dirty.innerHTML);
record("script survived parseHTML", dirty.querySelector("script") !== null);
record("iframe survived parseHTML", dirty.querySelector("iframe") !== null);
record("style survived parseHTML", dirty.querySelector("style") !== null);
record("typeof Utilities.isVideoPage", typeof RoYT.Utilities.isVideoPage);
record("bare isVideoPage is truthy", Boolean(RoYT.Utilities.isVideoPage));
record("resource path for redditbroken.svg", RoYT.Application.getExtensionRessourcePath("redditbroken.svg"));
record("typeof Preferences.getString", typeof RoYT.Preferences.getString);
record("typeof Application.commentSection", typeof RoYT.Application.commentSection);

const manifest = JSON.parse(fs.readFileSync("legacy/original/manifest.json", "utf8"));
record("manifest_version", manifest.manifest_version);
record("permissions", JSON.stringify(manifest.permissions));
record("content script matches", JSON.stringify(manifest.content_scripts[0].matches));

const text = findings.map((finding) => finding.name + ": " + String(finding.value)).join("\n");
fs.mkdirSync("evidence", { recursive: true });
fs.writeFileSync("evidence/legacy-bugs.txt", text + "\n");
console.log(text);

const failedAsExpected =
  dirty.querySelector("script") !== null &&
  dirty.querySelector("iframe") !== null &&
  typeof RoYT.Utilities.isVideoPage === "function" &&
  Boolean(RoYT.Utilities.isVideoPage) === true &&
  typeof RoYT.Preferences.getString === "undefined";

if (!failedAsExpected) {
  console.error("\nLegacy behaviour changed: the expected defects were not reproduced.");
  process.exit(1);
}
