// MC2Web dedicated multiplayer server.
//
// Serves the built frontend from dist/, exposes a small JSON API for the server
// browser (/api/servers, /api/status) and hosts persistent shared worlds over
// WebSocket (/ws?name=...&world=...). World state is stored as sparse block
// diffs + container data under data/worlds/<id>.json.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from '../shared/simulation.js';
import { SharedWorld } from '../shared/world.js';
import { GAME_VERSION, PROTOCOL_VERSION } from '../shared/constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const DIFFICULTIES = ['peaceful', 'easy', 'normal', 'hard'];

export const DEFAULT_WORLDS = [
  {
    id: 'survival',
    name: 'Survival 1.0',
    motd: 'Classic survival — mine, craft and survive the night!',
    seed: '1210',
    gameMode: 'survival',
    difficulty: 'normal',
    maxPlayers: 12,
    builtin: true,
  },
  {
    id: 'creative',
    name: 'Creative Playground',
    motd: 'Unlimited blocks, peaceful mobs and nonstop building.',
    seed: '2026',
    gameMode: 'creative',
    difficulty: 'peaceful',
    maxPlayers: 12,
    builtin: true,
  },
  {
    id: 'peaceful',
    name: 'Peaceful Valley',
    motd: 'A calm survival world with no hostile mobs.',
    seed: '404',
    gameMode: 'survival',
    difficulty: 'peaceful',
    maxPlayers: 12,
    builtin: true,
  },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function cleanText(value, maxLen) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function readJsonBody(req, limit = 32768) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let size = 0;
    const chunks = [];
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.status = status;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        fail(413, 'Request body is too large.');
        try { req.destroy(); } catch { /* ignore */ }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('Expected a JSON object.');
          err.status = 400;
          return reject(err);
        }
        resolve(parsed);
      } catch {
        const err = new Error('Invalid JSON body.');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      err.status = 400;
      reject(err);
    });
  });
}

function normalizeDescriptor(raw, fallbackId) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || fallbackId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  if (!id) return null;
  const gameMode = raw.gameMode === 'creative' ? 'creative' : 'survival';
  let difficulty = DIFFICULTIES.includes(raw.difficulty) ? raw.difficulty : 'normal';
  const name = cleanText(raw.name, 40) || 'Server';
  const motd = cleanText(raw.motd, 120);
  let seed = raw.seed == null ? '' : String(raw.seed).trim().slice(0, 40);
  if (!seed) seed = String(Math.floor(Math.random() * 2147483647));
  const maxPlayers = clamp(Math.floor(Number(raw.maxPlayers) || 12), 2, 64);
  return {
    id,
    name,
    motd,
    seed,
    gameMode,
    difficulty,
    maxPlayers,
    builtin: raw.builtin === true,
    ...(Number.isFinite(Number(raw.createdAt)) ? { createdAt: Number(raw.createdAt) } : {}),
  };
}

export class ServerApp {
  constructor(options = {}) {
    this.dataDir = path.resolve(options.dataDir || process.env.MC2WEB_DATA_DIR || path.join(ROOT, 'data'));
    this.distDir = path.resolve(options.distDir || process.env.MC2WEB_DIST_DIR || path.join(ROOT, 'dist'));
    this.worldsDir = path.join(this.dataDir, 'worlds');
    this.worldsFile = path.join(this.dataDir, 'worlds.json');
    this.autosaveMs = Math.max(500, Number(options.autosaveMs) || 10000);
    this.logger = options.quiet ? () => {} : (options.log || ((msg) => console.log(`[mc2web] ${msg}`)));
    this.startedAt = Date.now();
    this._closing = false;
    this._closePromise = null;
    this._writeChains = new Map();

    fs.mkdirSync(this.worldsDir, { recursive: true });
    this.worlds = this._loadWorldList();

    /** @type {Map<string, {desc:any, room:Room, dirty:boolean, deleted:boolean, sockets:Map<string, any>, chain:Promise<any>}>} */
    this.rooms = new Map();

    this.httpServer = http.createServer((req, res) => {
      this._handleRequest(req, res).catch((err) => {
        this.logger(`request error: ${err?.message || err}`);
        if (!res.headersSent) this._sendJson(res, 500, { ok: false, error: 'Internal server error' });
        else {
          try { res.end(); } catch { /* ignore */ }
        }
      });
    });

    this.wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
    this.httpServer.on('upgrade', (req, socket, head) => this._handleUpgrade(req, socket, head));

    this._autosaveTimer = setInterval(() => {
      this._autosave().catch((err) => this.logger(`autosave error: ${err?.message || err}`));
    }, this.autosaveMs);
    this._autosaveTimer.unref?.();

    this._pingTimer = setInterval(() => {
      for (const ws of this.wss.clients) {
        if (ws.isAlive === false) {
          try { ws.terminate(); } catch { /* ignore */ }
          continue;
        }
        ws.isAlive = false;
        try { ws.ping(); } catch { /* ignore */ }
      }
    }, 30000);
    this._pingTimer.unref?.();
  }

