import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const version = JSON.parse(fs.readFileSync("manifest.json", "utf8")).version;
const dist = path.join(root, "dist");

const ITEMS = [
  "background.js",
  "royt",
  "options",
  "icons",
  "_locales",
  "LICENSE.md",
  "PRIVACY.md",
];

function copyTarget(target) {
  const destination = path.join(dist, target);
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  for (const item of ITEMS) {
    const source = path.join(root, item);
    if (!fs.existsSync(source)) continue;
    fs.cpSync(source, path.join(destination, item), { recursive: true });
  }
  fs.copyFileSync(
    path.join(root, target === "firefox" ? "manifest.firefox.json" : "manifest.json"),
    path.join(destination, "manifest.json")
  );
  return destination;
}

function zipDirectory(directory, zipPath) {
  fs.rmSync(zipPath, { force: true });
  execFileSync("zip", ["-r", "-X", "-q", zipPath, "."], { cwd: directory });
  const buffer = fs.readFileSync(zipPath);
  return {
    file: path.relative(root, zipPath),
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
  };
}

fs.mkdirSync(dist, { recursive: true });
const chromeDir = copyTarget("chrome");
const firefoxDir = copyTarget("firefox");
const chromeZip = zipDirectory(chromeDir, path.join(dist, `royt-reloaded-chrome-${version}.zip`));
const firefoxZip = zipDirectory(firefoxDir, path.join(dist, `royt-reloaded-firefox-${version}.zip`));

const report = [
  `RoYT ${version} build (${new Date().toISOString()})`,
  `package: ${pkg.name}`,
  "",
  "Chrome/Chromium: " + chromeZip.file,
  "  bytes: " + chromeZip.bytes,
  "  sha256: " + chromeZip.sha256,
  "",
  "Firefox: " + firefoxZip.file,
  "  bytes: " + firefoxZip.bytes,
  "  sha256: " + firefoxZip.sha256,
  "",
  "Chrome files:",
  execFileSync("unzip", ["-l", chromeZip.file], { encoding: "utf8" }),
  "Firefox files:",
  execFileSync("unzip", ["-l", firefoxZip.file], { encoding: "utf8" }),
].join("\n");

fs.mkdirSync("evidence", { recursive: true });
fs.writeFileSync("evidence/build.txt", report);
console.log(report);
