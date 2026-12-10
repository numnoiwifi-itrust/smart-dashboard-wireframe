// Builds dist/smart-toll-mockup.html: ONE self-contained file (CSS + all ES modules inlined).
// Opens from file://, any static host, or Android WebView (loadDataWithBaseURL / assets) — no server,
// no network, zero dependencies. Modules are loaded at runtime via blob: URLs in dependency order.
// Usage: node ui-mockup/build-standalone.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const SPEC = /(\bfrom\s*|^\s*import\s*)(['"])(\.{1,2}\/[^'"]+)\2/gm;

const modules = new Map(); // abs path -> { id, deps:[abs], code }
async function collect(abs) {
  if (modules.has(abs)) return;
  const src = await readFile(abs, 'utf8');
  const entry = { id: relative(root, abs).replaceAll('\\', '/'), deps: [], code: '' };
  modules.set(abs, entry);
  const deps = [];
  entry.code = src.replace(SPEC, (m, pre, q, spec) => {
    const dep = resolve(dirname(abs), spec);
    deps.push(dep);
    return `${pre}${q}__ST_MOD__${relative(root, dep).replaceAll('\\', '/')}__${q}`;
  });
  entry.deps = [...new Set(deps)].map((d) => relative(root, d).replaceAll('\\', '/'));
  for (const d of deps) await collect(d);
}

const entryAbs = resolve(here, 'app.js');
await collect(entryAbs);
const html = await readFile(resolve(here, 'index.html'), 'utf8');
const css = await readFile(resolve(here, 'styles.css'), 'utf8');
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));

// Inline the official logo files (window.SMART_TOLL_LOGOS is read by logos.js).
const LOGOS = { easypass: ['easy-pass.svg', 'image/svg+xml'], mpass: ['m-pass.png', 'image/png'], mflow: ['m-flow.svg', 'image/svg+xml'] };
const logoMap = {};
for (const [id, [f, mime]] of Object.entries(LOGOS)) logoMap[id] = `data:${mime};base64,${(await readFile(resolve(here, 'assets', 'logos', f))).toString('base64')}`;
const logoScript = `<script>window.SMART_TOLL_LOGOS=${JSON.stringify(logoMap)};</script>`;

const payload = Object.fromEntries([...modules.values()].map((m) => [m.id, { deps: m.deps, code: m.code }]));
const json = JSON.stringify(payload).replace(/</g, '\\u003c');
const loader = `
<script id="st-modules" type="application/json">${json}</script>
<script>
(function(){
  var mods = JSON.parse(document.getElementById('st-modules').textContent), urls = {};
  function load(id, stack){
    if (urls[id]) return urls[id];
    if (stack.indexOf(id) >= 0) throw new Error('Circular import: ' + stack.concat(id).join(' -> '));
    var m = mods[id];
    m.deps.forEach(function(d){ load(d, stack.concat(id)); });
    var code = m.code.replace(/__ST_MOD__([^'"]+?)__/g, function(_, dep){ return urls[dep]; });
    return (urls[id] = URL.createObjectURL(new Blob([code + '\\n//# sourceURL=smart-toll/' + id], { type: 'text/javascript' })));
  }
  var s = document.createElement('script');
  s.type = 'module';
  s.src = load('${relative(root, entryAbs).replaceAll('\\', '/')}', []);
  document.body.appendChild(s);
})();
</script>`;

const out = html
  .replace('<link rel="stylesheet" href="./styles.css">', () => `<style>\n${css}\n</style>`)
  .replace('<script type="module" src="./app.js"></script>', () => `<!-- Smart Toll UI Mockup standalone build · engine ${pkg.version} · ${modules.size} modules · ALL DATA SIMULATED -->${logoScript}${loader}`);
if (out.includes('./app.js') || out.includes('./styles.css')) throw new Error('template replacement failed');
await mkdir(resolve(here, 'dist'), { recursive: true });
const target = resolve(here, 'dist', 'smart-toll-mockup.html');
await writeFile(target, out);
console.log(`built ${relative(process.cwd(), target)} — ${modules.size} modules, ${(out.length / 1024).toFixed(1)} KB`);