  log(msg) {
    this.logger(msg);
  }

  // -------------------------------------------------------------------------
  // Persistent world list + world state files
  // -------------------------------------------------------------------------

  _loadWorldList() {
    let loaded = null;
    try {
      const raw = JSON.parse(fs.readFileSync(this.worldsFile, 'utf8'));
      const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.worlds) ? raw.worlds : null;
      if (arr) {
        loaded = [];
        const seen = new Set();
        for (const item of arr) {
          const desc = normalizeDescriptor(item);
          if (!desc || seen.has(desc.id)) continue;
          seen.add(desc.id);
          loaded.push(desc);
        }
      }
    } catch { /* first run or corrupt file: reseed below */ }

    if (!loaded) loaded = [];
    // Make sure the built-in worlds always exist.
    for (const def of DEFAULT_WORLDS) {
      if (!loaded.some((w) => w.id === def.id)) {
        loaded.push(normalizeDescriptor({ ...def, createdAt: Date.now() }));
      }
    }
    this.worlds = loaded;
    if (!fs.existsSync(this.worldsFile)) this._saveWorldListSync();
    return loaded;
  }

  _saveWorldListSync() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = `${this.worldsFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, worlds: this.worlds }, null, 2));
      fs.renameSync(tmp, this.worldsFile);
    } catch (err) {
      this.logger(`failed to save world list: ${err?.message || err}`);
    }
  }

  worldFile(id) {
    return path.join(this.worldsDir, `${id}.json`);
  }

  findWorld(id) {
    return this.worlds.find((w) => w.id === id) || null;
  }

  _getOrLoadRoom(id) {
    const existing = this.rooms.get(id);
    if (existing) return existing;
    const desc = this.findWorld(id);
    if (!desc) return null;

    let saved = null;
    try {
      saved = JSON.parse(fs.readFileSync(this.worldFile(id), 'utf8'));
    } catch { saved = null; }

    const savedMeta = saved?.meta && typeof saved.meta === 'object' ? saved.meta : {};
    const pickNumber = (...vals) => {
      for (const v of vals) {
        const n = Number(v);
        if (Number.isFinite(n)) return n;
      }
      return null;
    };
    const timeVal = pickNumber(saved?.time, savedMeta.time);
    const dayVal = pickNumber(saved?.day, savedMeta.day);
    const weatherVal = [saved?.weather, savedMeta.weather].find((w) => ['clear', 'rain', 'thunder'].includes(w)) || 'clear';
    const difficultyVal = [saved?.difficulty, savedMeta.difficulty].find((d) => DIFFICULTIES.includes(d)) || desc.difficulty;

    const world = new SharedWorld({ seed: desc.seed });
    const diffs = Array.isArray(saved?.diffs) ? saved.diffs : [];
    try { world.applyDiffList(diffs); } catch (err) { this.logger(`ignored corrupt diffs for ${id}: ${err?.message || err}`); }

    const containers = saved?.containers && typeof saved.containers === 'object' && !Array.isArray(saved.containers)
      ? saved.containers
      : {};

    const entry = {
      desc,
      room: null,
      dirty: false,
      deleted: false,
      sockets: new Map(),
      chain: Promise.resolve(),
      loadedAt: Date.now(),
    };

    const room = new Room({
      id: desc.id,
      name: desc.name,
      motd: desc.motd,
      seed: desc.seed,
      gameMode: desc.gameMode,
      difficulty: difficultyVal,
      maxPlayers: desc.maxPlayers,
      time: timeVal != null ? ((timeVal % 24000) + 24000) % 24000 : 1000,
      day: dayVal != null ? Math.max(1, Math.floor(dayVal)) : 1,
      weather: weatherVal,
      world,
      containers,
      onBlockChange: () => { entry.dirty = true; },
      onSaveRequest: () => {
        entry.dirty = true;
        this.flushWorld(id).catch((err) => this.logger(`save failed for ${id}: ${err?.message || err}`));
      },
      log: (msg) => this.logger(msg),
    });
    entry.room = room;
    this.rooms.set(id, entry);
    return entry;
  }

  flushWorld(id) {
    const entry = this.rooms.get(id);
    if (!entry || entry.deleted) return Promise.resolve();
    const run = async () => {
      if (entry.deleted) return;
      const room = entry.room;
      // Snapshot before clearing dirty so concurrent edits trigger another save.
      const snapshot = {
        version: 1,
        savedAt: Date.now(),
        meta: {
          ...entry.desc,
          time: room.meta.time,
          day: room.meta.day,
          weather: room.meta.weather,
          difficulty: room.meta.difficulty,
        },
        time: room.meta.time,
        day: room.meta.day,
        weather: room.meta.weather,
        difficulty: room.meta.difficulty,
        diffs: room.world.diffList(),
        containers: Object.fromEntries(room.containers),
      };
      entry.dirty = false;
      const json = JSON.stringify(snapshot);
      try {
        await fsp.mkdir(this.worldsDir, { recursive: true });
        const file = this.worldFile(id);
        const tmp = `${file}.tmp`;
        await fsp.writeFile(tmp, json);
        await fsp.rename(tmp, file);
      } catch (err) {
        entry.dirty = true;
        throw err;
      }
    };
    const prev = entry.chain || Promise.resolve();
    entry.chain = prev.then(run, run);
    return entry.chain;
  }

  async _autosave() {
    if (this._closing) return;
    const tasks = [];
    for (const [id, entry] of this.rooms) {
      if (entry.deleted) continue;
      const active = entry.room.players.size > 0;
      if (entry.dirty || active) tasks.push(this.flushWorld(id).catch((err) => this.logger(`autosave failed for ${id}: ${err?.message || err}`)));
    }
    await Promise.all(tasks);
  }

  // -------------------------------------------------------------------------
  // HTTP API + static files
  // -------------------------------------------------------------------------

  _sendJson(res, status, data, extraHeaders = {}) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    });
    res.end(body);
  }

  _sendText(res, status, text, type = 'text/plain; charset=utf-8') {
    const body = String(text);
    res.writeHead(status, {
      'content-type': type,
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(body);
  }

  _listServers() {
    return this.worlds.map((desc) => {
      const entry = this.rooms.get(desc.id);
      const players = entry && !entry.deleted ? entry.room.players.size : 0;
      const meta = entry && !entry.deleted ? entry.room.meta : desc;
      return {
        id: desc.id,
        name: desc.name,
        motd: desc.motd,
        seed: desc.seed,
        gameMode: meta.gameMode || desc.gameMode,
        difficulty: meta.difficulty || desc.difficulty,
        maxPlayers: desc.maxPlayers,
        players,
        builtin: desc.builtin === true,
      };
    });
  }

  _status() {
    let players = 0;
    for (const entry of this.rooms.values()) {
      if (!entry.deleted) players += entry.room.players.size;
    }
    return {
      ok: true,
      name: 'MC2Web Dedicated Server',
      version: GAME_VERSION,
      protocol: PROTOCOL_VERSION,
      worlds: this.worlds.length,
      players,
      uptime: Math.floor((Date.now() - this.startedAt) / 1000),
    };
  }

  async _handleRequest(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return this._sendText(res, 400, 'Bad request');
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return this._sendText(res, 400, 'Bad request');
    }

    if (method === 'OPTIONS' && pathname.startsWith('/api/')) {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
        'access-control-allow-headers': 'content-type',
        'access-control-max-age': '600',
      });
      return res.end();
    }

    if (pathname === '/api/status') {
      if (method !== 'GET') return this._sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return this._sendJson(res, 200, this._status());
    }

    if (pathname === '/api/servers') {
      if (method === 'GET') return this._sendJson(res, 200, { servers: this._listServers() });
      if (method === 'POST') return this._createServer(req, res);
      if (method === 'DELETE') {
        let id = url.searchParams.get('id') || url.searchParams.get('world') || '';
        if (!id) {
          try {
            const body = await readJsonBody(req, 4096);
            id = body?.id || body?.world || '';
          } catch (err) {
            return this._sendJson(res, err.status || 400, { ok: false, error: err.message });
          }
        }
        return this._deleteServer(res, String(id || ''));
      }
      return this._sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    const m = pathname.match(/^\/api\/servers\/([A-Za-z0-9_-]+)$/);
    if (m) {
      const id = m[1];
      if (method === 'GET') {
        const row = this._listServers().find((s) => s.id === id);
        if (!row) return this._sendJson(res, 404, { ok: false, error: 'Server not found' });
        return this._sendJson(res, 200, { ok: true, server: row });
      }
      if (method === 'DELETE') return this._deleteServer(res, id);
      return this._sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    if (pathname.startsWith('/api/')) {
      return this._sendJson(res, 404, { ok: false, error: 'Not found' });
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return this._sendText(res, 405, 'Method not allowed');
    }
    return this._serveStatic(req, res, pathname, method === 'HEAD');
  }

  async _createServer(req, res) {
    let body;
    try {
      body = await readJsonBody(req, 32768);
    } catch (err) {
      return this._sendJson(res, err.status || 400, { ok: false, error: err.message || 'Invalid request body' });
    }
    const name = cleanText(body.name, 40) || 'New Server';
    if (name.length > 40) return this._sendJson(res, 400, { ok: false, error: 'Name is too long.' });
    const motd = cleanText(body.motd, 120);
    let seed = body.seed == null ? '' : String(body.seed).trim().slice(0, 40);
    if (!seed) seed = String(Math.floor(Math.random() * 2147483647));
    const gameMode = body.gameMode === 'creative' ? 'creative' : 'survival';
    const difficulty = DIFFICULTIES.includes(body.difficulty) ? body.difficulty : 'normal';
    const maxPlayers = clamp(Math.floor(Number(body.maxPlayers) || 12), 2, 32);

    let id;
    do {
      id = `srv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    } while (this.worlds.some((w) => w.id === id));

    const desc = {
      id,
      name,
      motd,
      seed,
      gameMode,
      difficulty,
      maxPlayers,
      builtin: false,
      createdAt: Date.now(),
    };
    this.worlds.push(desc);
    this._saveWorldListSync();
    this.log(`created server "${name}" (${id}, seed ${seed}, ${gameMode}/${difficulty})`);
    const row = this._listServers().find((s) => s.id === id);
    return this._sendJson(res, 201, {
      ok: true,
      server: row,
      world: { id, name, seed, gameMode, difficulty, maxPlayers },
    });
  }

  _deleteServer(res, rawId) {
    const id = String(rawId || '').trim();
    if (!id) return this._sendJson(res, 400, { ok: false, error: 'Missing server id.' });
    const idx = this.worlds.findIndex((w) => w.id === id);
    if (idx < 0) return this._sendJson(res, 404, { ok: false, error: 'Server not found.' });
    const desc = this.worlds[idx];
    if (desc.builtin) return this._sendJson(res, 403, { ok: false, error: 'Built-in servers cannot be deleted.' });

    const entry = this.rooms.get(id);
    if (entry) {
      entry.deleted = true;
      try { entry.room.broadcast({ type: 'system', text: 'This server is shutting down.', level: 'error' }); } catch { /* ignore */ }
      for (const ws of entry.sockets.values()) {
        try { ws.close(1001, 'Server deleted'); } catch { /* ignore */ }
      }
      try { entry.room.stop(); } catch { /* ignore */ }
      entry.sockets.clear();
      this.rooms.delete(id);
    }
    this.worlds.splice(idx, 1);
    this._saveWorldListSync();
    try { fs.rmSync(this.worldFile(id), { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(`${this.worldFile(id)}.tmp`, { force: true }); } catch { /* ignore */ }
    this.log(`deleted server ${id}`);
    return this._sendJson(res, 200, { ok: true, deleted: id });
  }

  async _serveStatic(req, res, pathname, headOnly) {
    const indexFile = path.join(this.distDir, 'index.html');
    let rel = pathname.replace(/^\/+/, '');
    if (!rel) rel = 'index.html';
    let file = path.resolve(this.distDir, rel);
    if (file !== this.distDir && !file.startsWith(this.distDir + path.sep)) {
      return this._sendText(res, 403, 'Forbidden');
    }

    let stat = await fsp.stat(file).catch(() => null);
    if (stat && stat.isDirectory()) {
      file = path.join(file, 'index.html');
      stat = await fsp.stat(file).catch(() => null);
    }
    if (!stat) {
      if (!path.extname(rel)) {
        file = indexFile;
        stat = await fsp.stat(file).catch(() => null);
      }
    }
    if (!stat || !stat.isFile()) {
      const hasDist = await fsp.stat(indexFile).then(() => true).catch(() => false);
      if (!hasDist && (pathname === '/' || pathname === '/index.html')) {
        return this._sendText(
          res,
          503,
          'MC2Web frontend build not found.\nRun "npm run build" first, or use "npm run dev" for development.\nThe API and WebSocket server are running normally.',
        );
      }
      return this._sendText(res, 404, 'Not found');
    }

    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const headers = {
      'content-type': type,
      'cache-control': ext === '.html' ? 'no-cache' : /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
      'etag': etag,
      'access-control-allow-origin': '*',
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    headers['content-length'] = stat.size;
    res.writeHead(200, headers);
    if (headOnly) return res.end();
    const stream = fs.createReadStream(file);
    stream.on('error', () => { try { res.destroy(); } catch { /* ignore */ } });
    stream.pipe(res);
  }

  // -------------------------------------------------------------------------
  // WebSocket multiplayer
  // -------------------------------------------------------------------------

  _handleUpgrade(req, socket, head) {
    if (this._closing) {
      try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); } catch { /* ignore */ }
      try { socket.destroy(); } catch { /* ignore */ }
      return;
    }
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      try { socket.destroy(); } catch { /* ignore */ }
      return;
    }
    if (url.pathname !== '/ws' && url.pathname !== '/') {
      try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); } catch { /* ignore */ }
      try { socket.destroy(); } catch { /* ignore */ }
      return;
    }
    try {
      this.wss.handleUpgrade(req, socket, head, (ws) => this._onSocket(ws, url));
    } catch (err) {
      this.logger(`upgrade error: ${err?.message || err}`);
      try { socket.destroy(); } catch { /* ignore */ }
    }
  }

  _onSocket(ws, url) {
    ws.isAlive = true;
    const rawName = url.searchParams.get('name') || 'Player';
    const cleanName = rawName.replace(/[^\w .-]/g, '').trim().slice(0, 16) || 'Player';
    const worldParam = String(url.searchParams.get('world') || '').trim();

    let desc = null;
    if (!worldParam) {
      desc = this.worlds[0] || null;
    } else {
      desc = this.worlds.find((w) => w.id === worldParam)
        || this.worlds.find((w) => w.name.toLowerCase() === worldParam.toLowerCase())
        || null;
    }
    if (!desc) {
      const hint = this.worlds.map((w) => w.id).join(', ');
      try { ws.close(4004, `Unknown world "${worldParam}". Try: ${hint}`.slice(0, 120)); } catch { /* ignore */ }
      return;
    }

    let entry;
    try {
      entry = this._getOrLoadRoom(desc.id);
    } catch (err) {
      this.logger(`could not load world ${desc.id}: ${err?.message || err}`);
      try { ws.close(1011, 'Could not load world'); } catch { /* ignore */ }
      return;
    }
    if (!entry) {
      try { ws.close(4004, 'World not found'); } catch { /* ignore */ }
      return;
    }

    const send = (msg) => {
      if (ws.readyState !== ws.OPEN) return;
      try { ws.send(JSON.stringify(msg)); } catch { /* ignore */ }
    };

    let pid = null;
    try {
      pid = entry.room.addPlayer({ name: cleanName, send });
    } catch (err) {
      const reason = String(err?.message || 'Could not join').slice(0, 120);
      try { ws.close(4003, reason); } catch { /* ignore */ }
      return;
    }
    if (!pid) {
      try { ws.close(1011, 'Could not join world'); } catch { /* ignore */ }
      return;
    }

    ws._pid = pid;
    ws._worldId = desc.id;
    entry.sockets.set(pid, ws);
    try { entry.room.start(); } catch { /* ignore */ }

    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data, isBinary) => {
      if (isBinary || this._closing) return;
      let text;
      try { text = typeof data === 'string' ? data : data.toString('utf8'); } catch { return; }
      if (text.length > 65536) return;
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
      try {
        entry.room.handleMessage(pid, msg);
      } catch (err) {
        this.logger(`message error from ${cleanName}: ${err?.message || err}`);
      }
    });

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      entry.sockets.delete(pid);
      try { entry.room.removePlayer(pid); } catch { /* ignore */ }
      if (!entry.deleted && !this._closing && entry.room.players.size === 0) {
        try { entry.room.stop(); } catch { /* ignore */ }
        this.flushWorld(desc.id).catch((err) => this.logger(`save failed for ${desc.id}: ${err?.message || err}`));
      }
    };
    ws.on('close', cleanup);
    ws.on('error', (err) => {
      this.logger(`socket error (${cleanName}): ${err?.message || err}`);
    });
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  listen(port = 8080, host = '0.0.0.0') {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        this.httpServer.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        this.httpServer.off('error', onError);
        const addr = this.httpServer.address();
        this.port = typeof addr === 'object' && addr ? addr.port : port;
        resolve(addr);
      };
      this.httpServer.once('error', onError);
      this.httpServer.once('listening', onListening);
      this.httpServer.listen(port, host);
    });
  }

  close() {
    if (this._closePromise) return this._closePromise;
    this._closing = true;
    this._closePromise = (async () => {
      clearInterval(this._autosaveTimer);
      clearInterval(this._pingTimer);

      for (const entry of this.rooms.values()) {
        if (entry.deleted) continue;
        try { entry.room.broadcast({ type: 'system', text: 'Server shutting down.', level: 'warn' }); } catch { /* ignore */ }
      }
      for (const ws of this.wss.clients) {
        try { ws.close(1001, 'Server shutting down'); } catch { /* ignore */ }
      }

      const flushTasks = [];
      for (const [id, entry] of this.rooms) {
        if (entry.deleted) continue;
        flushTasks.push(this.flushWorld(id).catch((err) => this.logger(`shutdown save failed for ${id}: ${err?.message || err}`)));
      }
      await Promise.all(flushTasks);

      for (const entry of this.rooms.values()) {
        try { entry.room.stop(); } catch { /* ignore */ }
      }

      const httpClosed = new Promise((resolve) => {
        if (!this.httpServer.listening) return resolve();
        try { this.httpServer.close(() => resolve()); } catch { resolve(); }
      });
      const wsClosed = new Promise((resolve) => {
        let done = false;
        const fin = () => { if (!done) { done = true; resolve(); } };
        const hardTimer = setTimeout(() => {
          for (const ws of this.wss.clients) { try { ws.terminate(); } catch { /* ignore */ } }
          fin();
        }, 350);
        hardTimer.unref?.();
        try {
          this.wss.close(() => { clearTimeout(hardTimer); fin(); });
        } catch {
          clearTimeout(hardTimer);
          fin();
        }
      });
      await Promise.all([httpClosed, wsClosed]);
      try { this.httpServer.closeAllConnections?.(); } catch { /* ignore */ }
      this.rooms.clear();
    })();
    return this._closePromise;
  }
}

export function createServerApp(options = {}) {
  return new ServerApp(options);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const port = Number(process.env.PORT || process.env.MC2WEB_PORT) || 8080;
  const host = process.env.HOST || '0.0.0.0';
  const app = createServerApp();
  app.listen(port, host).then(() => {
    const shownHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    console.log(`MC2Web dedicated server listening on http://${shownHost}:${app.port}`);
    console.log(`WebSocket endpoint: ws://${shownHost}:${app.port}/ws?world=<id>&name=<name>`);
    console.log(`Worlds (${app.worlds.length}): ${app.worlds.map((w) => `${w.id} (${w.name})`).join(', ')}`);
    console.log('Press Ctrl+C to stop and save all worlds.');
  }).catch((err) => {
    console.error(`[mc2web] failed to start server: ${err?.message || err}`);
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[mc2web] ${signal} received, saving worlds...`);
    app.close().then(() => process.exit(0)).catch((err) => {
      console.error(`[mc2web] shutdown error: ${err?.message || err}`);
      process.exit(1);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
