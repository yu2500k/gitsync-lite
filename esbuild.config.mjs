import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const vaultRoot = path.resolve(dir, '..');
const vaultPluginDir = path.join(vaultRoot, '.obsidian', 'plugins', 'gitsync-lite');
const hasVault = fs.existsSync(path.join(vaultRoot, '.obsidian'));
const distDir = path.join(dir, 'dist');
const assets = ['manifest.json', 'styles.css'];
const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/**
 * Writes build artifacts to:
 * - the repository root (main.js/manifest.json/styles.css) — used for releases
 * - the parent vault's plugin folder, when this repo lives inside a vault
 * - ./dist (convenience copies)
 */
const publishArtifacts = {
  name: 'publish-artifacts',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length > 0) return;

      fs.mkdirSync(distDir, { recursive: true });
      for (const file of [...assets, 'main.js']) {
        fs.copyFileSync(path.join(dir, file), path.join(distDir, file));
      }

      if (hasVault) {
        fs.mkdirSync(vaultPluginDir, { recursive: true });
        for (const file of [...assets, 'main.js']) {
          fs.copyFileSync(path.join(dir, file), path.join(vaultPluginDir, file));
        }
      }
    });
  },
};

const context = await esbuild.context({
  entryPoints: [path.join(dir, 'src/main.ts')],
  outfile: path.join(dir, 'main.js'),
  bundle: true,
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*'],
  format: 'cjs',
  target: 'es2018',
  platform: 'browser',
  logLevel: 'info',
  sourcemap: production ? false : 'inline',
  minify: production,
  treeShaking: true,
  plugins: [publishArtifacts],
});

if (watch) {
  await context.watch();
  console.log('watching for changes...');
} else {
  await context.rebuild();
  await context.dispose();
  console.log(`built -> ${path.join(dir, 'main.js')}`);
  if (hasVault) console.log(`installed -> ${vaultPluginDir}`);
  console.log(`publishable files -> ${distDir}`);
}
