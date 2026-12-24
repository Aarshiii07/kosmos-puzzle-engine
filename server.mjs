import {execFile} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const run = promisify(execFile);
const blender = process.env.KOSMOS_BLENDER || '/Applications/Blender.app/Contents/MacOS/Blender';
const engine = fileURLToPath(new URL('./engine.py', import.meta.url));
const downloads = new Map();
const port = Number(process.env.KOSMOS_PORT || 4173);
const assets = {'/':'index.html', '/app.js':'app.js', '/style.css':'style.css'};
for (const name of ['worker.js', 'cut.mjs', 'mechanics.mjs']) assets['/' + name] = name;
const types = {wasm:'application/wasm', mjs:'text/javascript','html':'text/html', 'js':'text/javascript', 'css':'text/css'};
let busy = false;

createServer(async (req, res) => {
  const send = (status, type, data) => {
    res.writeHead(status, {'Content-Type': type, 'X-Content-Type-Options': 'nosniff'});
    res.end(data);
  };
  const error = (status, message) => send(status, 'application/json', JSON.stringify({error: message}));
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && /^\/vendor\/[a-zA-Z0-9.-]+\.(js|wasm|LICENSE)$/.test(url.pathname)) {
    try {
      const data = await readFile(new URL('./public' + url.pathname, import.meta.url));
      return send(200, types[url.pathname.split('.').pop()] || 'text/plain', data);
    } catch {
      return error(404, 'Asset unavailable.');
    }
  }
  if (req.method === 'GET' && Object.hasOwn(assets, url.pathname)) {
    const file = assets[url.pathname];
    return send(200, types[file.split('.').pop()], await readFile(new URL('./public/' + file, import.meta.url)));
  }
  if (req.method === 'GET' && url.pathname.startsWith('/download/')) {
    const zip = downloads.get(url.pathname);
    if (!zip) return error(404, 'Generate pieces again to refresh your download.');
    res.setHeader('Content-Disposition', 'attachment; filename="kosmos-pieces.zip"');
    return send(200, 'application/zip', zip);
  }
  if (req.method !== 'POST' || url.pathname !== '/generate') return error(404, 'Page unavailable.');
  if (busy) return error(409, 'A model is already processing.');
  const mode = url.searchParams.get('mode');
  const count = Number(url.searchParams.get('count'));
  const seed = Number(url.searchParams.get('seed'));
  const height = Number(url.searchParams.get('height'));
  const ext = url.searchParams.get('ext');
  if (!['grid','layered','voronoi'].includes(mode) || !['demo','stl','obj','glb'].includes(ext) ||
      !Number.isInteger(count) || count < 2 || count > 32 ||
      !Number.isSafeInteger(seed) || seed < 0 || seed > 2147483647 ||
      !Number.isFinite(height) || height < 10 || height > 500) return error(400, 'Check the generation settings.');

  busy = true;
  let folder;
  try {
    const limit = 20 * 1024 * 1024;
    if (Number(req.headers['content-length']) > limit) {
      req.resume();
      return error(413, 'Model files must be 20 MB or smaller.');
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({destroyOnReturn: false})) {
      size += chunk.length;
      if (size > limit) {
        req.resume();
        return error(413, 'Model files must be 20 MB or smaller.');
      }
      chunks.push(chunk);
    }
    if (!size && ext !== 'demo') return error(400, 'The selected file is empty.');
    folder = await mkdtemp(join(tmpdir(), 'kosmos-'));
    const input = join(folder, 'source.' + ext);
    if (ext !== 'demo') await writeFile(input, Buffer.concat(chunks));
    await run(blender, ['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',engine,
      '--',folder,input,mode,String(count),String(seed),String(height)], {timeout: 120000, maxBuffer: 1024*1024});
    const result = JSON.parse(await readFile(join(folder, 'result.json')));
    if (result.error) return error(422, result.error);
    result.download = '/download/' + crypto.randomUUID();
    const zip = await readFile(join(folder, 'pieces.zip'));
    downloads.set(result.download, zip);
    if (downloads.size > 5) downloads.delete(downloads.keys().next().value);
    send(200, 'application/json', JSON.stringify(result));
  } catch (err) {
    console.error(err.message);
    error(500, err.code === 'ENOENT' ? 'Blender could not be found. Check KOSMOS_BLENDER.' :
      err.killed ? 'Generation timed out. Try a simpler mesh or fewer pieces.' :
      'Blender could not process this model.');
  } finally {
    busy = false;
    if (folder) await rm(folder, {recursive: true, force: true});
  }
}).listen(port, '127.0.0.1', () => console.log(`Kosmos Puzzle Engine · http://127.0.0.1:${port}`));
