// Authoritative-ish shared room simulation used by both the dedicated server and
// the in-browser singleplayer host. Handles time, weather, players, chat commands,
// mobs, projectiles, TNT and terrain-changing explosions.

import {
  BLOCKS, BLOCK_BY_ID, BLOCK_BY_NAME, ITEMS, ITEM_BY_ID, MOB_DEFS, WORLD_HEIGHT,
  SEA_LEVEL, getItemDef, getMaxStack, isValidItemId, isBlockId, PROTOCOL_VERSION,
} from './constants.js';
import { SharedWorld, SOLID_BY_ID, LIQUID_BY_ID } from './world.js';
import { moveEntity, rayAABB } from './physics.js';
import { makeStack, smeltResult, fuelTime } from './inventory.js';

const TIME_PRESETS = {
  day: 1000, morning: 1000, noon: 6000, sunset: 12000, night: 13000, midnight: 18000, sunrise: 23000,
};
const DIFFICULTIES = ['peaceful', 'easy', 'normal', 'hard'];
const PASSIVE_MOBS = ['pig', 'cow', 'sheep', 'chicken'];
const HOSTILE_MOBS = ['zombie', 'zombie', 'zombie', 'skeleton', 'skeleton', 'creeper', 'creeper', 'spider'];

function dist2(ax, az, bx, bz) {
  const dx = ax - bx, dz = az - bz;
  return dx * dx + dz * dz;
}

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function randInt(n) {
  return Math.floor(Math.random() * n);
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function findItemByName(query) {
  const q = String(query || '').toLowerCase().replace(/^minecraft:/, '').trim();
  if (!q) return null;
  const matchKey = (d) => d.key === q || d.key.replace(/_/g, ' ') === q || d.display.toLowerCase() === q || d.name.toLowerCase() === q;
  for (const b of BLOCKS) if (b && b.id !== 0 && matchKey(b)) return b;
  for (const it of Object.values(ITEMS)) if (matchKey(it)) return it;
  // Loose contains match last
  for (const b of BLOCKS) if (b && b.id !== 0 && (b.key.includes(q) || b.display.toLowerCase().includes(q))) return b;
  for (const it of Object.values(ITEMS)) if (it.key.includes(q) || it.display.toLowerCase().includes(q)) return it;
  return null;
}

export class Room {
  constructor(opts = {}) {
    this.meta = {
      id: opts.id || 'local',
      name: opts.name || 'World',
      motd: opts.motd || '',
      seed: opts.seed ?? 1210,
      gameMode: opts.gameMode || 'survival',
      difficulty: DIFFICULTIES.includes(opts.difficulty) ? opts.difficulty : 'normal',
      maxPlayers: opts.maxPlayers || 12,
      time: Number.isFinite(opts.time) ? opts.time : 1000,
      day: opts.day || 1,
      weather: opts.weather || 'clear',
    };
    this.world = opts.world || new SharedWorld({ seed: this.meta.seed, diffs: opts.diffs || null });
    this.players = new Map();
    this.mobs = new Map();
    this.projectiles = new Map();
    this.tnts = new Map();
    this.containers = new Map(Object.entries(opts.containers || {}));
    this._nextId = 1;
    this._nextMobId = 1;
    this._nextProjId = 1;
    this._nextTntId = 1;
    this.tickCount = 0;
    this._timer = null;
    this._lastChat = new Map();
    this.onBlockChange = opts.onBlockChange || null;
    this.onSaveRequest = opts.onSaveRequest || null;
    this.log = opts.log || (() => {});
    this._spawnCache = null;
    this._wasNight = false;
  }

  start() {
    if (this._timer) return;
    let last = Date.now();
    this._timer = setInterval(() => {
      const now = Date.now();
      let steps = Math.floor((now - last) / 50);
      last += steps * 50;
      if (steps > 6) { steps = 6; last = now; }
      for (let i = 0; i < steps; i++) this.tick(0.05);
    }, 50);
    if (this._timer.unref) this._timer.unref();
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  getSpawn() {
    if (!this._spawnCache) {
      const p = this.world.generator.findSpawn();
      const safe = this.world.findSafeSpawn(p.x, p.z);
      this._spawnCache = safe;
    }
    return { ...this._spawnCache };
  }

  // -------------------------------------------------------------------------
  // Players & messages
  // -------------------------------------------------------------------------

  addPlayer({ name, send }) {
    if (this.players.size >= this.meta.maxPlayers) {
      throw new Error('This server is full.');
    }
    const cleanName = String(name || '').replace(/[^\w .-]/g, '').trim().slice(0, 16) || 'Player';
    for (const p of this.players.values()) {
      if (p.name.toLowerCase() === cleanName.toLowerCase()) {
        throw new Error('That username is already connected.');
      }
    }
    const spawn = this.getSpawn();
    const id = `p${this._nextId++}`;
    const player = {
      id, name: cleanName, send, x: spawn.x, y: spawn.y, z: spawn.z,
      yaw: 0, pitch: 0, health: 20, hunger: 20, armor: 0, alive: true,
      gameMode: this.meta.gameMode, heldId: 0, home: null,
      joinedAt: Date.now(), lastMoveAt: 0, _lastChat: 0,
    };
    this.players.set(id, player);
    if (this.mobs.size === 0) this._initialMobs(spawn);

    const welcome = {
      type: 'welcome',
      protocol: PROTOCOL_VERSION,
      playerId: id,
      player: this.publicPlayer(player),
      world: this.publicWorld(),
      spawn: this.getSpawn(),
      players: [...this.players.values()].filter((p) => p.id !== id).map((p) => this.publicPlayer(p)),
      diffs: this.world.diffList(),
      mobs: [...this.mobs.values()].map((m) => this.mobSnapshot(m)),
      projectiles: [...this.projectiles.values()].map((p) => this.projectileSnapshot(p)),
      tnts: [...this.tnts.values()].map((t) => ({ id: t.id, x: t.x, y: t.y, z: t.z, fuse: t.fuse })),
      containers: Object.fromEntries(this.containers),
      serverTime: Date.now(),
    };
    this._send(player, welcome);
    this.broadcast({ type: 'playerJoin', player: this.publicPlayer(player) }, id);
    this.log(`${player.name} joined ${this.meta.name}`);
    return id;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    this._lastChat.delete(id);
    this.broadcast({ type: 'playerLeave', id, name: p.name });
    this.log(`${p.name} left ${this.meta.name}`);
    // Remove mobs targeting the departed player
    for (const m of this.mobs.values()) {
      if (m.targetId === id) { m.targetId = null; m.state = 'idle'; m.fuse = 0; }
    }
  }

  publicPlayer(p) {
    return {
      id: p.id, name: p.name, x: round2(p.x), y: round2(p.y), z: round2(p.z),
      yaw: round2(p.yaw), pitch: round2(p.pitch), health: p.health, hunger: p.hunger,
      alive: p.alive, gameMode: p.gameMode, heldId: p.heldId,
    };
  }

  publicWorld() {
    return {
      id: this.meta.id, name: this.meta.name, motd: this.meta.motd, seed: this.world.seed,
      gameMode: this.meta.gameMode, difficulty: this.meta.difficulty, maxPlayers: this.meta.maxPlayers,
      time: this.meta.time, day: this.meta.day, weather: this.meta.weather,
    };
  }

  worldSnapshot() {
    return this.publicWorld();
  }

  _send(player, msg) {
    try {
      player.send(msg);
    } catch (err) {
      this.log(`send error to ${player.name}: ${err.message}`);
    }
  }

  sendTo(id, msg) {
    const p = this.players.get(id);
    if (p) this._send(p, msg);
  }

  broadcast(msg, excludeId = null) {
    for (const p of this.players.values()) {
      if (p.id === excludeId) continue;
      this._send(p, msg);
    }
  }

  system(pid, text, level = 'info') {
    this.sendTo(pid, { type: 'system', text, level });
  }

  handleMessage(playerId, msg) {
    const player = this.players.get(playerId);
    if (!player || !msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'move': return this._onMove(player, msg);
      case 'block': return this._onBlock(player, msg);
      case 'chat': return this._onChat(player, msg);
      case 'attack': return this._onAttack(player, msg);
      case 'respawn': return this._onRespawn(player);
      case 'shoot': return this._onShoot(player, msg);
      case 'tnt': return this._onIgniteTnt(player, msg);
      case 'ping': return this._send(player, { type: 'pong', t: msg.t, serverTime: Date.now() });
      case 'containerOpen': return this._onContainerOpen(player, msg);
      case 'containerSet': return this._onContainerSet(player, msg);
      case 'requestSave': this.onSaveRequest?.(); return;
      default: return;
    }
  }

  // -------------------------------------------------------------------------
  // Containers (chests & furnaces)
  // -------------------------------------------------------------------------

  containerKindAt(x, y, z) {
    const id = this.world.getBlock(x, y, z);
    if (id === BLOCK_BY_NAME.chest.id) return 'chest';
    if (id === BLOCK_BY_NAME.furnace.id || id === BLOCK_BY_NAME.lit_furnace.id) return 'furnace';
    return null;
  }

  sanitizeContainer(c) {
    if (!c || typeof c !== 'object') return null;
    const type = c.type === 'chest' ? 'chest' : c.type === 'furnace' ? 'furnace' : null;
    if (!type) return null;
    const size = type === 'chest' ? 27 : 3;
    const slots = new Array(size).fill(null);
    const src = Array.isArray(c.slots) ? c.slots : [];
    for (let i = 0; i < size; i++) {
      const s = src[i];
      if (!s || typeof s !== 'object') continue;
      const id = s.id | 0;
      const def = getItemDef(id);
      if (!def || (id < 256 && id === 0)) continue;
      const max = def.stackSize || 64;
      const count = Math.max(1, Math.min(max, s.count | 0));
      const stack = { id, count };
      if (def.tool) {
        const dur = s.dur == null ? def.tool.durability : Math.max(0, Math.min(def.tool.durability, s.dur | 0));
        stack.dur = dur;
      }
      slots[i] = stack;
    }
    const out = { type, slots };
    if (type === 'furnace') {
      out.burn = Math.max(0, Math.min(4000, Number(c.burn) || 0));
      out.burnMax = Math.max(0, Math.min(4000, Number(c.burnMax) || 0));
      out.cook = Math.max(0, Math.min(8, Number(c.cook) || 0));
    }
    return out;
  }

  getContainerAt(x, y, z, create = false) {
    const kind = this.containerKindAt(x, y, z);
    if (!kind) return null;
    const key = `${x},${y},${z}`;
    let c = this.containers.get(key);
    if (!c) {
      if (!create) return null;
      c = kind === 'chest'
        ? { type: 'chest', slots: new Array(27).fill(null) }
        : { type: 'furnace', slots: new Array(3).fill(null), burn: 0, burnMax: 0, cook: 0 };
      this.containers.set(key, c);
    }
    return c;
  }

  containerSnapshot(x, y, z, c) {
    return { x, y, z, ...this.sanitizeContainer(c) };
  }

  _nearContainer(player, x, y, z, dist = 8) {
    return Math.hypot(x + 0.5 - player.x, y + 0.5 - player.y, z + 0.5 - player.z) <= dist;
  }

  _onContainerOpen(player, msg) {
    const x = msg.x | 0, y = msg.y | 0, z = msg.z | 0;
    if (!Number.isInteger(msg.x) || !Number.isInteger(msg.y) || !Number.isInteger(msg.z)) return;
    if (!this._nearContainer(player, x, y, z)) return;
    const c = this.getContainerAt(x, y, z, true);
    if (!c) return;
    this.sendTo(player.id, { type: 'containerData', ...this.containerSnapshot(x, y, z, c) });
  }

  _onContainerSet(player, msg) {
    const x = msg.x | 0, y = msg.y | 0, z = msg.z | 0;
    if (!Number.isInteger(msg.x) || !Number.isInteger(msg.y) || !Number.isInteger(msg.z)) return;
    if (!this._nearContainer(player, x, y, z)) return;
    const existing = this.getContainerAt(x, y, z, true);
    if (!existing) return;
    const clean = this.sanitizeContainer({ ...existing, ...(msg.container || {}) });
    if (!clean || clean.type !== existing.type) return;
    this.containers.set(`${x},${y},${z}`, clean);
    this.broadcast({ type: 'containerUpdate', ...this.containerSnapshot(x, y, z, clean) }, player.id);
    if (this.tickCount % 5 === 0) this._syncFurnaceBlock(x, y, z, clean);
  }

  _syncFurnaceBlock(x, y, z, c) {
    if (!c || c.type !== 'furnace') return;
    const cur = this.world.getBlock(x, y, z);
    const wantLit = c.burn > 0;
    const want = wantLit ? BLOCK_BY_NAME.lit_furnace.id : BLOCK_BY_NAME.furnace.id;
    if ((cur === 39 || cur === 40) && cur !== want) {
      if (this.world.setBlock(x, y, z, want)) {
        this.onBlockChange?.(x, y, z, want);
        this.broadcast({ type: 'block', x, y, z, id: want, by: null });
      }
    }
  }

  _tickContainers(dt) {
    for (const [key, c] of [...this.containers.entries()]) {
      const [x, y, z] = key.split(',').map(Number);
      const kind = this.containerKindAt(x, y, z);
      if (!kind || kind !== c.type) {
        this.containers.delete(key);
        this.broadcast({ type: 'containerClear', x, y, z });
        continue;
      }
      if (c.type !== 'furnace') continue;
      const slots = c.slots;
      const input = slots[0];
      const resultId = input ? smeltResult(input.id) : null;
      const out = slots[2];
      const canSmelt = !!input && resultId != null && (!out || (out.id === resultId && out.count < getMaxStack(resultId)));
      let changed = false;
      let litChanged = false;
      if (c.burn > 0) {
        c.burn = Math.max(0, c.burn - dt);
        changed = true;
        if (c.burn === 0) litChanged = true;
      }
      if (c.burn <= 0 && canSmelt && slots[1]) {
        const ft = fuelTime(slots[1].id);
        if (ft > 0) {
          slots[1].count--;
          if (slots[1].count <= 0) slots[1] = null;
          c.burn = ft;
          c.burnMax = ft;
          litChanged = true;
          changed = true;
        }
      }
      if (c.burn > 0 && canSmelt) {
        c.cook += dt;
        changed = true;
        if (c.cook >= 8) {
          c.cook = 0;
          input.count--;
          if (input.count <= 0) slots[0] = null;
          if (out) out.count++;
          else slots[2] = makeStack(resultId, 1);
        }
      } else if (c.cook > 0) {
        c.cook = Math.max(0, c.cook - dt * 2);
        changed = true;
      }
      if (litChanged) this._syncFurnaceBlock(x, y, z, c);
      if (changed && (litChanged || this.tickCount % 5 === 0)) {
        this.broadcast({ type: 'containerUpdate', ...this.containerSnapshot(x, y, z, c) });
      }
    }
  }

  _onMove(player, msg) {
    const now = Date.now();
    if (now - player.lastMoveAt < 15) return; // soft rate limit
    player.lastMoveAt = now;
    const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
    const x = num(msg.x, player.x), y = num(msg.y, player.y), z = num(msg.z, player.z);
    if (Math.abs(x) > 3e7 || Math.abs(z) > 3e7 || y < -64 || y > 320) return;
    player.x = x; player.y = y; player.z = z;
    player.yaw = num(msg.yaw, player.yaw);
    player.pitch = num(msg.pitch, player.pitch);
    if (Number.isFinite(msg.health)) player.health = Math.max(0, Math.min(20, msg.health));
    if (Number.isFinite(msg.hunger)) player.hunger = Math.max(0, Math.min(20, msg.hunger));
    if (Number.isFinite(msg.armor)) player.armor = Math.max(0, Math.min(20, msg.armor));
    if (msg.gameMode === 'creative' || msg.gameMode === 'survival') player.gameMode = msg.gameMode;
    if (typeof msg.alive === 'boolean') player.alive = msg.alive;
    if (Number.isInteger(msg.heldId) && (msg.heldId === 0 || isValidItemId(msg.heldId))) player.heldId = msg.heldId;
    this.broadcast({
      type: 'playerMove', id: player.id, x: round2(x), y: round2(y), z: round2(z),
      yaw: round2(player.yaw), pitch: round2(player.pitch), heldId: player.heldId,
      health: player.health, gameMode: player.gameMode, alive: player.alive,
    }, player.id);
  }

  _onBlock(player, msg) {
    const x = msg.x | 0, y = msg.y | 0, z = msg.z | 0, id = msg.id | 0;
    if (!Number.isInteger(msg.x) || !Number.isInteger(msg.y) || !Number.isInteger(msg.z)) return;
    if (y < 1 || y >= WORLD_HEIGHT || !isBlockId(id)) return;
    const dx = x + 0.5 - player.x, dy = y + 0.5 - player.y, dz = z + 0.5 - player.z;
    if (player.gameMode !== 'creative' && (Math.abs(dx) > 16 || Math.abs(dz) > 16 || Math.abs(dy) > 18)) return;
    const old = this.world.getBlock(x, y, z);
    if (old === BLOCK_BY_NAME.bedrock.id && id === 0) return;
    if (!this.world.setBlock(x, y, z, id)) return;
    // Removing a chest/furnace discards its container state.
    const ckey = `${x},${y},${z}`;
    if (this.containers.has(ckey) && this.containerKindAt(x, y, z) !== this.containers.get(ckey).type) {
      const removed = this.containers.get(ckey);
      const slots = Array.isArray(removed.slots) ? removed.slots.map((s) => (s ? { ...s } : null)) : [];
      this.containers.delete(ckey);
      this.onBlockChange?.(x, y, z, id);
      this.broadcast({ type: 'block', x, y, z, id, by: player.id });
      this.broadcast({ type: 'containerClear', x, y, z, slots, by: player.id });
      return;
    }
    this.onBlockChange?.(x, y, z, id);
    this.broadcast({ type: 'block', x, y, z, id, by: player.id });
  }

  _onChat(player, msg) {
    let text = String(msg.text ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!text) return;
    text = text.slice(0, 240);
    const now = Date.now();
    if (now - player._lastChat < 120 && !text.startsWith('/')) return;
    player._lastChat = now;
    if (text.startsWith('/')) return this._command(player, text);
    this.broadcast({ type: 'chat', id: player.id, from: player.name, text, ts: now });
  }

  _onAttack(player, msg) {
    const mob = this.mobs.get(msg.mobId);
    if (!mob) return;
    if (!player.alive) return;
    const reach = player.gameMode === 'creative' ? 7.5 : 5.2;
    if (Math.hypot(mob.x - player.x, mob.y - player.y, mob.z - player.z) > reach) return;
    const held = player.heldId ? getItemDef(player.heldId) : null;
    let damage = 1;
    if (held && held.tool) damage = held.tool.damage || 1;
    if (player.gameMode === 'creative') damage = Math.max(damage, 6);
    let kx = mob.x - player.x, kz = mob.z - player.z;
    const kl = Math.hypot(kx, kz) || 1;
    kx /= kl; kz /= kl;
    this.hurtMob(mob, damage, player.id, kx * 4.5, kz * 4.5, true);
  }

  _onRespawn(player) {
    const spawn = this.getSpawn();
    player.x = spawn.x; player.y = spawn.y; player.z = spawn.z;
    player.health = 20; player.hunger = Math.max(player.hunger, 10); player.alive = true;
    this.sendTo(player.id, { type: 'respawned', x: spawn.x, y: spawn.y, z: spawn.z });
    this.broadcast({ type: 'playerJoin', player: this.publicPlayer(player) }, player.id);
  }

  _onShoot(player, msg) {
    if (!player.alive) return;
    const dx = Number(msg.dx), dy = Number(msg.dy), dz = Number(msg.dz);
    const len = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(len) || len < 1e-4) return;
    const speed = 30;
    const proj = {
      id: `pr${this._nextProjId++}`, kind: 'arrow', ownerId: player.id, mobId: null,
      x: player.x, y: player.y + 1.55, z: player.z,
      vx: (dx / len) * speed, vy: (dy / len) * speed, vz: (dz / len) * speed,
      damage: 5, age: 0,
    };
    this.projectiles.set(proj.id, proj);
    this.broadcast({ type: 'projectileSpawn', projectile: this.projectileSnapshot(proj) });
  }

  _onIgniteTnt(player, msg) {
    const x = msg.x | 0, y = msg.y | 0, z = msg.z | 0;
    if (Math.hypot(x + 0.5 - player.x, y + 0.5 - player.y, z + 0.5 - player.z) > 7) return;
    if (this.world.getBlock(x, y, z) !== BLOCK_BY_NAME.tnt.id) return;
    this.igniteTnt(x, y, z, 55, player.id);
  }

  // -------------------------------------------------------------------------
  // Chat commands
  // -------------------------------------------------------------------------

  _command(player, text) {
    const parts = text.slice(1).split(/\s+/).filter(Boolean);
    const cmd = (parts.shift() || '').toLowerCase();
    const arg = parts.join(' ');
    const err = (t) => this.system(player.id, t, 'error');
    const ok = (t) => this.system(player.id, t, 'success');

    switch (cmd) {
      case 'help': {
        const lines = [
          'Commands: /help /list /seed /time /weather /gamemode /tp /give /heal /kill /sethome /home /spawn /summon /difficulty /save',
          'Examples: /time set night  •  /gamemode creative  •  /give diamond_pickaxe  •  /tp 10 70 10  •  /summon pig 3',
        ];
        for (const l of lines) this.system(player.id, l);
        return;
      }
      case 'list': {
        const names = [...this.players.values()].map((p) => p.name).join(', ');
        ok(`Online players (${this.players.size}/${this.meta.maxPlayers}): ${names}`);
        return;
      }
      case 'seed':
        ok(`World seed: ${this.world.seed}`);
        return;
      case 'time': {
        if (parts[0]?.toLowerCase() === 'set') parts.shift();
        const key = (parts[0] || '').toLowerCase();
        let value;
        if (key in TIME_PRESETS) value = TIME_PRESETS[key];
        else if (/^\d+$/.test(key)) value = Number(key) % 24000;
        else return err('Usage: /time set <day|noon|sunset|night|midnight|sunrise|0-23999>');
        this.meta.time = value;
        this.broadcast({ type: 'time', time: value, day: this.meta.day });
        this.broadcast({ type: 'system', text: `${player.name} set the time to ${value}`, level: 'info' });
        return;
      }
      case 'weather': {
        const w = (parts[0] || '').toLowerCase();
        if (!['clear', 'rain', 'thunder'].includes(w)) return err('Usage: /weather <clear|rain|thunder>');
        this.meta.weather = w;
        this.broadcast({ type: 'weather', weather: w });
        this.broadcast({ type: 'system', text: `${player.name} set the weather to ${w}`, level: 'info' });
        return;
      }
      case 'gamemode':
      case 'gm': {
        let mode = (parts[0] || '').toLowerCase();
        if (mode === '0' || mode === 's') mode = 'survival';
        if (mode === '1' || mode === 'c') mode = 'creative';
        if (mode !== 'survival' && mode !== 'creative') return err('Usage: /gamemode <survival|creative>');
        player.gameMode = mode;
        this.sendTo(player.id, { type: 'gamemode', gameMode: mode });
        this.broadcast({ type: 'playerMove', id: player.id, x: round2(player.x), y: round2(player.y), z: round2(player.z), gameMode: mode, heldId: player.heldId, health: player.health, alive: player.alive }, player.id);
        ok(`Set own game mode to ${mode}`);
        return;
      }
      case 'tp':
      case 'teleport': {
        if (parts.length < 3) return err('Usage: /tp <x> <y> <z>');
        const parse = (s, base) => (s.startsWith('~') ? base + (Number(s.slice(1)) || 0) : Number(s));
        const x = parse(parts[0], player.x), y = parse(parts[1], player.y), z = parse(parts[2], player.z);
        if (![x, y, z].every(Number.isFinite)) return err('Invalid coordinates.');
        const ty = Math.max(1, Math.min(WORLD_HEIGHT - 2, y));
        player.x = x; player.y = ty; player.z = z;
        this.sendTo(player.id, { type: 'teleport', x, y: ty, z });
        ok(`Teleported to ${x.toFixed(1)}, ${ty.toFixed(1)}, ${z.toFixed(1)}`);
        return;
      }
      case 'give': {
        if (!parts.length) return err('Usage: /give <item> [count]');
        const count = Math.max(1, Math.min(64, Number(parts[parts.length - 1]) || 1));
        const nameParts = /^\d+$/.test(parts[parts.length - 1]) && parts.length > 1 ? parts.slice(0, -1) : parts;
        const def = findItemByName(nameParts.join(' '));
        if (!def) return err(`Unknown item: ${nameParts.join(' ')}`);
        this.sendTo(player.id, { type: 'give', item: def.id, count });
        ok(`Gave ${count} × ${def.display || def.name}`);
        return;
      }
      case 'heal': {
        player.health = 20; player.hunger = 20;
        this.sendTo(player.id, { type: 'heal' });
        ok('Health and hunger restored.');
        return;
      }
      case 'kill':
        this.sendTo(player.id, { type: 'kill' });
        return;
      case 'sethome':
        player.home = { x: player.x, y: player.y, z: player.z };
        ok('Home set to your current position.');
        return;
      case 'home': {
        if (!player.home) return err('You have no home yet. Use /sethome first.');
        const h = player.home;
        this.sendTo(player.id, { type: 'teleport', x: h.x, y: h.y, z: h.z });
        ok('Teleported home.');
        return;
      }
      case 'spawn': {
        const s = this.getSpawn();
        this.sendTo(player.id, { type: 'teleport', x: s.x, y: s.y, z: s.z });
        ok('Teleported to world spawn.');
        return;
      }
      case 'summon': {
        const type = (parts[0] || '').toLowerCase();
        if (!MOB_DEFS[type]) return err(`Unknown mob. Try: ${Object.keys(MOB_DEFS).join(', ')}`);
        const count = Math.max(1, Math.min(10, Number(parts[1]) || 1));
        for (let i = 0; i < count; i++) {
          const spot = this._randomGroundSpot(player.x, player.z, 3, 10);
          if (!spot) continue;
          this.spawnMob(type, spot.x, spot.y, spot.z);
        }
        ok(`Summoned ${count} × ${MOB_DEFS[type].name}`);
        return;
      }
      case 'difficulty': {
        const d = (parts[0] || '').toLowerCase();
        if (!DIFFICULTIES.includes(d)) return err('Usage: /difficulty <peaceful|easy|normal|hard>');
        this.meta.difficulty = d;
        if (d === 'peaceful') this._clearHostiles();
        this.broadcast({ type: 'difficulty', difficulty: d });
        this.broadcast({ type: 'system', text: `Difficulty set to ${d}`, level: 'info' });
        return;
      }
      case 'save':
        this.onSaveRequest?.();
        ok('World saved.');
        return;
      case 'me': {
        if (!arg) return err('Usage: /me <action>');
        this.broadcast({ type: 'chat', id: player.id, from: '', text: `* ${player.name} ${arg}`, ts: Date.now() });
        return;
      }
      default:
        return err(`Unknown command: /${cmd}. Type /help for a list.`);
    }
  }

  // -------------------------------------------------------------------------
  // Mobs
  // -------------------------------------------------------------------------

  _initialMobs(spawn) {
    const types = ['pig', 'cow', 'sheep', 'chicken'];
    let spawned = 0;
    for (let attempt = 0; attempt < 40 && spawned < 5; attempt++) {
      const type = types[spawned % types.length];
      const spot = this._randomGroundSpot(spawn.x, spawn.z, 7, 22);
      if (!spot) continue;
      this.spawnMob(type, spot.x, spot.y, spot.z, false);
      spawned++;
    }
  }

  _randomGroundSpot(cx, cz, minR, maxR) {
    for (let attempt = 0; attempt < 14; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const r = minR + Math.random() * (maxR - minR);
      const x = Math.floor(cx + Math.cos(a) * r);
      const z = Math.floor(cz + Math.sin(a) * r);
      const gy = this.world.surfaceY(x, z);
      if (gy < SEA_LEVEL || gy >= WORLD_HEIGHT - 4) continue;
      const below = this.world.getBlock(x, gy, z);
      const bdef = BLOCK_BY_ID[below];
      if (!bdef || !bdef.solid) continue;
      if (below === BLOCK_BY_NAME.water.id || below === BLOCK_BY_NAME.lava.id || below === BLOCK_BY_NAME.ice.id) continue;
      if (SOLID_BY_ID[this.world.getBlock(x, gy + 1, z)] || SOLID_BY_ID[this.world.getBlock(x, gy + 2, z)]) continue;
      if (LIQUID_BY_ID[this.world.getBlock(x, gy + 1, z)] || LIQUID_BY_ID[this.world.getBlock(x, gy + 2, z)]) continue;
      return { x: x + 0.5, y: gy + 1, z: z + 0.5 };
    }
    return null;
  }

  spawnMob(type, x, y, z, broadcast = true) {
    const def = MOB_DEFS[type];
    if (!def) return null;
    const id = `m${this._nextMobId++}`;
    const mob = {
      id, type, x, y, z, yaw: Math.random() * Math.PI * 2,
      vx: 0, vy: 0, vz: 0,
      health: def.health, maxHealth: def.health,
      state: 'idle', targetId: null, lastAttacker: null,
      aiTimer: 1 + Math.random() * 3, attackCooldown: 0, fuse: 0,
      hurtTime: 0, onFire: false, fireTick: 0, age: 0,
      wanderYaw: Math.random() * Math.PI * 2, moving: false,
    };
    this.mobs.set(id, mob);
    if (broadcast) this.broadcast({ type: 'mobSpawn', mob: this.mobSnapshot(mob, true) });
    return mob;
  }

  mobSnapshot(mob, full = false) {
    const s = {
      id: mob.id, type: mob.type,
      x: round2(mob.x), y: round2(mob.y), z: round2(mob.z),
      yaw: round2(mob.yaw), hp: mob.health, st: mob.state, f: mob.fuse,
      onFire: !!mob.onFire,
    };
    if (full) Object.assign(s, {
      vx: round2(mob.vx), vy: round2(mob.vy), vz: round2(mob.vz),
      maxHp: mob.maxHealth, onFire: mob.onFire,
    });
    return s;
  }

  projectileSnapshot(p) {
    return {
      id: p.id, kind: p.kind, x: round2(p.x), y: round2(p.y), z: round2(p.z),
      vx: round2(p.vx), vy: round2(p.vy), vz: round2(p.vz), ownerId: p.ownerId,
    };
  }

  hurtMob(mob, amount, attackerId = null, kx = 0, kz = 0, byPlayer = false) {
    if (!mob || !this.mobs.has(mob.id)) return;
    const def = MOB_DEFS[mob.type];
    mob.health = Math.max(0, mob.health - Math.max(0.5, amount));
    mob.hurtTime = 12;
    mob.lastAttacker = attackerId;
    mob.vx += kx; mob.vz += kz;
    if (mob.health > 0 && !def.hostile) {
      mob.state = 'flee';
      mob.aiTimer = 4;
      mob.fleeFrom = attackerId;
    }
    this.broadcast({ type: 'mobHurt', id: mob.id, hp: mob.health, by: attackerId });
    if (mob.health <= 0 && this.mobs.has(mob.id)) this.killMob(mob, attackerId, byPlayer);
  }

  killMob(mob, killerId = null, byPlayer = false) {
    const def = MOB_DEFS[mob.type];
    if (!this.mobs.has(mob.id)) return;
    this.mobs.delete(mob.id);
    const drops = [];
    if (byPlayer && def) {
      for (const d of def.drops || []) {
        const min = d.min ?? 1, max = d.max ?? min;
        const count = min + randInt(Math.max(1, max - min + 1));
        if (count > 0) drops.push({ id: d.id, count });
      }
    }
    this.broadcast({
      type: 'mobDied', id: mob.id, mobType: mob.type, by: killerId,
      x: round2(mob.x), y: round2(mob.y), z: round2(mob.z), drops: killerId ? drops : [],
    });
    if (killerId) {
      const p = this.players.get(killerId);
      if (p) {
        if (drops.length) this.sendTo(killerId, { type: 'loot', drops });
        if (def?.xp) this.sendTo(killerId, { type: 'xp', amount: def.xp });
      }
    }
  }

  damagePlayer(player, amount, source = 'mob', fromX = null, fromZ = null) {
    if (!player || !player.alive || player.gameMode === 'creative') return;
    const diffMult = { peaceful: 0, easy: 0.5, normal: 1, hard: 1.5 }[this.meta.difficulty] ?? 1;
    if (diffMult === 0) return;
    const armorPoints = Math.max(0, Math.min(20, player.armor || 0));
    const dmg = Math.max(1, Math.round(amount * diffMult * (1 - armorPoints * 0.04)));
    player.health = Math.max(0, player.health - dmg);
    if (player.health <= 0) player.alive = false;
    this.sendTo(player.id, {
      type: 'playerHurt', amount: dmg, source, health: player.health,
      fromX: fromX ?? player.x, fromZ: fromZ ?? player.z,
    });
  }

  _hostileTarget(player, mob) {
    const def = MOB_DEFS[mob.type];
    let best = null, bestD = def.ranged ? 26 : 30;
    for (const p of this.players.values()) {
      if (!p.alive || p.gameMode === 'creative') continue;
      const d = Math.hypot(p.x - mob.x, p.z - mob.z) + Math.abs((p.y - mob.y) * 1.5);
      if (d < bestD && p.y > mob.y - 10 && p.y < mob.y + 12) { bestD = d; best = p; }
    }
    return best;
  }

  _tickMob(mob, dt) {
    const def = MOB_DEFS[mob.type];
    mob.age += dt;
    if (mob.hurtTime > 0) mob.hurtTime--;
    if (mob.attackCooldown > 0) mob.attackCooldown -= dt;

    // Daytime burning
    const day = this.meta.time < 12000 || this.meta.time >= 23200;
    let exposed = false;
    const eyeY = Math.floor(mob.y + def.height + 0.2);
    let blocked = false;
    for (let y = Math.max(0, eyeY); y < Math.min(WORLD_HEIGHT, eyeY + 40); y++) {
      if (SOLID_BY_ID[this.world.getBlock(Math.floor(mob.x), y, Math.floor(mob.z))]) { blocked = true; break; }
    }
    exposed = !blocked;
    if (def.burnsInDay && day && exposed && this.meta.weather !== 'rain' && this.meta.weather !== 'thunder') {
      if (!mob.onFire) { mob.onFire = true; mob.fireTick = 0; this.broadcast({ type: 'mobSync', mobs: [...this.mobs.values()].map((m) => this.mobSnapshot(m)) }); }
      mob.fireTick += dt;
      if (mob.fireTick >= 1) {
        mob.fireTick -= 1;
        this.hurtMob(mob, 1, null, 0, 0, false);
        if (!this.mobs.has(mob.id)) return;
      }
    } else if (mob.onFire) {
      mob.onFire = false;
    }

    if (LIQUID_BY_ID[this.world.getBlock(Math.floor(mob.x), Math.floor(mob.y + 0.2), Math.floor(mob.z))]) mob.onFire = false;

    let target = null;
    let desiredVX = 0, desiredVZ = 0;
    let wantJump = false;
    const speed = def.speed;

    if (def.hostile && this.meta.difficulty !== 'peaceful') {
      const p = this._hostileTarget(null, mob);
      if (p) {
        target = p;
        mob.targetId = p.id;
        const dx = p.x - mob.x, dz = p.z - mob.z, dy = p.y - mob.y;
        const hd = Math.hypot(dx, dz);
        mob.yaw = Math.atan2(dx, dz);
        if (def.explodes) {
          if (hd < 3.2 && Math.abs(dy) < 3) {
            mob.state = 'fuse';
            mob.fuse++;
            if (mob.fuse >= 30) {
              this._explode(mob.x, mob.y + 0.8, mob.z, 2.6, 14, mob.id);
              this.mobs.delete(mob.id);
              this.broadcast({ type: 'mobDied', id: mob.id, mobType: mob.type, by: null, x: round2(mob.x), y: round2(mob.y), z: round2(mob.z), drops: [], exploded: true });
              return;
            }
          } else {
            mob.state = 'chase';
            mob.fuse = Math.max(0, mob.fuse - 2);
            if (hd > 1.6) {
              desiredVX = (dx / hd) * speed; desiredVZ = (dz / hd) * speed;
              if (hd < 5) { desiredVX *= 1.25; desiredVZ *= 1.25; }
            }
          }
        } else if (def.ranged) {
          mob.state = 'chase';
          if (hd > 11) {
            desiredVX = (dx / hd) * speed * 0.75; desiredVZ = (dz / hd) * speed * 0.75;
          } else if (hd < 5) {
            desiredVX = -(dx / hd) * speed * 0.9; desiredVZ = -(dz / hd) * speed * 0.9;
          } else {
            // strafe slowly
            desiredVX = (-dz / (hd || 1)) * speed * 0.3; desiredVZ = (dx / (hd || 1)) * speed * 0.3;
          }
          if (hd < 24 && Math.abs(dy) < 10 && mob.attackCooldown <= 0 && mob.hurtTime <= 0) {
            mob.attackCooldown = def.attackRate + Math.random() * 0.5;
            this._shootArrow(mob, p, def.damage || 2);
          }
        } else {
          mob.state = 'chase';
          const reach = 0.75 + def.width + 0.7;
          if (hd > reach * 0.72) {
            desiredVX = (dx / hd) * speed; desiredVZ = (dz / hd) * speed;
          }
          if (hd < reach && Math.abs(dy) < 2.2 && mob.attackCooldown <= 0 && mob.hurtTime <= 0) {
            mob.attackCooldown = def.attackRate || 1;
            this.damagePlayer(p, def.damage || 2, mob.type, mob.x, mob.z);
            // small lunge
            mob.vx += (dx / (hd || 1)) * 1.5; mob.vz += (dz / (hd || 1)) * 1.5;
          }
        }
        if (dy > 0.8 && hd < 3) wantJump = true;
      } else {
        mob.targetId = null;
        mob.state = 'idle';
        mob.fuse = Math.max(0, mob.fuse - 1);
      }
    }

    if (!target || mob.state === 'idle') {
      if (mob.state !== 'flee') mob.state = 'idle';
      mob.aiTimer -= dt;
      if (mob.aiTimer <= 0) {
        mob.aiTimer = 2 + Math.random() * 5;
        mob.moving = Math.random() < 0.6;
        mob.wanderYaw = Math.random() * Math.PI * 2;
      }
      if (mob.moving && !(def.hostile && this.meta.difficulty !== 'peaceful' && !target)) {
        desiredVX = Math.sin(mob.wanderYaw) * speed * 0.55;
        desiredVZ = Math.cos(mob.wanderYaw) * speed * 0.55;
        mob.yaw = mob.wanderYaw;
      } else if (def.hostile && !target) {
        mob.yaw += dt * 0.6;
      }
      if (mob.state === 'flee') {
        mob.aiTimer -= dt;
        const threat = mob.lastAttacker ? this.players.get(mob.lastAttacker) : null;
        if (threat && mob.aiTimer > 0) {
          const dx = mob.x - threat.x, dz = mob.z - threat.z, hd = Math.hypot(dx, dz) || 1;
          desiredVX = (dx / hd) * speed * 1.35; desiredVZ = (dz / hd) * speed * 1.35;
          mob.yaw = Math.atan2(desiredVX, desiredVZ);
        } else {
          mob.state = 'idle';
        }
      }
    }

    // Environmental collision + movement
    const inLiquid = LIQUID_BY_ID[this.world.getBlock(Math.floor(mob.x), Math.floor(mob.y + 0.3), Math.floor(mob.z))];
    if (inLiquid === 1) {
      mob.vy += 18 * dt; // buoyancy
      desiredVX *= 0.6; desiredVZ *= 0.6;
    }
    mob.vy -= 26 * dt;
    if (inLiquid === 2) mob.vy = Math.min(mob.vy, 1.5);
    if (mob.vy < -40) mob.vy = -40;

    // Accelerate horizontal velocity toward desired (with knockback override decaying)
    const accel = mob.state === 'chase' ? 12 : 8;
    if (desiredVX !== 0 || desiredVZ !== 0) {
      mob.vx += (desiredVX - mob.vx) * Math.min(1, accel * dt);
      mob.vz += (desiredVZ - mob.vz) * Math.min(1, accel * dt);
    } else {
      const friction = Math.min(1, 9 * dt);
      mob.vx -= mob.vx * friction;
      mob.vz -= mob.vz * friction;
    }

    const pos = { x: mob.x, y: mob.y, z: mob.z };
    const vel = { x: mob.vx, y: mob.vy, z: mob.vz };
    const grounded = mob._grounded ?? true;
    if (grounded && (wantJump || ((Math.abs(mob.vx) > 0.5 || Math.abs(mob.vz) > 0.5)))) {
      // Look one block ahead to hop up terrain.
      const ax = Math.floor(mob.x + Math.sin(mob.yaw) * (def.width / 2 + 0.35) + mob.vx * dt * 3);
      const az = Math.floor(mob.z + Math.cos(mob.yaw) * (def.width / 2 + 0.35) + mob.vz * dt * 3);
      const ay = Math.floor(mob.y + 0.1);
      if (SOLID_BY_ID[this.world.getBlock(ax, ay, az)] && !SOLID_BY_ID[this.world.getBlock(ax, ay + 1, az)] && !SOLID_BY_ID[this.world.getBlock(ax, ay + 2, az)]) {
        vel.y = 8.3;
      } else if (wantJump) {
        vel.y = 8.3;
      }
    }
    const res = moveEntity(this.world, pos, vel, def.width, def.height, dt);
    mob.x = pos.x; mob.y = pos.y; mob.z = pos.z;
    mob.vx = vel.x; mob.vy = vel.y; mob.vz = vel.z;
    mob._grounded = res.onGround;
    if (res.hitX || res.hitZ) {
      if (res.onGround) { mob.vx = 0; mob.vz = 0; }
      if (mob.state === 'chase' || mob.state === 'flee') {
        const aheadY = Math.floor(mob.y + 0.2);
        mob.vy = 8.3;
      }
    }
    if (mob.vy > 12) mob.vy = 12;
    if (mob.y < -20) {
      this.mobs.delete(mob.id);
      this.broadcast({ type: 'mobRemove', id: mob.id });
    }
  }

  _shootArrow(mob, target, damage) {
    const sx = mob.x, sy = mob.y + MOB_DEFS[mob.type].height * 0.8, sz = mob.z;
    const tx = target.x, ty = target.y + 1.1, tz = target.z;
    const dist = Math.hypot(tx - sx, ty - sy, tz - sz);
    const speed = 24;
    const flight = dist / speed;
    const dx = tx - sx;
    const dz = tz - sz;
    const dy = ty - sy + 0.5 * 12 * flight * flight;
    const horiz = Math.hypot(dx, dz) || 1;
    const spread = 0.035;
    const vx = (dx / flight) * (1 + (Math.random() - 0.5) * spread);
    const vz = (dz / flight) * (1 + (Math.random() - 0.5) * spread);
    const vy = (dy / flight) + (Math.random() - 0.5) * 1.2;
    const proj = {
      id: `pr${this._nextProjId++}`, kind: 'arrow', ownerId: mob.id, mobId: mob.id,
      x: sx, y: sy, z: sz, vx, vy, vz, damage: damage || 3, age: 0,
    };
    this.projectiles.set(proj.id, proj);
    this.broadcast({ type: 'projectileSpawn', projectile: this.projectileSnapshot(proj) });
    void horiz;
  }

  _tickProjectile(proj, dt) {
    proj.age += dt;
    if (proj.age > 12) return this._removeProjectile(proj.id);
    proj.vy -= 12 * dt;
    const steps = 4;
    const sdt = dt / steps;
    for (let s = 0; s < steps; s++) {
      proj.x += proj.vx * sdt;
      proj.y += proj.vy * sdt;
      proj.z += proj.vz * sdt;
      const bx = Math.floor(proj.x), by = Math.floor(proj.y), bz = Math.floor(proj.z);
      if (by < 1 || by >= WORLD_HEIGHT) return this._removeProjectile(proj.id);
      if (SOLID_BY_ID[this.world.getBlock(bx, by, bz)]) return this._removeProjectile(proj.id);
      // Hit mobs (arrows from players only; avoid owner)
      if (proj.mobId == null) {
        for (const mob of this.mobs.values()) {
          const def = MOB_DEFS[mob.type];
          const hw = def.width / 2 + 0.25;
          if (proj.x > mob.x - hw && proj.x < mob.x + hw && proj.z > mob.z - hw && proj.z < mob.z + hw && proj.y > mob.y - 0.1 && proj.y < mob.y + def.height + 0.2) {
            this.hurtMob(mob, proj.damage, proj.ownerId, proj.vx * 0.12, proj.vz * 0.12, true);
            return this._removeProjectile(proj.id);
          }
        }
      } else {
        // Mob arrow can hit any survival player except the shooter (mob ids aren't player ids)
        for (const p of this.players.values()) {
          if (!p.alive || p.gameMode === 'creative') continue;
          if (proj.x > p.x - 0.55 && proj.x < p.x + 0.55 && proj.z > p.z - 0.55 && proj.z < p.z + 0.55 && proj.y > p.y && proj.y < p.y + 2.0) {
            this.damagePlayer(p, proj.damage, 'arrow', proj.x - proj.vx, proj.z - proj.vz);
            return this._removeProjectile(proj.id);
          }
        }
      }
    }
  }

  _removeProjectile(id) {
    if (!this.projectiles.has(id)) return;
    this.projectiles.delete(id);
    this.broadcast({ type: 'projectileRemove', id });
  }

  // -------------------------------------------------------------------------
  // TNT & explosions
  // -------------------------------------------------------------------------

  igniteTnt(x, y, z, fuse = 50, byId = null, alreadyRemoved = false) {
    if (!alreadyRemoved) {
      if (this.world.getBlock(x, y, z) !== BLOCK_BY_NAME.tnt.id) return;
      this.world.setBlock(x, y, z, 0);
      this.onBlockChange?.(x, y, z, 0);
      this.broadcast({ type: 'block', x, y, z, id: 0, by: byId });
    }
    const id = `t${this._nextTntId++}`;
    const tnt = { id, x: x + 0.5, y, z: z + 0.5, fuse, by: byId };
    this.tnts.set(id, tnt);
    this.broadcast({ type: 'tntPrime', id, x: tnt.x, y: tnt.y, z: tnt.z, fuse });
  }

  _tickTnt(tnt, dt) {
    tnt.fuse--;
    tnt.y = Math.max(1, tnt.y);
    if (tnt.fuse <= 0) {
      this.tnts.delete(tnt.id);
      this._explode(tnt.x, tnt.y + 0.5, tnt.z, 4.1, 22, tnt.by);
      this.broadcast({ type: 'tntExplode', id: tnt.id });
    }
  }

  _explode(x, y, z, radius, maxDamage, sourceId = null) {
    this._spawnCache = this._spawnCache; // no-op, keep spawn stable
    const r = Math.ceil(radius);
    const changes = [];
    const chainTnt = [];
    for (let by = Math.floor(y) - r; by <= Math.floor(y) + r; by++) {
      if (by < 1 || by >= WORLD_HEIGHT) continue;
      for (let bz = Math.floor(z) - r; bz <= Math.floor(z) + r; bz++) {
        for (let bx = Math.floor(x) - r; bx <= Math.floor(x) + r; bx++) {
          const dx = bx + 0.5 - x, dy = by + 0.5 - y, dz = bz + 0.5 - z;
          const d = Math.hypot(dx, dy, dz);
          if (d > radius * (0.78 + Math.random() * 0.3)) continue;
          const id = this.world.getBlock(bx, by, bz);
          if (id === 0) continue;
          const def = BLOCK_BY_ID[id];
          if (!def || def.hardness < 0 || def.hardness > 20 || id === BLOCK_BY_NAME.obsidian.id) continue;
          if (def.liquid) continue;
          if (id === BLOCK_BY_NAME.tnt.id) { chainTnt.push([bx, by, bz]); continue; }
          if (this.world.setBlock(bx, by, bz, 0)) {
            changes.push([bx, by, bz]);
            this.onBlockChange?.(bx, by, bz, 0);
          }
        }
      }
    }
    this.broadcast({ type: 'explosion', x: round2(x), y: round2(y), z: round2(z), radius, blocks: changes, sourceId });
    for (const [bx, by, bz] of chainTnt) {
      this.igniteTnt(bx, by, bz, 10 + randInt(15), sourceId);
    }
    // Damage players
    for (const p of this.players.values()) {
      if (!p.alive || p.gameMode === 'creative') continue;
      const d = Math.hypot(p.x - x, p.y + 1 - y, p.z - z);
      if (d < radius * 2) {
        const dmg = Math.max(1, Math.round((1 - d / (radius * 2)) * maxDamage));
        this.damagePlayer(p, dmg, 'explosion', x, z);
      }
    }
    // Damage mobs
    for (const mob of [...this.mobs.values()]) {
      if (mob.id === sourceId) continue;
      const d = Math.hypot(mob.x - x, mob.y + 0.8 - y, mob.z - z);
      if (d < radius * 2) {
        const dmg = Math.max(1, Math.round((1 - d / (radius * 2)) * maxDamage));
        const def = MOB_DEFS[mob.type];
        const kn = 6 * (1 - d / (radius * 2) + 0.2);
        this.hurtMob(mob, dmg, sourceId && this.players.has(sourceId) ? sourceId : null, ((mob.x - x) / (d || 1)) * kn, ((mob.z - z) / (d || 1)) * kn, false);
      }
    }
    void (sourceId);
  }

  _clearHostiles() {
    for (const mob of [...this.mobs.values()]) {
      if (MOB_DEFS[mob.type]?.hostile) {
        this.mobs.delete(mob.id);
        this.broadcast({ type: 'mobRemove', id: mob.id });
      }
    }
  }

  _countMobs() {
    let passive = 0, hostile = 0;
    for (const m of this.mobs.values()) {
      if (MOB_DEFS[m.type]?.hostile) hostile++; else passive++;
    }
    return { passive, hostile };
  }

  _spawnCycle() {
    if (this.players.size === 0) return;
    const { passive, hostile } = this._countMobs();
    const passiveCap = Math.min(18, 6 + this.players.size * 5);
    const hostileCap = Math.min(16, 3 + this.players.size * 4);
    const isNight = this.meta.time >= 13000 && this.meta.time < 23000;
    const canHostile = this.meta.difficulty !== 'peaceful' && (isNight || this.meta.weather === 'thunder');
    const defs = [];

    if (passive < passiveCap && Math.random() < 0.35) {
      const p = [...this.players.values()][randInt(this.players.size)];
      defs.push({ type: PASSIVE_MOBS[randInt(PASSIVE_MOBS.length)], p });
    }
    if (canHostile && hostile < hostileCap && Math.random() < 0.55) {
      const p = [...this.players.values()][randInt(this.players.size)];
      if (p.alive) defs.push({ type: HOSTILE_MOBS[randInt(HOSTILE_MOBS.length)], p, hostile: true });
    }
    for (const { type, p, hostile: isHostile } of defs) {
      const spot = this._randomGroundSpot(p.x, p.z, isHostile ? 16 : 10, 30);
      if (!spot) continue;
      this.spawnMob(type, spot.x, spot.y, spot.z);
    }
  }

  // -------------------------------------------------------------------------
  // Main simulation tick (20 Hz)
  // -------------------------------------------------------------------------

  tick(dt = 0.05) {
    if (this.players.size === 0) return;
    this.tickCount++;
    this.meta.time += 1;
    if (this.meta.time >= 24000) {
      this.meta.time -= 24000;
      this.meta.day++;
    }

    // Time sync once per second
    if (this.tickCount % 20 === 0) {
      this.broadcast({ type: 'time', time: this.meta.time, day: this.meta.day });
    }

    // Night transition clears passive-only state / difficulty changes
    const isNight = this.meta.time >= 13000 && this.meta.time < 23000;
    if (!isNight && this._wasNight) {
      // Nothing mandatory; hostiles will burn at dawn.
    }
    this._wasNight = isNight;

    // Mobs
    for (const mob of [...this.mobs.values()]) {
      if (!this.mobs.has(mob.id)) continue;
      // Despawn when nobody is nearby (or hostile at peaceful)
      const def = MOB_DEFS[mob.type];
      if (this.meta.difficulty === 'peaceful' && def?.hostile) {
        this.mobs.delete(mob.id);
        this.broadcast({ type: 'mobRemove', id: mob.id });
        continue;
      }
      let nearest = Infinity;
      for (const p of this.players.values()) {
        nearest = Math.min(nearest, Math.hypot(p.x - mob.x, p.z - mob.z));
      }
      if (nearest > 78 || (mob.age > 240 && nearest > 48) || (!def.hostile && mob.age > 600 && nearest > 40)) {
        this.mobs.delete(mob.id);
        this.broadcast({ type: 'mobRemove', id: mob.id });
        continue;
      }
      this._tickMob(mob, dt);
    }

    // Projectiles
    for (const proj of [...this.projectiles.values()]) {
      this._tickProjectile(proj, dt);
    }

    // TNT
    for (const tnt of [...this.tnts.values()]) {
      this._tickTnt(tnt, dt);
    }

    // Containers (furnaces smelt while anyone is in the room)
    this._tickContainers(dt);

    // Spawn cycle every 2 seconds
    if (this.tickCount % 40 === 0) {
      this._spawnCycle();
    }

    // Snapshot mobs + projectiles at 10 Hz
    if (this.tickCount % 2 === 0) {
      this.broadcast({
        type: 'mobSync',
        mobs: [...this.mobs.values()].map((m) => this.mobSnapshot(m)),
        projectiles: [...this.projectiles.values()].map((p) => this.projectileSnapshot(p)),
        tnts: [...this.tnts.values()].map((t) => ({ id: t.id, fuse: t.fuse })),
      });
    }
  }
}
