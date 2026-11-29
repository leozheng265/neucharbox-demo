// Regenerates the edge kit's glTF files: node tools/export-glb.mjs <output folder>
// Serves this repo on a free localhost port, opens tools/export-glb.html?post in a headless Chrome or Edge (CHROME=<path>
// to choose the browser), writes each .glb the page posts back into the folder, prints a summary and exits non-zero
// if any file failed. Nothing else is written; the browser runs with a throwaway profile. Typically:
//   node tools/export-glb.mjs ../../Senparc.Xncf.NeuCharBoxLive/docs/edge-kit-models
import http from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'edge-kit-models'));
const TIMEOUT_MS = 180000;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const BROWSERS = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);

const browser = BROWSERS.find((b) => existsSync(b));
if (!browser) { console.error('No Chrome or Edge found: set CHROME to its path.'); process.exit(2); }
await mkdir(OUT, { recursive: true });

let finish;
const finished = new Promise((r) => { finish = r; });
const body = (req) => new Promise((res, rej) => { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => res(Buffer.concat(parts))); req.on('error', rej); });
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST' && url.pathname.startsWith('/__export/')) {
      const name = path.basename(decodeURIComponent(url.pathname.slice('/__export/'.length)));
      if (!/^[\w.-]+\.glb$/.test(name)) { res.writeHead(400).end(); return; }
      await writeFile(path.join(OUT, name), await body(req)); res.writeHead(204).end(); return;
    }
    if (req.method === 'POST' && url.pathname === '/__export-done') { const r = JSON.parse(String(await body(req))); res.writeHead(204).end(); finish(r); return; }
    const file = path.resolve(ROOT, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const profile = await mkdtemp(path.join(tmpdir(), 'ncb-export-'));
const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
  `http://127.0.0.1:${port}/tools/export-glb.html?post`], { stdio: 'ignore' });
const timer = setTimeout(() => finish({ done: [], failed: [`timed out after ${TIMEOUT_MS / 1000} s`] }), TIMEOUT_MS);
const result = await finished;
clearTimeout(timer); child.kill(); server.close();
await new Promise((r) => setTimeout(r, 500)); await rm(profile, { recursive: true, force: true }).catch(() => {});

let total = 0;
for (const f of result.done) { total += f.bytes; console.log(`${f.file.padEnd(24)} ${(f.bytes / 1024).toFixed(0).padStart(6)} KB  ${String(f.meshes).padStart(4)} meshes  ${String(f.triangles).padStart(7)} tris  ${f.size.join(' × ')} m`); }
console.log(`${result.done.length} files, ${(total / 1048576).toFixed(2)} MB → ${OUT}`);
for (const f of result.failed) console.error(`FAILED ${f}`);
process.exit(result.failed.length ? 1 : 0);
