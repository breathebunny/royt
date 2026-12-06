import fs from 'node:fs';
import path from 'node:path';

/**
 * The production manifests intentionally do not request localhost.  The mock
 * E2E suite needs that permission to reach its local Reddit server, so it runs
 * against a temporary copy with the test-only host permissions added.  The
 * files themselves are identical to the shipped build.
 */
export function buildTestExtension(sourceDir = process.env.ROYT_EXT_SOURCE || '.') {
  const source = path.resolve(sourceDir);
  const destination = '/tmp/royt-test-extension';
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });

  for (const item of ['background.js', 'royt', 'options', 'icons', '_locales']) {
    const from = path.join(source, item);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(destination, item), { recursive: true });
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'));
  const extra = ['http://127.0.0.1/*', 'http://localhost/*'];
  manifest.host_permissions = Array.from(new Set([...(manifest.host_permissions || []), ...extra]));
  fs.writeFileSync(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return destination;
}
