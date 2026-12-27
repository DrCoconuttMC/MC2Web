// Client-side transport abstraction. Singleplayer and multiplayer both speak the
// same JSON message protocol to a Room; singleplayer simply wraps Room in-process.

import { Room } from '../shared/simulation.js';
import { SharedWorld } from '../shared/world.js';

export function buildWsUrl(address, { name = '', world = '' } = {}) {
  let raw = String(address || '').trim();
  if (!raw) throw new Error('Server address is empty.');
  if (raw.startsWith('/')) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    raw = `${proto}//${location.host}${raw}`;
  } else if (!/^[a-z]+:\/\//i.test(raw)) {
    raw = `ws://${raw}`;
  }
  if (raw.startsWith('http://')) raw = `ws://${raw.slice(7)}`;
  else if (raw.startsWith('https://')) raw = `wss://${raw.slice(8)}`;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid server address.');
  }
  if (url.pathname === '' || url.pathname === '/') url.pathname = '/ws';
  if (name) url.searchParams.set('name', name);
  if (world && !url.searchParams.has('world')) url.searchParams.set('world', world);
  return url.toString();
}

/** Wraps a Room in-process for singleplayer. */
export class LocalConnection {
  constructor(opts = {}) {
    this.opts = opts;
    this.isLocal = true;
    this.onMessage = opts.onMessage || (() => {});
    this.onClose = opts.onClose || (() => {});
    this.onError = opts.onError || (() => {});
    this.room = null;
    this.playerId = null;
    this.closed = false;
    this.connected = false;
  }

  connect() {
    const o = this.opts;
    try {
      const meta = o.meta || {};
      const world = new SharedWorld({ seed: meta.seed ?? 1210 });
      if (Array.isArray(o.diffs)) {
        for (const e of o.diffs) {
          if (!Array.isArray(e) || e.length !== 4) continue;
          world.setBlock(e[0], e[1], e[2], e[3]);
        }
      }
      const room = new Room({
        id: meta.id || 'local',
        name: meta.name || 'World',
        motd: meta.motd || '',
        seed: meta.seed ?? 1210,
        gameMode: meta.gameMode || 'survival',
        difficulty: meta.difficulty || 'normal',
        maxPlayers: meta.maxPlayers || 8,
        time: meta.time ?? 1000,
        day: meta.day ?? 1,
        weather: meta.weather || 'clear',
        world,
        containers: o.containers || {},
        onBlockChange: o.onBlockChange || null,
        onSaveRequest: o.onSaveRequest || null,
        log: () => {},
      });
      this.room = room;

      let welcome = null;
      const send = (msg) => {
        if (this.closed) return;
        if (msg && msg.type === 'welcome' && !welcome && !this.connected) {
          welcome = msg;
          return;
        }
        this._deliver(msg);
      };

      room.addPlayer({ name: o.name || 'Player', send });
      const pid = welcome.playerId;
      this.playerId = pid;
      const rec = room.players.get(pid);
      const saved = o.savedPlayer;
      if (rec && saved && typeof saved === 'object') {
        for (const k of ['x', 'y', 'z', 'yaw', 'pitch', 'health', 'hunger', 'gameMode', 'heldId', 'alive']) {
          if (saved[k] !== undefined && saved[k] !== null) rec[k] = saved[k];
        }
        if (rec.x != null && rec.y != null && rec.z != null) {
          // Validated loosely; fall back to spawn if saved coords are nonsense.
          if (![rec.x, rec.y, rec.z].every(Number.isFinite) || rec.y < -10 || rec.y > 200) {
            const sp = room.getSpawn();
            rec.x = sp.x; rec.y = sp.y; rec.z = sp.z;
          }
        }
        rec.health = Math.max(1, Math.min(20, Number(rec.health) || 20));
        rec.hunger = Math.max(0, Math.min(20, Number(rec.hunger) || 20));
        rec.alive = rec.alive !== false;
        if (rec.gameMode !== 'creative') rec.gameMode = 'survival';
      }
      welcome.player = room.publicPlayer(rec);
      this.connected = true;
      room.start();
      // Deliver welcome synchronously so the caller's message handler runs before
      // it starts issuing commands; this mirrors a WebSocket login handshake.
      this._deliver(welcome);
    } catch (err) {
      this.closed = true;
      this.onError(err);
    }
  }

  _deliver(msg) {
    if (this.closed) return;
    try {
      this.onMessage(msg);
    } catch (err) {
      console.error('[LocalConnection] message handler error', err);
    }
  }

  send(msg) {
    if (this.closed || !this.room || !this.playerId) return;
    try {
      this.room.handleMessage(this.playerId, msg);
    } catch (err) {
      console.error('[LocalConnection] handleMessage error', err);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    try {
      this.room?.removePlayer(this.playerId);
      this.room?.stop();
    } catch { /* ignore */ }
    this.onClose({ code: 1000, reason: 'left' });
  }
}

/** WebSocket transport for dedicated servers. */
export class RemoteConnection {
  constructor(opts = {}) {
    this.opts = opts;
    this.isLocal = false;
    this.onMessage = opts.onMessage || (() => {});
    this.onClose = opts.onClose || (() => {});
    this.onError = opts.onError || (() => {});
    this.ws = null;
    this.connected = false;
    this.closed = false;
    this._intentional = false;
    this._queue = [];
  }

  connect() {
    let url;
    try {
      url = buildWsUrl(this.opts.address, { name: this.opts.name || '', world: this.opts.world || '' });
    } catch (err) {
      this.closed = true;
      this.onError(err);
      return;
    }
    this.url = url;
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      this.closed = true;
      this.onError(err);
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      for (const m of this._queue.splice(0)) {
        try { ws.send(JSON.stringify(m)); } catch { /* ignore */ }
      }
    };
    ws.onmessage = (ev) => {
      if (this.closed) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      try { this.onMessage(msg); } catch (err) { console.error('[RemoteConnection] message handler error', err); }
    };
    ws.onerror = () => {
      if (!this.connected && !this.closed) {
        this.onError(new Error('Could not connect to server.'));
      }
    };
    ws.onclose = (ev) => {
      if (this.closed) return;
      this.closed = true;
      this.connected = false;
      const intentional = this._intentional;
      if (!intentional && !ev.wasClean) {
        // onClose still handles UI reset; reason helps show why.
        this.onClose({ code: ev.code, reason: ev.reason || 'Connection lost', intentional: false });
      } else {
        this.onClose({ code: ev.code, reason: ev.reason || '', intentional });
      }
    };
  }

  send(msg) {
    if (this.closed || !this.ws) return;
    if (this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify(msg)); } catch { /* ignore */ }
    } else if (this.ws.readyState === WebSocket.CONNECTING) {
      // Avoid unbounded queues while connecting: only keep lightweight messages.
      if (msg.type !== 'move' && this._queue.length < 32) this._queue.push(msg);
    }
  }

  close() {
    if (this.closed) return;
    this._intentional = true;
    this.closed = true;
    this.connected = false;
    try { this.ws?.close(1000, 'left'); } catch { /* ignore */ }
  }
}
