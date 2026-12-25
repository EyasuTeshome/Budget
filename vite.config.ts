import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Injects the exact list of Vite-emitted production assets into dist/sw.js
 * so the service worker precaches every JS/CSS/icon/manifest file with zero
 * broken cache entries during offline reload.
 */
function injectServiceWorkerPrecache(): Plugin {
  return {
    name: 'layover-sw-precache',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const collected: string[] = ['./', './index.html', './manifest.webmanifest'];

      const walk = (dir: string, relBase = '') => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            walk(full, rel);
          } else if (
            entry.name !== 'sw.js' &&
            !entry.name.endsWith('.map') &&
            entry.name !== 'index.html' &&
            entry.name !== 'manifest.webmanifest'
          ) {
            collected.push(`./${rel}`);
          }
        }
      };

      walk(distDir);

      const unique = Array.from(new Set(collected)).sort();
      const swSource = fs.readFileSync(swPath, 'utf8');
      const replaced = swSource.replace(
        /\/\*__PRECACHE_START__\*\/[\s\S]*?\/\*__PRECACHE_END__\*\//,
        `/*__PRECACHE_START__*/\n${unique.map((u) => `  '${u}',`).join('\n')}\n  /*__PRECACHE_END__*/`
      );
      fs.writeFileSync(swPath, replaced, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: 'public',
  plugins: [injectServiceWorkerPrecache()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
  },
});
