import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(webDir, '../..');

await build({
  entryPoints: [path.join(webDir, 'server/entry.ts')],
  outfile: path.join(webDir, 'dist-server/server.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: false,
  minify: false,
  alias: {
    '@focusreels/core': path.join(repoRoot, 'packages/core/src/index.ts')
  },
  banner: {
    js: "import { createRequire as __frCreateRequire } from 'node:module'; const require = __frCreateRequire(import.meta.url);"
  }
});
