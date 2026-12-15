// Builds dist/final-third.html: the whole vs-CPU game in one file, with no server needed.
// Double-click it, put it on any static host, or attach it to a message. Online play still
// needs `npm start`, so the online button explains that in this build.
//
//   npm run build
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'final-third.html');

const js = await build({
  entryPoints: [path.join(root, 'public/js/main.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  target: 'es2020',
  write: false,
  legalComments: 'none',
  plugins: [{
    // The browser loads /js/main.js and resolves ../shared/* to the server's /shared/ route,
    // which is the top-level shared/ folder on disk.
    name: 'shared-route',
    setup(b) {
      b.onResolve({ filter: /^\.\.\/shared\// }, (args) => (
        path.dirname(args.importer) === path.join(root, 'public/js')
          ? { path: path.join(root, args.path.slice(3)) } : undefined));
    },
  }],
});
const css = await readFile(path.join(root, 'public/css/style.css'), 'utf8');
let html = await readFile(path.join(root, 'public/index.html'), 'utf8');

const code = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const swap = (from, to) => {
  if (!html.includes(from)) throw new Error(`build: expected to find ${from} in index.html`);
  html = html.replace(from, () => to);
};
swap('<link rel="stylesheet" href="css/style.css">', `<style>\n${css}</style>`);
swap('<script type="module" src="js/main.js"></script>', `<script>window.FT_STANDALONE = true;</script>\n<script>\n${code}</script>`);

await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, html);
console.log(`wrote ${path.relative(root, out)} (${(Buffer.byteLength(html) / 1024).toFixed(0)} KB)`);
