// Main client-side game controller: sessions (singleplayer via LocalConnection,
// multiplayer via RemoteConnection), rendering input, physics, survival stats,
// block interaction, inventory/container UIs and the server message protocol.

import {
  BLOCK_BY_ID, BLOCK_BY_NAME, RECIPE_BY_KEY, MOB_DEFS, BIOME_NAMES,
  WORLD_HEIGHT, GAME_VERSION, getItemDef, getMaxStack, isValidItemId,
} from '../shared/constants.js';
import { SharedWorld, REPLACEABLE_BY_ID, SOLID_BY_ID } from '../shared/world.js';
import { moveEntity, liquidAt, isHeadInLiquid, raycastBlock, rayAABB } from '../shared/physics.js';
import {
  addItem, removeItem, consumeOne, countItem, canFitItem, canCraft, craft, recipesFor, cloneStack, makeStack,
} from '../shared/inventory.js';
import { LocalConnection, RemoteConnection } from './network.js';
import {
  listWorlds, createWorld, getWorldMeta, deleteWorld, loadWorldSave, saveWorld,
  updateWorldMeta, saveSettings, savePlayerName,
} from './save.js';

const ARMOR_SLOTS = ['head', 'chest', 'legs', 'feet'];
const ITEM_BUCKET = 268;
const ITEM_WATER_BUCKET = 269;
const ITEM_LAVA_BUCKET = 270;
const ITEM_FLINT = 272;
const ITEM_BOW = 273;
const ITEM_ARROW = 274;
const ITEM_TNT = BLOCK_BY_NAME.tnt.id;
const BLOCK_WATER = BLOCK_BY_NAME.water.id;
const BLOCK_LAVA = BLOCK_BY_NAME.lava.id;
const BLOCK_CHEST = BLOCK_BY_NAME.chest.id;
const BLOCK_FURNACE = BLOCK_BY_NAME.furnace.id;
const BLOCK_LIT_FURNACE = BLOCK_BY_NAME.lit_furnace.id;
const BLOCK_CRAFTING = BLOCK_BY_NAME.crafting_table.id;
const BLOCK_BEDROCK = BLOCK_BY_NAME.bedrock.id;

const GRAVITY = 28;
const WALK_SPEED = 4.317;
const SPRINT_SPEED = 5.612;
const SNEAK_SPEED = 1.35;
const FLY_SPEED = 10.9;
const FLY_SPRINT = 21.6;
const JUMP_VEL = 8.5;
const EYE_HEIGHT = 1.62;
const PLAYER_WIDTH = 0.6;
const PLAYER_HEIGHT = 1.8;
const REACH_SURVIVAL = 4.8;
const REACH_CREATIVE = 6.0;
const AUTOSAVE_INTERVAL = 20;
const DEATH_MESSAGES = {
  arrow: 'You were shot down.',
  explosion: 'You blew up.',
  fall: 'You hit the ground too hard.',
  lava: 'You tried to swim in lava.',
  drown: 'You drowned.',
  starve: 'You starved to death.',
  void: 'You fell out of the world.',
  zombie: 'You were slain by a Zombie.',
  skeleton: 'You were shot by a Skeleton.',
  creeper: 'You were blown up by a Creeper.',
  spider: 'You were slain by a Spider.',
  kill: 'You died.',
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const range = (a, b) => {
  const out = [];
  for (let i = a; i < b; i++) out.push(i);
  return out;
};

export class Game {
  constructor({ ui, renderer, audio, settings, playerName }) {
    this.ui = ui;
    this.renderer = renderer;
    this.audio = audio;
    this.settings = settings;
    this.playerName = playerName || 'Player';

    this.state = 'boot'; // boot | loading | playing | paused | dead | title
    this.ui.setActionHandler((name, payload, ev) => this._onAction(name, payload, ev));

    // Session/connection state.
    this.conn = null;
    this.session = null;
    this._tokenSeq = 0;
    this._connectTimer = null;
    this._panoSeq = 0;
    this._panoActive = false;
    this._panoLoading = false;
    this._panorama = null;

    // World state.
    this.world = null;
    this.worldMeta = null;
    this.spawn = { x: 0, y: 70, z: 0 };
    this.time = 1000;
    this.day = 1;
    this.weather = 'clear';
    this.difficulty = 'normal';
    this.containers = new Map();
    this.remotePlayers = new Map();
    this.mobs = new Map();
    this.projectiles = new Map();
    this.tnts = new Map();

    // Local player state.
    this.player = this._blankPlayer();
    this.inventory = new Array(36).fill(null);
    this.armorInv = new Array(4).fill(null);
    this.selected = 0;
    this.xpTotal = 0;
    this.fallDistance = 0;
    this.onGround = false;
    this.walkDist = 0;
    this.exhaustion = 0;
    this.regenTimer = 0;
    this.starveTimer = 0;
    this.lavaTimer = 0;
    this.fireTimer = 0;
    this.fireTick = 0;
    this.drownTimer = 0;
    this.voidTimer = 0;
    this.air = 1;
    this.underwater = false;
    this.inLava = false;
    this.inWater = false;
    this.flying = false;
    this.sprinting = false;
    this._sprintLatch = false;
    this._lastWDown = 0;
    this._lastSpaceDown = 0;
    this._moveAccum = 0;
    this._lastGroundY = 0;

    // Input state.
    this.keys = new Set();
    this.leftDown = false;
    this.rightDown = false;
    this._attackTimer = 0;
    this._useCooldown = 0;
    this.mining = null;
    this.bowDrawing = null;
    this.eating = null;
    this.debugVisible = false;
    this._hudAccum = 0;
    this._debugAccum = 0;
    this._lastNameShown = '';
    this._intentionalUnlock = false;
    this._pauseAt = 0;
    this._sbWarnAt = 0;

    // Modal/container state.
    this.cursorStack = null;
    this.openContainer = null;
    this.container = null;
    this.invHasTable = false;
    this._pendingContainer = null;

    // Misc UI/session bits.
    this._failHandled = false;
    this._entitiesLive = false;
    this._lastMobHurtSound = 0;
    this._lastChatCmdAt = 0;
    this._lastHeldSync = null;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this.fps = 0;
    this._fxKey = '';
    this._animMoving = false;
    this._animSpeed01 = 0;
    this.headInLava = false;
    this._saveChain = Promise.resolve();

    this._bound = {
      keydown: (e) => this._onKeyDown(e),
      keyup: (e) => this._onKeyUp(e),
      blur: () => this._clearInputs(),
      mousedown: (e) => this._onMouseDown(e),
      mouseup: (e) => this._onMouseUp(e),
      mousemove: (e) => this._onMouseMove(e),
      wheel: (e) => this._onWheel(e),
      contextmenu: (e) => this._onContextMenu(e),
      pointerlockchange: () => this._onPointerLockChange(),
      visibility: () => this._onVisibilityChange(),
    };
    window.addEventListener('keydown', this._bound.keydown);
    window.addEventListener('keyup', this._bound.keyup);
    window.addEventListener('blur', this._bound.blur);
    window.addEventListener('mouseup', this._bound.mouseup);
    window.addEventListener('mousemove', this._bound.mousemove);
    window.addEventListener('wheel', this._bound.wheel, { passive: false });
    document.addEventListener('pointerlockchange', this._bound.pointerlockchange);
    document.addEventListener('visibilitychange', this._bound.visibility);
    const canvas = this.renderer.canvas;
    canvas.addEventListener('mousedown', this._bound.mousedown);
    canvas.addEventListener('contextmenu', this._bound.contextmenu);

    this.renderer.onLightning = () => { this.audio.thunder(); };
    this.renderer.onCreeperFuse = () => { this.audio.fuse(); };
  }

  _blankPlayer() {
    return {
      id: null, name: '', x: 0.5, y: 80, z: 0.5, yaw: 0, pitch: 0,
      vx: 0, vy: 0, vz: 0, health: 20, hunger: 20, gameMode: 'survival', alive: true,
    };
  }

  // =========================================================================
  // Boot / title
  // =========================================================================

  enterTitle() {
    this._leaveSession(true);
    this.state = 'title';
    this._clearInputs();
    this.ui.hideModals();
    this.ui.updateCursor(null);
    this.cursorStack = null;
    this.ui.clearChat();
    this.ui.setChatVisible(false);
    this.ui.hideHUD();
    this.ui.setScreenFx({ underwater: false, inLava: false, lowHealth: false });
    this.ui.updateDebug('');
    this.ui.showTitle({ splash: this.ui.pickSplash() });
    this._startPanorama();
  }

  _startPanorama() {
    if (this._panoActive) return;
    if (!this._panorama) {
      const world = new SharedWorld({ seed: 'mc2web-panorama' });
      const p = world.generator.findSpawn();
      const safe = world.findSafeSpawn(p.x, p.z);
      this._panorama = { world, x: safe.x, y: safe.y, z: safe.z };
    }
    const pano = this._panorama;
    const seq = ++this._panoSeq;
    this._panoLoading = true;
    this.renderer.clearEntities();
    Promise.resolve(this.renderer.startPanorama(
      pano.world, pano.x, pano.y, pano.z,
      () => seq !== this._panoSeq || this.state !== 'title',
    )).then((ok) => {
      if (seq !== this._panoSeq) return;
      this._panoLoading = false;
      if (ok && this.state === 'title') this._panoActive = true;
    }).catch(() => {
      if (seq === this._panoSeq) this._panoLoading = false;
    });
  }

  _cancelPanorama() {
    this._panoSeq++;
    this._panoActive = false;
    this._panoLoading = false;
  }

  // =========================================================================
  // Session lifecycle
  // =========================================================================

  /** Close any active connection without touching DOM beyond clearing entities. */
  _dropConnection() {
    this._tokenSeq++;
    const conn = this.conn;
    this.conn = null;
    clearTimeout(this._connectTimer);
    this._connectTimer = null;
    if (conn && !conn.closed) {
      try { conn.close(); } catch { /* ignore */ }
    }
    this._entitiesLive = false;
    this._pendingContainer = null;
  }

  _resetSessionState() {
    this.world = null;
    this.worldMeta = null;
    this.containers = new Map();
    this.remotePlayers = new Map();
    this.mobs = new Map();
    this.projectiles = new Map();
    this.tnts = new Map();
    this.player = this._blankPlayer();
    this.inventory = new Array(36).fill(null);
    this.armorInv = new Array(4).fill(null);
    this.selected = 0;
    this.xpTotal = 0;
    this.air = 1;
    this.fallDistance = 0;
    this.onGround = false;
    this.flying = false;
    this.sprinting = false;
    this.exhaustion = 0;
    this.fireTimer = 0;
    this.lavaTimer = 0;
    this.drownTimer = 0;
    this.starveTimer = 0;
    this.regenTimer = 0;
    this.voidTimer = 0;
    this.underwater = false;
    this.inLava = false;
    this.inWater = false;
    this.mining = null;
    this.bowDrawing = null;
    this.eating = null;
    this.cursorStack = null;
    this.openContainer = null;
    this.container = null;
    this.invHasTable = false;
    this._pendingContainer = null;
    this._lastHeldSync = null;
    this._attackTimer = 0;
    this._useCooldown = 0;
    this._moveAccum = 0;
    this._hudAccum = 0;
    this._debugAccum = 0;
    this._fxKey = '';
    this.headInLava = false;
    this._animMoving = false;
    this._animSpeed01 = 0;
    this.ui.updateCursor(null);
  }

  _leaveSession(save = true) {
    const hadLocal = this.session?.kind === 'local' && this.session.started;
    if (save && hadLocal) this._saveLocalNow();
    if (this.conn?.isLocal && !this.conn.closed) {
      try { this.conn.room?.stop(); } catch { /* ignore */ }
    }
    this._dropConnection();
    this.session = null;
    this._failHandled = false;
    this._entitiesLive = false;
    if (this.world || this.renderer.world) {
      this.renderer.clearEntities();
      this.renderer.setWorld(null);
    }
    this._resetSessionState();
  }

  _beginConnectIntent(kind, id, errorOrigin) {
    this._failHandled = false;
    this._cancelPanorama();
    this.ui.hideModals();
    this.ui.updateCursor(null);
    this.cursorStack = null;
    this.openContainer = null;
    this.container = null;
    this._clearInputs();
    this.state = 'loading';
    const token = ++this._tokenSeq;
    this.session = {
      kind, id, errorOrigin, token, welcomed: false, started: false,
      basePlayTime: 0, playTime: 0, saveAccum: 0, meta: null,
    };
    return token;
  }

  async _startLocal(meta) {
    if (!meta) return;
    this._leaveSession(false);
    const token = this._beginConnectIntent('local', meta.id, 'singleplayer');
    let save = null;
    try { save = await loadWorldSave(meta.id); } catch { save = null; }
    if (token !== this._tokenSeq || !this.session) return;

    const localState = this._restoreLocalState(save);
    const dead = !!(save?.player && (save.player.alive === false || !(Number(save.player.health) > 0)));
    let savedPlayer = null;
    if (save?.player) {
      const sp = save.player;
      const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
      savedPlayer = {
        yaw: num(sp.yaw, 0),
        pitch: num(sp.pitch, 0),
        health: dead ? 20 : clamp(num(sp.health, 20), 1, 20),
        hunger: dead ? Math.max(num(sp.hunger, 10), 10) : clamp(num(sp.hunger, 20), 0, 20),
        gameMode: sp.gameMode === 'creative' ? 'creative' : 'survival',
        heldId: Number.isInteger(sp.heldId) && isValidItemId(sp.heldId) ? sp.heldId : 0,
        alive: true,
      };
      if (!dead && [sp.x, sp.y, sp.z].every((v) => Number.isFinite(Number(v)))) {
        savedPlayer.x = Number(sp.x);
        savedPlayer.y = Number(sp.y);
        savedPlayer.z = Number(sp.z);
      }
    }

    this.session.meta = { ...meta };
    this.session.basePlayTime = Number(meta.playTime) || 0;
    this.session.playTime = 0;
    this._localRestore = localState;
    this._localMeta = {
      ...meta,
      time: Number.isFinite(Number(save?.time)) ? Number(save.time) : 1000,
      day: Number.isFinite(Number(save?.day)) ? Math.max(1, Number(save.day)) : 1,
      weather: ['clear', 'rain', 'thunder'].includes(save?.weather) ? save.weather : 'clear',
      difficulty: ['peaceful', 'easy', 'normal', 'hard'].includes(save?.difficulty) ? save.difficulty : (meta.difficulty || 'normal'),
    };

    this.ui.showLoading(`Loading ${meta.name || 'world'}...`, 'Generating terrain...');
    this.ui.updateLoading(0.03, 'Generating terrain...');
    this.ui.hideHUD();
    this.ui.setChatVisible(false);
    this.ui.clearChat();

    const conn = new LocalConnection({
      meta: this._localMeta,
      diffs: Array.isArray(save?.diffs) ? save.diffs : [],
      containers: save?.containers && typeof save.containers === 'object' ? save.containers : {},
      savedPlayer,
      name: this.playerName || 'Player',
      onSaveRequest: () => { this._saveLocalNow(); },
      onMessage: (msg) => this._onMessage(msg, token),
      onError: (err) => this._connectionFailed(token, err?.message || 'Could not create local world.'),
      onClose: (info) => this._onClose(info, token),
    });
    this.conn = conn;
    try {
      conn.connect();
    } catch (err) {
      this._connectionFailed(token, err?.message || 'Could not create local world.');
      return;
    }
    if (conn.closed && token === this._tokenSeq) {
      this._connectionFailed(token, 'Could not create local world.');
    }
  }

  _restoreLocalState(save) {
    const state = {
      inventory: new Array(36).fill(null),
      armorInv: new Array(4).fill(null),
      selected: 0,
      xpTotal: 0,
    };
    if (!save || typeof save !== 'object') return state;
    const fixStack = (s, i) => {
      if (!s || typeof s !== 'object') return null;
      const id = Number(s.id);
      if (!isValidItemId(id) || id === 0) return null;
      const def = getItemDef(id);
      if (!def) return null;
      const max = getMaxStack(id);
      const count = clamp(Math.floor(Number(s.count) || 1), 1, max);
      const stack = { id, count };
      if (def.tool) {
        stack.dur = clamp(Math.floor(Number.isFinite(Number(s.dur)) ? Number(s.dur) : def.tool.durability), 1, def.tool.durability);
      }
      if (def.armor) {
        const idx = ARMOR_SLOTS.indexOf(def.armor.slot);
        if (i != null && idx !== i) {
          // mismatched armor slot: try to keep it in the inventory instead
          return { stack, misplaced: true };
        }
      }
      return { stack };
    };
    const inv = Array.isArray(save.inventory) ? save.inventory : [];
    for (let i = 0; i < 36; i++) {
      const r = fixStack(inv[i], null);
      if (r?.stack) state.inventory[i] = r.stack;
    }
    const armor = Array.isArray(save.armorInv) ? save.armorInv : [];
    for (let i = 0; i < 4; i++) {
      const r = fixStack(armor[i], i);
      if (r?.stack) state.armorInv[i] = r.stack;
      else if (r?.misplaced) addItem(state.inventory, r.stack);
    }
    state.selected = clamp(Math.floor(Number(save.selected) || 0), 0, 8);
    state.xpTotal = Math.max(0, Number(save.xpTotal) || 0);
    return state;
  }

  async _startRemote(payload) {
    const form = payload?.form || null;
    const address = String(payload?.address || form?.address || '').trim();
    const world = String(payload?.world || form?.world || '').trim();
    if (!address) {
      this.ui.toast('Enter a server address first.', 'warn');
      return;
    }
    this._leaveSession(false);
    const token = this._beginConnectIntent('remote', world || 'default', 'multiplayer');
    this.session.remote = { address, world };
    this.ui.showLoading(`Connecting to ${address}...`, 'Negotiating with the server...');
    this.ui.updateLoading(0.15, 'Connecting...');
    this.ui.hideHUD();
    this.ui.setChatVisible(false);
    this.ui.clearChat();

    const conn = new RemoteConnection({
      address,
      world,
      name: this.playerName || 'Player',
      onMessage: (msg) => this._onMessage(msg, token),
      onClose: (info) => this._onClose(info, token),
      onError: (err) => this._connectionFailed(token, err?.message || 'Could not connect to server.'),
    });
    this.conn = conn;
    clearTimeout(this._connectTimer);
    this._connectTimer = setTimeout(() => {
      if (token !== this._tokenSeq || this.session?.welcomed) return;
      this._connectionFailed(token, 'Connection timed out.');
    }, 12000);
    try {
      conn.connect();
    } catch (err) {
      this._connectionFailed(token, err?.message || 'Could not connect to server.');
    }
  }

  _connectionFailed(token, message) {
    if (token !== this._tokenSeq || this._failHandled) return;
    this._failHandled = true;
    const origin = this.session?.errorOrigin || 'title';
    clearTimeout(this._connectTimer);
    this._connectTimer = null;
    this.ui.hideLoading();
    // Close the failed transport without letting callbacks re-enter.
    const conn = this.conn;
    this.conn = null;
    this._tokenSeq++;
    if (conn && !conn.closed) { try { conn.close(); } catch { /* ignore */ } }
    this.session = null;
    this._cancelPanorama();
    this.state = 'title';
    this.ui.hideModals();
    this.ui.hideHUD();
    this.ui.setChatVisible(false);
    this.ui.clearChat();
    this.ui.setScreenFx({ underwater: false, inLava: false, lowHealth: false });
    if (this.renderer.world) {
      this.renderer.clearEntities();
      this.renderer.setWorld(null);
    }
    this._resetSessionState();
    this._showConnectError(origin, message);
  }

  async _showConnectError(origin, message) {
    const failToken = ++this._tokenSeq;
    if (origin === 'singleplayer') {
      let worlds = [];
      try { worlds = await listWorlds(); } catch { worlds = []; }
      if (failToken !== this._tokenSeq) return;
      await this.ui.showSingleplayer(worlds);
    } else if (origin === 'multiplayer') {
      await this.ui.showMultiplayer();
    } else {
      this.ui.showTitle({ splash: this.ui.pickSplash() });
      this._startPanorama();
    }
    if (failToken !== this._tokenSeq) return;
    this.state = 'title';
    this.ui.showError(message, { title: 'Connection Failed', button: 'Back' });
  }

  _onClose(info, token) {
    if (token !== this._tokenSeq) return;
    if (!this.session) return;
    if (!this.session.welcomed) {
      this._connectionFailed(token, info?.reason || 'Connection lost.');
      return;
    }
    const kind = this.session.kind;
    const reason = info?.reason && info.reason !== 'left' ? info.reason : 'Connection lost.';
    // Unexpected disconnect while in a world.
    this._unexpectedDisconnect(kind, reason);
  }

  async _unexpectedDisconnect(kind, reason) {
    this._leaveSession(false);
    this._cancelPanorama();
    this.state = 'title';
    this.ui.hideScreens();
    this.ui.showTitle({ splash: this.ui.pickSplash() });
    this._startPanorama();
    this.ui.showError(reason || 'Connection lost.', { title: 'Disconnected', button: 'Back' });
    void kind;
  }

  // =========================================================================
  // Server/protocol messages
  // =========================================================================

  _onMessage(msg, token) {
    if (token !== this._tokenSeq || !msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'welcome': return this._onWelcome(msg, token);
      case 'pong': return;
      case 'playerJoin': return this._onPlayerJoin(msg);
      case 'playerLeave': return this._onPlayerLeave(msg);
      case 'playerMove': return this._onPlayerMove(msg);
      case 'chat': return this._onChat(msg);
      case 'system': return this._onSystem(msg);
      case 'time': return this._onTime(msg);
      case 'weather': return this._onWeather(msg);
      case 'gamemode': return this._onGamemode(msg);
      case 'difficulty': return this._onDifficulty(msg);
      case 'teleport': return this._onTeleport(msg);
      case 'give': return this._onGive(msg);
      case 'heal': return this._onHeal(msg);
      case 'kill': return this._onKillMsg(msg);
      case 'respawned': return this._onRespawned(msg);
      case 'playerHurt': return this._onPlayerHurt(msg);
      case 'loot': return this._onLoot(msg);
      case 'xp': return this._onXpMsg(msg);
      case 'mobSpawn': return this._onMobSpawn(msg);
      case 'mobSync': return this._onMobSync(msg);
      case 'mobHurt': return this._onMobHurt(msg);
      case 'mobDied': return this._onMobDied(msg);
      case 'mobRemove': return this._onMobRemove(msg);
      case 'projectileSpawn': return this._onProjectileSpawn(msg);
      case 'projectileRemove': return this._onProjectileRemove(msg);
      case 'tntPrime': return this._onTntPrime(msg);
      case 'tntExplode': return this._onTntExplode(msg);
      case 'explosion': return this._onExplosion(msg);
      case 'block': return this._onBlock(msg);
      case 'containerData': return this._onContainerData(msg);
      case 'containerUpdate': return this._onContainerUpdate(msg);
      case 'containerClear': return this._onContainerClear(msg);
      default: return;
    }
  }

  _onWelcome(msg, token) {
    if (token !== this._tokenSeq || !this.session || this.session.welcomed) return;
    if (msg.protocol != null && msg.protocol !== 1) {
      this._connectionFailed(token, 'Server protocol is not supported by this client.');
      return;
    }
    clearTimeout(this._connectTimer);
    this._connectTimer = null;
    this.session.welcomed = true;

    if (this.conn?.isLocal) {
      // Freeze the in-process room while terrain preloads.
      try { this.conn.room?.stop(); } catch { /* ignore */ }
    }

    const worldInfo = msg.world || {};
    if (this.conn?.isLocal && this.conn.room?.world) {
      this.world = this.conn.room.world;
    } else {
      const world = new SharedWorld({ seed: worldInfo.seed ?? 1210 });
      world.applyDiffList(msg.diffs || []);
      this.world = world;
    }
    this.worldMeta = { ...worldInfo, seed: worldInfo.seed ?? this.world.seed };
    this.spawn = msg.spawn ? { x: msg.spawn.x, y: msg.spawn.y, z: msg.spawn.z } : { x: 0.5, y: 70, z: 0.5 };
    this.time = Number.isFinite(Number(worldInfo.time)) ? Number(worldInfo.time) : 1000;
    this.day = Number.isFinite(Number(worldInfo.day)) ? Math.max(1, Number(worldInfo.day)) : 1;
    this.weather = ['clear', 'rain', 'thunder'].includes(worldInfo.weather) ? worldInfo.weather : 'clear';
    this.difficulty = ['peaceful', 'easy', 'normal', 'hard'].includes(worldInfo.difficulty) ? worldInfo.difficulty : 'normal';
    this.containers = new Map(Object.entries(msg.containers || {}));

    const p = msg.player || {};
    this.player = {
      id: msg.playerId,
      name: p.name || this.playerName || 'Player',
      x: Number(p.x) || this.spawn.x,
      y: Number.isFinite(Number(p.y)) ? Number(p.y) : this.spawn.y,
      z: Number(p.z) || this.spawn.z,
      yaw: Number.isFinite(Number(p.yaw)) ? Number(p.yaw) : 0,
      pitch: Number.isFinite(Number(p.pitch)) ? Number(p.pitch) : 0,
      vx: 0, vy: 0, vz: 0,
      health: clamp(Number(p.health) || 20, 0, 20),
      hunger: clamp(Number.isFinite(Number(p.hunger)) ? Number(p.hunger) : 20, 0, 20),
      gameMode: p.gameMode === 'creative' ? 'creative' : 'survival',
      alive: p.alive !== false,
    };
    if (this.player.alive && this.player.health <= 0) this.player.health = 20;
    if (!this.player.alive) {
      // Dead saves reload as full-health at spawn; live disconnects shouldn't happen.
      this.player.alive = true;
      this.player.health = 20;
      this.player.hunger = Math.max(this.player.hunger, 10);
    }

    if (this.conn?.isLocal && this._localRestore) {
      this.inventory = this._localRestore.inventory;
      this.armorInv = this._localRestore.armorInv;
      this.selected = this._localRestore.selected;
      this.xpTotal = this._localRestore.xpTotal;
    } else {
      this.inventory = new Array(36).fill(null);
      this.armorInv = new Array(4).fill(null);
      this.selected = 0;
      this.xpTotal = 0;
    }
    this._localRestore = null;

    this.remotePlayers = new Map();
    for (const op of msg.players || []) {
      if (op && op.id != null && op.id !== this.player.id) this.remotePlayers.set(op.id, { ...op });
    }
    this.mobs = new Map();
    for (const m of msg.mobs || []) if (m && m.id != null) this.mobs.set(m.id, { ...m });
    this.projectiles = new Map();
    for (const pr of msg.projectiles || []) if (pr && pr.id != null) this.projectiles.set(pr.id, { ...pr });
    this.tnts = new Map();
    for (const t of msg.tnts || []) if (t && t.id != null) this.tnts.set(t.id, { ...t });

    this.fallDistance = 0;
    this.onGround = false;
    this.flying = false;
    this.sprinting = false;
    this.air = 1;
    this.exhaustion = 0;
    this.fireTimer = 0;
    this.lavaTimer = 0;
    this.drownTimer = 0;
    this.starveTimer = 0;
    this.regenTimer = 0;
    this.voidTimer = 0;

    this.ui.setSessionInfo({
      mode: this.conn?.isLocal ? 'Singleplayer' : 'Multiplayer',
      worldName: this.worldMeta.name || 'World',
      seed: this.worldMeta.seed,
      gameMode: this.player.gameMode,
      difficulty: this.difficulty,
    });

    this._loadAndBegin(msg, token);
  }

  async _loadAndBegin(msg, token) {
    if (token !== this._tokenSeq || !this.world) return;
    this.state = 'loading';
    this._entitiesLive = false;
    const worldName = this.worldMeta?.name || 'world';
    this.ui.showLoading(`Loading ${worldName}...`, 'Building terrain...');
    this.ui.updateLoading(0.04, 'Generating terrain...');
    this.ui.hideHUD();
    this.ui.setChatVisible(false);

    this.renderer.clearEntities();
    this.renderer.setWorld(this.world);
    const radius = clamp(Number(this.settings.renderDistance) || 6, 2, 12);
    // Preload a reasonable radius quickly; remaining chunks stream in during play.
    const loadRadius = Math.min(radius, 6);
    let ok = false;
    try {
      ok = await this.renderer.preloadArea(
        this.world, this.player.x, this.player.z, loadRadius,
        (done, total) => {
          if (token !== this._tokenSeq) return;
          const frac = total > 0 ? 0.04 + 0.92 * (done / total) : 0.5;
          this.ui.updateLoading(frac, `Building terrain ${done}/${total} chunks`);
        },
        () => token !== this._tokenSeq,
      );
    } catch (err) {
      console.error('[Game] terrain preload failed', err);
      ok = false;
    }
    if (token !== this._tokenSeq || !ok) return;
    this.ui.updateLoading(1, 'Spawning...');
    this._beginPlay(token);
  }

  _beginPlay(token) {
    if (token !== this._tokenSeq || !this.world) return;
    const s = this.session;
    if (!s) return;
    s.started = true;
    this.state = 'playing';
    this._entitiesLive = true;
    this._failHandled = false;

    this.renderer.mode = 'game';
    this.renderer.radius = clamp(Number(this.settings.renderDistance) || 6, 2, 12);
    this.renderer.setFov(Number(this.settings.fov) || 75);
    this.renderer.worldTime = this.time;
    this.renderer.setEnv({ time: this.time, day: this.day, weather: this.weather, underwater: false, inLava: false });
    this.renderer.setLocalPlayerId(this.player.id);
    this.renderer.clearEntities();

    if (this.conn?.isLocal) {
      try { this.conn.room?.start(); } catch { /* ignore */ }
    }

    // Apply any entities received in the welcome snapshot.
    for (const p of this.remotePlayers.values()) this.renderer.upsertOtherPlayer(p);
    for (const m of this.mobs.values()) this.renderer.upsertMob(m);
    if (this.projectiles.size) this.renderer.syncProjectiles([...this.projectiles.values()]);
    for (const t of this.tnts.values()) {
      if (t.x != null) this.renderer.spawnTnt(t);
    }

    this.ui.hideLoading();
    this.ui.hideScreens();
    this.ui.hideModals();
    this.ui.updateCursor(null);
    this.cursorStack = null;
    this.ui.showHUD();
    this.ui.setChatVisible(true);
    this.audio.setRain(this.weather === 'thunder' ? 1 : this.weather === 'rain' ? 0.55 : 0);

    this._lastNameShown = '';
    this._syncHeld(true);
    this._refreshHud();
    this._sendMove(true);
    this._requestLock();
    if (s.kind === 'local' && this.worldMeta) {
      this.difficulty = s.meta?.difficulty || this.difficulty;
    }
    this.ui.setSessionInfo({
      mode: s.kind === 'local' ? 'Singleplayer' : 'Multiplayer',
      worldName: this.worldMeta?.name || 'World',
      seed: this.worldMeta?.seed,
      gameMode: this.player.gameMode,
      difficulty: this.difficulty,
    });
  }

  // =========================================================================
  // Local saving
  // =========================================================================

  _saveLocalNow() {
    const s = this.session;
    const room = this.conn?.room;
    if (!s || s.kind !== 'local' || !s.started || !room || !this.world || this.conn?.closed) return;
    const meta = s.meta || {};
    const id = s.id;
    const containers = {};
    for (const [k, c] of room.containers || []) {
      containers[k] = {
        type: c.type,
        slots: (c.slots || []).map((st) => (st ? { ...st } : null)),
        ...(c.type === 'furnace' ? { burn: c.burn || 0, burnMax: c.burnMax || 0, cook: c.cook || 0 } : {}),
      };
    }
    const playTime = (Number(s.basePlayTime) || 0) + Math.max(0, Number(s.playTime) || 0);
    const data = {
      version: 1,
      diffs: room.world.diffList(),
      containers,
      player: {
        x: this.player.x, y: this.player.y, z: this.player.z,
        yaw: this.player.yaw, pitch: this.player.pitch,
        health: this.player.health, hunger: this.player.hunger,
        gameMode: this.player.gameMode, heldId: this._heldId(), alive: this.player.alive,
      },
      inventory: this.inventory.map((st) => (st ? { ...st } : null)),
      armorInv: this.armorInv.map((st) => (st ? { ...st } : null)),
      selected: this.selected,
      xpTotal: this.xpTotal,
      time: room.meta.time,
      day: room.meta.day,
      weather: room.meta.weather,
      difficulty: room.meta.difficulty,
      playTime,
    };
    const metaPatch = {
      time: room.meta.time, day: room.meta.day, weather: room.meta.weather,
      difficulty: room.meta.difficulty, gameMode: this.player.gameMode, playTime,
    };
    const run = async () => {
      await saveWorld(id, data);
      await updateWorldMeta(id, metaPatch);
    };
    this._saveChain = (this._saveChain || Promise.resolve()).then(run).catch((err) => {
      console.warn('[Game] save failed', err);
    });
    return this._saveChain;
  }

  onPageHide() {
    if (this.session?.kind === 'local' && this.session.started) this._saveLocalNow();
  }

  _onVisibilityChange() {
    if (document.visibilityState === 'hidden') this.onPageHide();
  }

  // =========================================================================
  // UI action dispatcher
  // =========================================================================

  _onAction(name, payload = {}) {
    switch (name) {
      case 'openSingleplayer':
        this.audio.click?.();
        this.ui.showSingleplayer();
        return;
      case 'backToTitle':
        this.enterTitle();
        return;
      case 'createWorld': {
        const form = payload.form || {};
        const seedText = String(form.seed || '').trim();
        const seed = seedText || String(Math.floor(Math.random() * 2147483647));
        createWorld({
          name: form.name || 'New World',
          seed,
          gameMode: form.gameMode === 'creative' ? 'creative' : 'survival',
          difficulty: form.difficulty || 'normal',
        }).then((meta) => {
          if (meta) this._startLocal(meta);
        }).catch((err) => {
          this.ui.setScreenNote('world-note', `Could not create world: ${err?.message || err}`, 'error');
        });
        return;
      }
      case 'playWorld': {
        const id = payload.id;
        if (!id) return;
        getWorldMeta(id).then((meta) => {
          if (!meta) {
            this.ui.setScreenNote('world-note', 'That world no longer exists.', 'error');
            return;
          }
          this._startLocal(meta);
        });
        return;
      }
      case 'deleteWorld': {
        const id = payload.id;
        if (!id) return;
        deleteWorld(id).then(async () => {
          let worlds = [];
          try { worlds = await listWorlds(); } catch { worlds = []; }
          if (this.ui.screen === 'singleplayer') await this.ui.showSingleplayer(worlds);
          this.ui.toast('World deleted.');
        });
        return;
      }
      case 'openMultiplayer':
        this.audio.click?.();
        this.ui.showMultiplayer();
        return;
      case 'joinServer':
        this._startRemote(payload);
        return;
      case 'openSettings':
        this.ui.showSettings(this.settings);
        return;
      case 'openControls':
        this.ui.showControls();
        return;
      case 'closeModal':
        this._closeModal();
        return;
      case 'settingChange':
        this._applySetting(payload.key, payload.value);
        return;
      case 'playerName':
        this.playerName = String(payload.value || '');
        savePlayerName(this.playerName);
        return;
      case 'resume':
        this._resume();
        return;
      case 'saveQuit':
        this._quitToTitle();
        return;
      case 'respawn':
        this._requestRespawn();
        return;
      case 'chatSend':
        this._sendChat(payload.text);
        return;
      case 'chatCancel':
        this._requestLock();
        return;
      case 'slotClick':
        this._handleSlotClick(payload);
        return;
      case 'craftRecipe':
        this._handleCraft(payload);
        return;
      case 'creativePick':
        this._handleCreativePick(payload);
        return;
      default:
        return;
    }
  }

  _applySetting(key, value) {
    if (!this.settings) this.settings = {};
    this.settings[key] = value;
    saveSettings(this.settings);
    switch (key) {
      case 'renderDistance':
        this.renderer.radius = clamp(Number(value) || 6, 2, 12);
        break;
      case 'fov':
        this.renderer.setFov(Number(value) || 75);
        break;
      case 'volume':
        this.audio.setVolume(clamp(Number(value) || 0, 0, 100) / 100);
        break;
      case 'showFps':
        this._debugAccum = 1;
        break;
      default:
        break;
    }
  }

  _quitToTitle() {
    const isLocal = this.session?.kind === 'local';
    if (isLocal && this.session?.started) this._saveLocalNow();
    if (isLocal) {
      const meta = this.session.meta;
      this.ui.toast(meta ? `Saved "${meta.name}".` : 'World saved.');
    }
    this.enterTitle();
  }

  _requestRespawn() {
    if (this.state !== 'dead') return;
    this.conn?.send({ type: 'respawn' });
  }

  // =========================================================================
  // Pause / resume / death
  // =========================================================================

  _pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this._pauseAt = performance.now();
    this._clearInputs();
    if (this.conn?.isLocal) {
      try { this.conn.room?.stop(); } catch { /* ignore */ }
    }
    this._releaseLock();
    if (this.conn?.isLocal && this.session?.kind === 'local') this._saveLocalNow();
    this.ui.showPause();
    this.audio.open?.();
  }

  _resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.ui.hideScreens();
    this.ui.hideModals();
    if (this.conn?.isLocal) {
      try { this.conn.room?.start(); } catch { /* ignore */ }
    }
    this.audio.close?.();
    this._requestLock();
  }

  _die(source = 'generic', message = null) {
    if (this.state === 'dead') return;
    this.player.alive = false;
    this.player.health = 0;
    this._clearInputs();
    this._stopMining();
    this._releaseLock();
    if (this.cursorStack) {
      this._returnCursor(false);
      this.cursorStack = null;
      this.ui.updateCursor(null);
    }
    if (this.ui.modal) {
      this.ui.hideModals();
      this.ui.updateCursor(null);
      this.cursorStack = null;
      this.openContainer = null;
      this.container = null;
    }
    this.renderer.highlight.visible = false;
    this.renderer.breakBox.visible = false;
    this.state = 'dead';
    this._sendMove(true);
    this.audio.death?.();
    this.ui.hideHUD();
    this.ui.setChatVisible(false);
    this.ui.setScreenFx({ underwater: false, inLava: false, lowHealth: false });
    const minutes = Math.floor(((this.session?.basePlayTime || 0) + (this.session?.playTime || 0)) / 60);
    const stats = `Day ${this.day} · Score ${Math.floor(this.xpTotal)} · Played ${minutes}m`;
    const text = message || DEATH_MESSAGES[source] || 'You died.';
    this.ui.showDeath({ message: text, stats });
  }

  // =========================================================================
  // Message handlers (split across the protocol)
  // =========================================================================

  _onPlayerJoin(msg) {
    const p = msg.player;
    if (!p || p.id == null || p.id === this.player.id) return;
    this.remotePlayers.set(p.id, { ...p });
    if (this._entitiesLive) this.renderer.upsertOtherPlayer(p);
  }

  _onPlayerLeave(msg) {
    if (msg.id === this.player.id) return;
    this.remotePlayers.delete(msg.id);
    if (this._entitiesLive) this.renderer.removeOtherPlayer(msg.id);
  }

  _onPlayerMove(msg) {
    if (msg.id === this.player.id) return;
    let p = this.remotePlayers.get(msg.id);
    if (p) {
      Object.assign(p, msg);
    } else if (msg.x != null) {
      p = { ...msg };
      this.remotePlayers.set(msg.id, p);
      if (this._entitiesLive) this.renderer.upsertOtherPlayer(p);
      return;
    } else {
      return;
    }
    if (this._entitiesLive) this.renderer.moveOtherPlayer(msg);
  }

  _onChat(msg) {
    if (!msg.from) this.ui.pushChat({ text: msg.text, kind: 'me' });
    else this.ui.pushChat({ from: msg.from, text: msg.text, kind: 'chat' });
  }

  _onSystem(msg) {
    const kind = msg.level === 'error' ? 'error' : msg.level === 'success' ? 'success' : 'system';
    this.ui.pushChat({ text: msg.text, kind });
  }

  _onTime(msg) {
    if (Number.isFinite(Number(msg.time))) this.time = Number(msg.time);
    if (Number.isFinite(Number(msg.day))) this.day = Math.max(1, Math.floor(Number(msg.day)));
  }

  _onWeather(msg) {
    const w = ['clear', 'rain', 'thunder'].includes(msg.weather) ? msg.weather : 'clear';
    this.weather = w;
    if (this.state === 'playing' || this.state === 'paused' || this.state === 'dead') {
      this.audio.setRain(w === 'thunder' ? 1 : w === 'rain' ? 0.55 : 0);
    }
  }

  _onGamemode(msg) {
    const mode = msg.gameMode === 'creative' ? 'creative' : 'survival';
    this.player.gameMode = mode;
    this.flying = false;
    this.sprinting = false;
    this._sprintLatch = false;
    if (mode === 'creative') {
      this.player.health = 20;
      this.player.hunger = 20;
      this.player.alive = true;
      this.air = 1;
      this.fireTimer = 0;
      this.fireTick = 0;
      this.exhaustion = 0;
    } else {
      this.player.health = Math.max(1, this.player.health);
    }
    this.ui.setSessionInfo({ gameMode: mode });
    this.ui.toast(`Game mode set to ${mode === 'creative' ? 'Creative' : 'Survival'}.`);
    this._syncHeld(true);
    this._sendMove(true);
    this._refreshHud();
    this._refreshInventoryUi();
  }

  _onDifficulty(msg) {
    if (['peaceful', 'easy', 'normal', 'hard'].includes(msg.difficulty)) {
      this.difficulty = msg.difficulty;
      this.ui.setSessionInfo({ difficulty: this.difficulty });
    }
  }

  _onTeleport(msg) {
    const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z);
    if (![x, y, z].every(Number.isFinite)) return;
    this.player.x = x; this.player.y = y; this.player.z = z;
    this.player.vx = 0; this.player.vy = 0; this.player.vz = 0;
    this.fallDistance = 0;
    this.onGround = false;
    this._stopMining();
    this._sendMove(true);
  }

  _onGive(msg) {
    const id = Number(msg.item);
    const count = clamp(Math.floor(Number(msg.count) || 1), 1, 64);
    const def = getItemDef(id);
    if (!def) return;
    const left = addItem(this.inventory, id, count);
    const added = count - left;
    if (added > 0) {
      this.audio.pop?.();
      this.ui.toast(`Received ${added} × ${def.display || def.name}`);
    }
    if (left > 0) this.ui.toast('Inventory full!', 'warn');
    this._syncHeld(true);
    this._refreshHud();
    this._refreshInventoryUi();
  }

  _onHeal() {
    if (this.player.gameMode === 'creative') return;
    this.player.health = 20;
    this.player.hunger = 20;
    this.player.alive = true;
    this.air = 1;
    this.exhaustion = 0;
    this.fireTimer = 0;
    this.fireTick = 0;
    this._refreshHud();
    this._refreshInventoryUi();
  }

  _onKillMsg() {
    if (this.state === 'dead') return;
    this.player.alive = false;
    this.player.health = 0;
    this._die('kill', 'You died.');
  }

  _onRespawned(msg) {
    const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z);
    const sp = this.spawn || { x: 0.5, y: 80, z: 0.5 };
    this.player.x = Number.isFinite(x) ? x : sp.x;
    this.player.y = Number.isFinite(y) ? y : sp.y;
    this.player.z = Number.isFinite(z) ? z : sp.z;
    this.player.vx = 0; this.player.vy = 0; this.player.vz = 0;
    this.player.health = 20;
    this.player.hunger = Math.max(this.player.hunger, 10);
    this.player.alive = true;
    this.air = 1;
    this.fallDistance = 0;
    this.fireTimer = 0;
    this.fireTick = 0;
    this.lavaTimer = 0;
    this.drownTimer = 0;
    this.starveTimer = 0;
    this.exhaustion = 0;
    this.onGround = false;
    this._clearInputs();
    this.ui.hideModals();
    this.ui.updateCursor(null);
    this.cursorStack = null;
    this.openContainer = null;
    this.container = null;
    this.ui.hideScreens();
    this.ui.hideLoading();
    this.ui.showHUD();
    this.ui.setChatVisible(true);
    this.state = 'playing';
    this._sendMove(true);
    this._refreshHud();
    this.audio.pop?.();
    this._requestLock();
  }

  _onPlayerHurt(msg) {
    if (this.player.gameMode === 'creative') return;
    const prev = this.player.health;
    const amount = Number(msg.amount) || 0;
    const h = Number.isFinite(Number(msg.health)) ? clamp(Number(msg.health), 0, 20) : Math.max(0, prev - amount);
    if (h < prev) {
      this.player.health = h;
      this.ui.flashHurt();
      this.audio.hurt?.();
      this.renderer.addShake(0.35);
      const fx = Number.isFinite(Number(msg.fromX)) ? Number(msg.fromX) : this.player.x - 1;
      const fz = Number.isFinite(Number(msg.fromZ)) ? Number(msg.fromZ) : this.player.z;
      let dx = this.player.x - fx, dz = this.player.z - fz;
      const len = Math.hypot(dx, dz);
      if (len > 0.01) {
        dx /= len; dz /= len;
        this.player.vx += dx * 4.2;
        this.player.vz += dz * 4.2;
        if (this.onGround) this.player.vy = Math.max(this.player.vy, 3.4);
      }
      this._refreshHud();
    }
    if (h <= 0) {
      this.player.health = 0;
      this.player.alive = false;
      this._die(msg.source || 'generic');
    }
  }

  _onLoot(msg) {
    const drops = Array.isArray(msg.drops) ? msg.drops : [];
    let gained = 0;
    let full = false;
    const names = [];
    for (const d of drops) {
      const id = Number(d?.id);
      const count = Math.max(1, Math.floor(Number(d?.count) || 1));
      const def = getItemDef(id);
      if (!def) continue;
      const left = addItem(this.inventory, id, count);
      const added = count - left;
      if (added > 0) {
        gained += added;
        names.push(`${added} × ${def.display || def.name}`);
      }
      if (left > 0) full = true;
    }
    if (gained > 0) {
      this.audio.pop?.();
      this.ui.toast(`Picked up ${names.join(', ')}`);
    }
    if (full) this.ui.toast('Inventory full!', 'warn');
    if (gained > 0) {
      this._syncHeld(true);
      this._refreshHud();
      this._refreshInventoryUi();
    }
  }

  _onXpMsg(msg) {
    const amount = Number(msg.amount);
    if (Number.isFinite(amount) && amount > 0) this._addXp(amount);
  }

  _onMobSpawn(msg) {
    const m = msg.mob;
    if (!m || m.id == null) return;
    this.mobs.set(m.id, { ...m });
    if (this._entitiesLive) this.renderer.upsertMob(m);
  }

  _onMobSync(msg) {
    if (Array.isArray(msg.mobs)) {
      const seen = new Set();
      for (const m of msg.mobs) {
        if (!m || m.id == null) continue;
        seen.add(m.id);
        const cur = this.mobs.get(m.id);
        if (cur) Object.assign(cur, m);
        else this.mobs.set(m.id, { ...m });
        if (this._entitiesLive) this.renderer.upsertMob(m);
      }
      for (const id of [...this.mobs.keys()]) {
        if (!seen.has(id)) {
          this.mobs.delete(id);
          if (this._entitiesLive) this.renderer.removeMobView(id);
        }
      }
    }
    if (Array.isArray(msg.projectiles)) {
      const seen = new Set();
      for (const p of msg.projectiles) {
        if (!p || p.id == null) continue;
        seen.add(p.id);
        this.projectiles.set(p.id, { ...p });
      }
      for (const id of [...this.projectiles.keys()]) {
        if (!seen.has(id)) {
          this.projectiles.delete(id);
          if (this._entitiesLive) this.renderer.removeProjectile(id);
        }
      }
      if (this._entitiesLive) this.renderer.syncProjectiles(msg.projectiles);
    }
    if (Array.isArray(msg.tnts)) {
      const known = [];
      for (const t of msg.tnts) {
        if (!t || t.id == null) continue;
        const cur = this.tnts.get(t.id);
        if (cur) {
          if (typeof t.fuse === 'number') cur.fuse = t.fuse;
          known.push(t);
        } else if (typeof t.x === 'number') {
          this.tnts.set(t.id, { ...t });
          known.push(t);
        }
      }
      if (this._entitiesLive) this.renderer.syncTnts(known);
    }
  }

  _onMobHurt(msg) {
    const m = this.mobs.get(msg.id);
    if (m && Number.isFinite(Number(msg.hp))) m.hp = Number(msg.hp);
    if (this._entitiesLive) this.renderer.hurtMobView(msg.id, Number(msg.hp));
    const now = performance.now();
    if (m && now - this._lastMobHurtSound > 130) {
      const d = Math.hypot(m.x - this.player.x, m.y - this.player.y, m.z - this.player.z);
      if (d < 22) {
        this._lastMobHurtSound = now;
        this.audio.mobHurt?.(m.type);
      }
    }
  }

  _onMobDied(msg) {
    const m = this.mobs.get(msg.id);
    const type = msg.mobType || m?.type || 'pig';
    this.mobs.delete(msg.id);
    if (this._entitiesLive) this.renderer.killMobView(msg.id, msg.x, msg.y, msg.z, type);
    if (!msg.exploded) {
      const d = Math.hypot((msg.x ?? m?.x ?? 0) - this.player.x, (msg.y ?? m?.y ?? 0) - this.player.y, (msg.z ?? m?.z ?? 0) - this.player.z);
      if (d < 26) this.audio.mobDeath?.(type);
    }
  }

  _onMobRemove(msg) {
    this.mobs.delete(msg.id);
    if (this._entitiesLive) this.renderer.removeMobView(msg.id);
  }

  _onProjectileSpawn(msg) {
    const p = msg.projectile;
    if (!p || p.id == null) return;
    this.projectiles.set(p.id, { ...p });
    if (this._entitiesLive) this.renderer.spawnProjectile(p);
  }

  _onProjectileRemove(msg) {
    this.projectiles.delete(msg.id);
    if (this._entitiesLive) this.renderer.removeProjectile(msg.id);
  }

  _onTntPrime(msg) {
    const t = { id: msg.id, x: Number(msg.x), y: Number(msg.y), z: Number(msg.z), fuse: Number(msg.fuse) || 55 };
    this.tnts.set(t.id, t);
    if (this._entitiesLive) {
      this.renderer.spawnTnt(t);
      const d = Math.hypot(t.x - this.player.x, t.y - this.player.y, t.z - this.player.z);
      if (d < 20) this.audio.fuse?.();
    }
  }

  _onTntExplode(msg) {
    this.tnts.delete(msg.id);
    if (this._entitiesLive) this.renderer.removeTnt(msg.id);
  }

  _onExplosion(msg) {
    const x = Number(msg.x) || 0, y = Number(msg.y) || 0, z = Number(msg.z) || 0;
    const radius = clamp(Number(msg.radius) || 4, 0.5, 12);
    if (this.world && Array.isArray(msg.blocks)) {
      for (const b of msg.blocks) {
        if (!Array.isArray(b) || b.length < 3) continue;
        const bx = b[0] | 0, by = b[1] | 0, bz = b[2] | 0;
        this.world.setBlock(bx, by, bz, 0);
        this.renderer.markDirty(bx, by, bz);
      }
    }
    if (!this._entitiesLive) return;
    this.renderer.spawnExplosion(x, y, z, radius);
    this.audio.explosion?.();
    this.renderer.addFlash(0.3);
    const d = Math.hypot(this.player.x - x, this.player.y + 1 - y, this.player.z - z);
    const reach = radius * 3.2 + 4;
    if (d < reach) this.renderer.addShake(clamp(1.3 * (1 - d / reach), 0.15, 1.3));
  }

  _onBlock(msg) {
    if (!this.world) return;
    const x = msg.x | 0, y = msg.y | 0, z = msg.z | 0;
    const id = msg.id | 0;
    if (!Number.isInteger(msg.x) || !Number.isInteger(msg.y) || !Number.isInteger(msg.z)) return;
    if (!BLOCK_BY_ID[id]) return;
    const self = msg.by === this.player.id;
    const old = this.world.getBlock(x, y, z);
    if (this.conn?.isLocal) {
      // Local Room mutates the shared world before broadcasting, so just refresh meshes.
      this.world.setBlock(x, y, z, id);
      this.renderer.markDirty(x, y, z);
      return;
    }
    if (old === id) return;
    this.world.setBlock(x, y, z, id);
    this.renderer.markDirty(x, y, z);
    if (self || !this._entitiesLive) return;
    const d = Math.hypot(x + 0.5 - this.player.x, y + 0.5 - this.player.y, z + 0.5 - this.player.z);
    if (d > 24) return;
    const def = BLOCK_BY_ID[id] || BLOCK_BY_ID[old];
    if (id === 0) {
      if (old) this.renderer.spawnBlockBreak(x + 0.5, y, z + 0.5, old, 10);
      if (d < 18 && BLOCK_BY_ID[old]) this.audio.breakBlock?.(BLOCK_BY_ID[old].sound || 'stone');
    } else if (def) {
      if (d < 18) this.audio.placeBlock?.(def.sound || 'stone');
    }
  }

  // ---- Containers ---------------------------------------------------------

  _onContainerData(msg) {
    if (!['chest', 'furnace'].includes(msg.type)) return;
    const x = msg.x | 0, y = msg.y | 0, z = msg.z | 0;
    const size = msg.type === 'chest' ? 27 : 3;
    const slots = new Array(size).fill(null);
    if (Array.isArray(msg.slots)) {
      for (let i = 0; i < size; i++) {
        const s = msg.slots[i];
        if (s && typeof s === 'object') slots[i] = { ...s };
      }
    }
    this.container = {
      x, y, z, type: msg.type, slots,
      burn: Number(msg.burn) || 0,
      burnMax: Number(msg.burnMax) || 0,
      cook: Number(msg.cook) || 0,
    };
    this.openContainer = { x, y, z, type: msg.type };
    this._pendingContainer = null;
    this._clearInputs();
    this._stopMining();
    this._releaseLock();
    this.audio.open?.();
    if (msg.type === 'chest') this.ui.showChest(this._chestVm());
    else this.ui.showFurnace(this._furnaceVm());
  }

  _onContainerUpdate(msg) {
    const c = this.openContainer;
    if (!c || c.x !== (msg.x | 0) || c.y !== (msg.y | 0) || c.z !== (msg.z | 0) || c.type !== msg.type) return;
    if (!this.container) return;
    const size = c.type === 'chest' ? 27 : 3;
    const slots = new Array(size).fill(null);
    if (Array.isArray(msg.slots)) {
      for (let i = 0; i < size; i++) {
        const s = msg.slots[i];
        if (s && typeof s === 'object') slots[i] = { ...s };
      }
    }
    this.container.slots = slots;
    if (c.type === 'furnace') {
      this.container.burn = Number(msg.burn) || 0;
      this.container.burnMax = Number(msg.burnMax) || 0;
      this.container.cook = Number(msg.cook) || 0;
    }
    if (this.ui.modal === 'chest') this.ui.showChest(this._chestVm());
    else if (this.ui.modal === 'furnace') this.ui.showFurnace(this._furnaceVm());
  }

  _onContainerClear(msg) {
    const key = `${msg.x | 0},${msg.y | 0},${msg.z | 0}`;
    this.containers.delete(key);
    const c = this.openContainer;
    const isOpen = !!c && c.x === (msg.x | 0) && c.y === (msg.y | 0) && c.z === (msg.z | 0);
    if (isOpen) {
      if (this.ui.modal === 'chest' || this.ui.modal === 'furnace') {
        this.openContainer = null;
        this.container = null;
        this._returnCursor(false);
        this.ui.hideModals();
        this.ui.updateCursor(null);
        this.cursorStack = null;
        if (this.state === 'playing') this._requestLock();
      }
    }
    const slots = Array.isArray(msg.slots) ? msg.slots : [];
    if (slots.length && msg.by === this.player.id) {
      let total = 0;
      let full = false;
      for (const s of slots) {
        if (!s || !s.id) continue;
        const left = addItem(this.inventory, { ...s });
        total += s.count - left;
        if (left > 0) full = true;
      }
      if (total > 0) {
        this.audio.pop?.();
        this.ui.toast(`Collected ${total} item${total === 1 ? '' : 's'} from the container.`);
        this._syncHeld(true);
        this._refreshHud();
        this._refreshInventoryUi();
      }
      if (full) this.ui.toast('Inventory full — some items were lost.', 'warn');
    }
  }

  // =========================================================================
  // Input
  // =========================================================================

  _requestLock() {
    if (this.state !== 'playing') return;
    if (this.ui.modal || this.ui.isChatOpen()) return;
    const canvas = this.renderer.canvas;
    if (!canvas || document.pointerLockElement === canvas) return;
    if (typeof canvas.requestPointerLock !== 'function') return;
    try {
      const p = canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch { /* pointer lock unavailable (e.g. headless) */ }
  }

  _releaseLock() {
    if (!document.pointerLockElement) return;
    this._intentionalUnlock = true;
    try { document.exitPointerLock?.(); } catch { /* ignore */ }
  }

  _onPointerLockChange() {
    const locked = document.pointerLockElement === this.renderer.canvas;
    if (locked) { this._intentionalUnlock = false; return; }
    if (this._intentionalUnlock) { this._intentionalUnlock = false; return; }
    if (this.state === 'playing' && !this.ui.modal && !this.ui.isChatOpen()) {
      this._pause();
    }
  }

  _clearInputs() {
    this.keys.clear();
    this.leftDown = false;
    this.rightDown = false;
    this._sprintLatch = false;
    this._lastWDown = 0;
    this._lastSpaceDown = 0;
    this.eating = null;
    this.bowDrawing = null;
    this.sprinting = false;
    this.mining = null;
    if (this.renderer?.breakBox) this.renderer.breakBox.visible = false;
  }

  _stopMining() {
    this.mining = null;
    if (this.renderer?.breakBox) this.renderer.breakBox.visible = false;
  }

  _selectSlot(i) {
    const n = Math.max(0, Math.min(8, i | 0));
    if (n === this.selected) return;
    this.selected = n;
    if (this.eating && this.eating.slot !== n) this.eating = null;
    if (this.bowDrawing) this.bowDrawing = null;
    this._syncHeld(true);
    this._refreshHud();
  }

  _onKeyDown(e) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.defaultPrevented) return;
    if (this.ui.isChatOpen()) return;
    const code = e.code || '';
    const modal = this.ui.modal;

    if (code === 'F3' || e.key === 'F3') {
      if (!e.repeat && (this.state === 'playing' || this.state === 'paused' || this.state === 'dead')) {
        e.preventDefault();
        this.debugVisible = !this.debugVisible;
        this._debugAccum = 1;
      }
      return;
    }

    if (modal) {
      if (e.code === 'Escape' || e.key === 'Escape') {
        e.preventDefault();
        if (!e.repeat) this._closeModal();
        return;
      }
      if ((e.code === 'KeyE' || e.key === 'e' || e.key === 'E') && !e.repeat) {
        if (modal === 'inventory' || modal === 'furnace' || modal === 'chest') {
          e.preventDefault();
          this._closeModal();
        }
      }
      return;
    }

    if (this.state === 'paused') {
      if (e.code === 'Escape' || e.key === 'Escape') {
        e.preventDefault();
        if (!e.repeat) this._resume();
      }
      return;
    }
    if (this.state !== 'playing') return;

    if (e.code === 'Escape' || e.key === 'Escape') {
      e.preventDefault();
      if (!e.repeat) this._pause();
      return;
    }
    if ((code === 'KeyE' || e.key === 'e' || e.key === 'E') && !e.repeat) {
      e.preventDefault();
      this._openInventory();
      return;
    }
    if (code === 'KeyT' || code === 'Slash' || e.key === '/' || (!code && (e.key === 't' || e.key === 'T'))) {
      e.preventDefault();
      if (e.repeat) return;
      this._releaseLock();
      this._clearInputs();
      this._stopMining();
      this.ui.showChatInput(e.key === '/' ? '/' : '');
      return;
    }

    if (code.startsWith('Digit') && code.length === 6) {
      const d = Number(code.slice(5));
      if (d >= 1 && d <= 9) { e.preventDefault(); this._selectSlot(d - 1); return; }
    }

    const now = performance.now();
    if (code === 'KeyW' && !e.repeat) {
      if (now - this._lastWDown <= 280) this._sprintLatch = true;
      this._lastWDown = now;
    }
    if (code === 'Space' && !e.repeat) {
      if (now - this._lastSpaceDown <= 280 && this.player.gameMode === 'creative') {
        this.flying = !this.flying;
        this.player.vy = 0;
        this.fallDistance = 0;
      }
      this._lastSpaceDown = now;
    }

    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'].includes(code)) {
      this.keys.add(code);
      if (code === 'Space' || code.startsWith('Arrow')) e.preventDefault();
    } else if (code.startsWith('Arrow')) {
      e.preventDefault();
    }
  }

  _onKeyUp(e) {
    const code = e.code || '';
    this.keys.delete(code);
    if (code === 'KeyW') this._sprintLatch = false;
  }

  _onMouseDown(e) {
    if (this.state !== 'playing' || this.ui.modal || this.ui.isChatOpen()) return;
    if (this.ui.modal && this.ui.modal !== 'inventory') return;
    e.preventDefault?.();
    if (document.pointerLockElement !== this.renderer.canvas) this._requestLock();
    if (e.button === 0) {
      this.leftDown = true;
      this._attackTimer = 0;
    } else if (e.button === 2) {
      this.rightDown = true;
      this._useCooldown = 0.2;
      this._handleRightPress(false);
    } else if (e.button === 1) {
      if (this.player.gameMode === 'creative') this._pickBlock();
    }
  }

  _onMouseUp(e) {
    if (e.button === 0) {
      this.leftDown = false;
      this._stopMining();
    } else if (e.button === 2) {
      this.rightDown = false;
      this.eating = null;
      if (this.bowDrawing) this._releaseBow();
    }
  }

  _onMouseMove(e) {
    if (this.state !== 'playing' || this.ui.modal || this.ui.isChatOpen()) return;
    if (document.pointerLockElement !== this.renderer.canvas) return;
    const sens = clamp(Number(this.settings?.sensitivity) || 1, 0.05, 5) * 0.0022;
    const dx = Number(e.movementX) || 0;
    const dy = Number(e.movementY) || 0;
    const inv = this.settings?.invertY ? -1 : 1;
    this.player.yaw -= dx * sens;
    this.player.pitch = clamp(this.player.pitch - dy * sens * inv, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
  }

  _onWheel(e) {
    if (this.state !== 'playing' || this.ui.modal || this.ui.isChatOpen()) return;
    e.preventDefault();
    const dir = Math.sign(e.deltaY);
    if (!dir) return;
    this._selectSlot((this.selected + (dir > 0 ? 1 : -1) + 9) % 9);
  }

  _onContextMenu(e) {
    e.preventDefault();
  }

  // =========================================================================
  // Modals / cursor
  // =========================================================================

  _closeModal() {
    const modal = this.ui.modal;
    if (!modal) {
      if (this.state === 'playing') this._requestLock();
      return;
    }
    if (modal === 'inventory' || modal === 'furnace' || modal === 'chest') {
      this._closeInventoryModal();
      return;
    }
    this.ui.hideModals();
    this.audio.close?.();
    if (this.state === 'playing') this._requestLock();
  }

  _returnCursor(strict = true) {
    if (!this.cursorStack) return true;
    const stack = this.cursorStack;
    const left = addItem(this.inventory, { ...stack });
    if (left <= 0) {
      this.cursorStack = null;
      this.ui.updateCursor(null);
      this._syncHeld(false);
      this._refreshHud();
      if (this.ui.modal) this._refreshInventoryUi();
      return true;
    }
    stack.count = left;
    this.cursorStack = stack;
    this.ui.updateCursor(stack);
    if (strict) {
      this.ui.toast('Inventory full — no room for the item in your hand.', 'warn');
      this.audio.denied?.();
    }
    return false;
  }

  _closeInventoryModal() {
    if (this.cursorStack && !this._returnCursor(true)) return;
    this.cursorStack = null;
    this.ui.updateCursor(null);
    this.openContainer = null;
    this.container = null;
    this._pendingContainer = null;
    this.invHasTable = false;
    this.ui.hideModals();
    this.audio.close?.();
    this._refreshHud();
    if (this.state === 'playing') this._requestLock();
  }

  _openInventory() {
    if (this.state !== 'playing' || this.ui.modal || this.ui.isChatOpen()) return;
    this._clearInputs();
    this._stopMining();
    this._releaseLock();
    this.cursorStack = null;
    this.ui.updateCursor(null);
    this.invHasTable = this._nearCraftingTable();
    this.audio.open?.();
    this.ui.showInventory(this._inventoryVm());
  }

  _nearCraftingTable() {
    if (!this.world) return false;
    const bx = Math.floor(this.player.x), by = Math.floor(this.player.y), bz = Math.floor(this.player.z);
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        for (let dz = -4; dz <= 4; dz++) {
          if (this.world.getBlock(bx + dx, by + dy, bz + dz) === BLOCK_CRAFTING) return true;
        }
      }
    }
    return false;
  }

  // =========================================================================
  // Inventory / container view-models & helpers
  // =========================================================================

  _inventoryVm() {
    return {
      gameMode: this.player.gameMode,
      inv: this.inventory,
      armor: this.armorInv,
      selected: this.selected,
      hasTable: this.invHasTable,
      recipes: recipesFor(this.inventory, this.invHasTable),
      playerName: this.player.name || this.playerName || 'Player',
      armorPoints: this._armorPoints(),
      health: this.player.health,
      hunger: this.player.hunger,
    };
  }

  _chestVm() {
    const c = this.container;
    const slots = c && c.type === 'chest' && Array.isArray(c.slots) ? c.slots : new Array(27).fill(null);
    return { slots, inv: this.inventory, selected: this.selected };
  }

  _furnaceVm() {
    const c = this.container;
    return {
      slots: c && c.type === 'furnace' && Array.isArray(c.slots) ? c.slots : [null, null, null],
      burn: c?.burn || 0,
      burnMax: c?.burnMax || 0,
      cook: c?.cook || 0,
      inv: this.inventory,
      selected: this.selected,
    };
  }

  _refreshInventoryUi() {
    if (this.ui.modal === 'inventory') this.ui.showInventory(this._inventoryVm());
    else if (this.ui.modal === 'chest') this.ui.showChest(this._chestVm());
    else if (this.ui.modal === 'furnace') this.ui.showFurnace(this._furnaceVm());
  }

  _sendContainerSet() {
    const oc = this.openContainer;
    const c = this.container;
    if (!oc || !c || !this.session?.started) return;
    const payload = {
      type: 'containerSet',
      x: oc.x, y: oc.y, z: oc.z,
      container: {
        type: c.type,
        slots: (c.slots || []).map((s) => (s ? { ...s } : null)),
      },
    };
    this.conn?.send(payload);
  }

  _getSlot(kind, index) {
    if (kind === 'inv') return index >= 0 && index < 36 ? this.inventory[index] : null;
    if (kind === 'armor') return index >= 0 && index < 4 ? this.armorInv[index] : null;
    if (!this.container) return null;
    if (kind === 'chest' && this.container.type === 'chest' && index >= 0 && index < 27) return this.container.slots[index];
    if (kind === 'furnace' && this.container.type === 'furnace' && index >= 0 && index < 3) return this.container.slots[index];
    return null;
  }

  _setSlot(kind, index, stack) {
    const v = stack && stack.count > 0 ? stack : null;
    if (kind === 'inv' && index >= 0 && index < 36) { this.inventory[index] = v; return true; }
    if (kind === 'armor' && index >= 0 && index < 4) { this.armorInv[index] = v; return true; }
    if (!this.container) return false;
    if (kind === 'chest' && this.container.type === 'chest' && index >= 0 && index < 27) { this.container.slots[index] = v; return true; }
    if (kind === 'furnace' && this.container.type === 'furnace' && index >= 0 && index < 3) { this.container.slots[index] = v; return true; }
    return false;
  }

  _canPlaceInto(kind, index, stack) {
    if (!stack || !stack.id) return false;
    const def = getItemDef(stack.id);
    if (!def) return false;
    if (kind === 'inv') return index >= 0 && index < 36;
    if (kind === 'armor') return !!(def.armor && def.armor.slot === ARMOR_SLOTS[index]);
    if (kind === 'chest') return !!this.container && this.container.type === 'chest' && index >= 0 && index < 27;
    if (kind === 'furnace') {
      if (!this.container || this.container.type !== 'furnace') return false;
      if (index === 0) return smeltResult(stack.id) != null;
      if (index === 1) return fuelTime(stack.id) > 0;
      return false;
    }
    return false;
  }

  _mergeIntoArray(arr, src) {
    const max = getMaxStack(src.id);
    if (max > 1) {
      for (let i = 0; i < arr.length && src.count > 0; i++) {
        const s = arr[i];
        if (!s || s.id !== src.id || s.count >= max) continue;
        const take = Math.min(max - s.count, src.count);
        s.count += take;
        src.count -= take;
      }
    }
    for (let i = 0; i < arr.length && src.count > 0; i++) {
      if (arr[i]) continue;
      const take = Math.min(max, src.count);
      arr[i] = { ...src, count: take };
      src.count -= take;
    }
    return src.count;
  }

  _quickMoveRegion(inv, srcIndex, targets) {
    const s = inv[srcIndex];
    if (!s) return false;
    const src = { ...s };
    const max = getMaxStack(src.id);
    if (max > 1) {
      for (const ti of targets) {
        const t = inv[ti];
        if (!t || t.id !== src.id || t.count >= max) continue;
        const take = Math.min(max - t.count, src.count);
        t.count += take;
        src.count -= take;
        if (src.count <= 0) break;
      }
    }
    if (src.count > 0) {
      for (const ti of targets) {
        if (inv[ti]) continue;
        const take = Math.min(max, src.count);
        inv[ti] = { ...src, count: take };
        src.count -= take;
        if (src.count <= 0) break;
      }
    }
    const remaining = src.count;
    if (remaining <= 0) inv[srcIndex] = null;
    else inv[srcIndex] = { ...s, count: remaining };
    return remaining < s.count;
  }

  _handleSlotClick(payload = {}) {
    if (this.state !== 'playing' || !this.ui.modal) return;
    const kind = payload.kind;
    const index = Number(payload.index);
    const right = payload.button === 2;
    const shift = !!payload.shift;
    if (!Number.isInteger(index)) return;

    const modal = this.ui.modal;
    if (modal === 'inventory') {
      if (kind !== 'inv' && kind !== 'armor') return;
    } else if (modal === 'chest') {
      if (kind !== 'inv' && kind !== 'chest') return;
    } else if (modal === 'furnace') {
      if (kind !== 'inv' && kind !== 'furnace') return;
    } else return;

    const slots = kind === 'inv' ? this.inventory : (kind === 'armor' ? this.armorInv : (this.container ? this.container.slots : null));
    if (!slots || index < 0 || index >= slots.length) return;

    let mutated = false;
    let containerChanged = (kind === 'chest' || kind === 'furnace');
    let cursorChanged = false;
    const deny = () => { this.audio.denied?.(); };

    if (shift) {
      const stack = slots[index];
      if (!stack) return;
      const def = getItemDef(stack.id);
      if (!def) return;
      if (kind === 'inv') {
        // Armor quick-equip in survival inventory.
        if (modal === 'inventory' && def.armor && this.armorInv.length === 4) {
          const ai = ARMOR_SLOTS.indexOf(def.armor.slot);
          if (ai >= 0 && !this.armorInv[ai]) {
            this.armorInv[ai] = { ...stack, count: 1 };
            this.inventory[index] = null;
            mutated = true;
          }
        }
        if (!mutated && modal === 'chest' && this.container?.type === 'chest') {
          const copy = { ...stack };
          const leftover = addItem(this.container.slots, copy);
          if (leftover < stack.count) {
            if (leftover <= 0) this.inventory[index] = null;
            else this.inventory[index] = { ...stack, count: leftover };
            mutated = true; containerChanged = true;
          } else { this.ui.toast('Chest is full!', 'warn'); deny(); }
        } else if (!mutated && modal === 'furnace' && this.container?.type === 'furnace') {
          const cslots = this.container.slots;
          const order = [];
          if (smeltResult(stack.id) != null) order.push(0);
          if (fuelTime(stack.id) > 0) order.push(1);
          let movedAny = false;
          for (const fi of order) {
            const cur = cslots[fi];
            const max = getMaxStack(stack.id);
            if (!cur) {
              // Prefer moving full stack into empty slot; if earlier slot full try next
              const curSlot = { ...stack };
              // place as much as fits
              const take = Math.min(max, curSlot.count);
              cslots[fi] = { ...curSlot, count: take };
              const left = curSlot.count - take;
              if (left <= 0) this.inventory[index] = null;
              else this.inventory[index] = { ...stack, count: left };
              movedAny = true;
              break;
            }
            if (cur.id === stack.id && cur.count < max) {
              const take = Math.min(max - cur.count, stack.count);
              cur.count += take;
              const left = stack.count - take;
              if (left <= 0) this.inventory[index] = null;
              else this.inventory[index] = { ...stack, count: left };
              movedAny = true;
              break;
            }
          }
          if (movedAny) { mutated = true; containerChanged = true; }
          else { this.ui.toast('Furnace cannot accept that item.', 'warn'); deny(); }
        } else if (!mutated && modal === 'inventory') {
          const ok = index < 9
            ? this._quickMoveRegion(this.inventory, index, range(9, 36))
            : this._quickMoveRegion(this.inventory, index, range(0, 9));
          if (ok) mutated = true;
        }
      } else if (kind === 'armor') {
        const copy = { ...stack };
        const leftover = addItem(this.inventory, copy);
        if (leftover < stack.count) {
          if (leftover <= 0) this.armorInv[index] = null;
          else this.armorInv[index] = { ...stack, count: leftover };
          mutated = true;
        } else { this.ui.toast('Inventory full!', 'warn'); deny(); }
      } else {
        // Quick-move from chest/furnace into player inventory.
        const copy = { ...stack };
        const leftover = addItem(this.inventory, copy);
        if (leftover < stack.count) {
          this._setSlot(kind, index, leftover <= 0 ? null : { ...stack, count: leftover });
          mutated = true; containerChanged = true;
        } else { this.ui.toast('Inventory full!', 'warn'); deny(); }
      }
    } else {
      const stack = slots[index];
      const cur = this.cursorStack;
      const isOutput = kind === 'furnace' && index === 2;
      if (isOutput) {
        if (!stack) return;
        if (!cur) {
          const take = right && stack.count > 1 ? Math.ceil(stack.count / 2) : stack.count;
          this.cursorStack = { ...stack, count: take };
          this._setSlot(kind, index, stack.count - take > 0 ? { ...stack, count: stack.count - take } : null);
          mutated = true; containerChanged = true; cursorChanged = true;
        } else if (cur.id === stack.id && cur.count < getMaxStack(cur.id)) {
          const take = Math.min((right ? 1 : getMaxStack(cur.id) - cur.count), stack.count);
          cur.count += take;
          this._setSlot(kind, index, stack.count - take > 0 ? { ...stack, count: stack.count - take } : null);
          mutated = true; containerChanged = true; cursorChanged = true;
        } else { deny(); return; }
      } else if (!cur) {
        if (!stack) return;
        if (right && stack.count > 1) {
          const take = Math.ceil(stack.count / 2);
          this.cursorStack = { ...stack, count: take };
          stack.count -= take;
          mutated = true; cursorChanged = true;
        } else {
          this.cursorStack = { ...stack };
          this._setSlot(kind, index, null);
          mutated = true; cursorChanged = true;
        }
        if (kind === 'chest' || kind === 'furnace') containerChanged = true;
      } else {
        // Cursor holds a stack.
        if (!this._canPlaceInto(kind, index, cur)) { deny(); return; }
        if (!stack) {
          const take = right ? 1 : cur.count;
          this._setSlot(kind, index, { ...cur, count: take });
          cur.count -= take;
          if (cur.count <= 0) this.cursorStack = null;
          mutated = true; cursorChanged = true;
        } else if (stack.id === cur.id) {
          const max = getMaxStack(cur.id);
          const room = max - stack.count;
          if (room <= 0) { deny(); return; }
          const take = Math.min(room, cur.count, right ? 1 : Infinity);
          stack.count += take;
          cur.count -= take;
          if (cur.count <= 0) this.cursorStack = null;
          mutated = true; cursorChanged = true;
        } else {
          const placed = { ...cur };
          const swapped = { ...stack };
          this._setSlot(kind, index, placed);
          this.cursorStack = swapped;
          mutated = true; cursorChanged = true;
        }
        if (kind === 'chest' || kind === 'furnace') containerChanged = true;
      }
    }

    if (!mutated) return;
    if (containerChanged) this._sendContainerSet();
    this._syncHeld(false);
    this._refreshHud();
    if (cursorChanged || !shift) this.ui.updateCursor(this.cursorStack);
    this._refreshInventoryUi();
  }

  _handleCraft(payload = {}) {
    if (this.state !== 'playing' || this.ui.modal !== 'inventory') return;
    const recipe = RECIPE_BY_KEY[payload.key];
    if (!recipe) return;
    const hasTable = this.invHasTable;
    if (recipe.station === 'table' && !hasTable) {
      this.ui.toast('This recipe needs a nearby crafting table.', 'warn');
      this.audio.denied?.();
      return;
    }
    if (!canCraft(this.inventory, recipe, hasTable)) {
      this.audio.denied?.();
      return;
    }
    const limit = payload.shift ? 64 : 1;
    let made = 0;
    for (let i = 0; i < limit; i++) {
      if (!canCraft(this.inventory, recipe, hasTable)) break;
      const leftover = craft(this.inventory, recipe, hasTable);
      if (leftover === null) break;
      made++;
      if (leftover.length) {
        for (const ls of leftover) {
          const left = addItem(this.inventory, ls);
          if (left > 0) this.ui.toast('Inventory full — some crafted items were left out.', 'warn');
        }
        break;
      }
    }
    if (made <= 0) { this.audio.denied?.(); return; }
    this.audio.craft?.();
    this._syncHeld(false);
    this._refreshHud();
    this._refreshInventoryUi();
  }

  _handleCreativePick(payload = {}) {
    if (this.state !== 'playing' || this.ui.modal !== 'inventory') return;
    const id = Number(payload.idNum ?? payload.id);
    if (!Number.isInteger(id) || id <= 0 || !isValidItemId(id)) return;
    if (payload.shift) {
      const left = addItem(this.inventory, id, getMaxStack(id));
      if (left > 0) this.ui.toast('Inventory full!', 'warn');
      this._syncHeld(false);
      this._refreshHud();
      this._refreshInventoryUi();
      return;
    }
    const count = payload.button === 2 ? 1 : getMaxStack(id);
    this.cursorStack = makeStack(id, count);
    this.ui.updateCursor(this.cursorStack);
    this._syncHeld(false);
    this._refreshHud();
    this._refreshInventoryUi();
  }

  // =========================================================================
  // Held item / HUD / XP
  // =========================================================================

  _heldId() {
    const s = this.inventory[this.selected];
    return s && s.id ? s.id : 0;
  }

  _heldDef() {
    const id = this._heldId();
    return id ? getItemDef(id) : null;
  }

  _syncHeld(showName = false) {
    const id = this._heldId();
    const prev = this._lastHeldSync;
    this._lastHeldSync = id;
    this.renderer.setHeldItem(id);
    if (showName) {
      const def = id ? getItemDef(id) : null;
      this.ui.showItemName(def ? (def.display || def.name) : '');
    }
    if (prev !== null && prev !== id && this.session?.started) {
      this._sendMove(true);
    }
  }

  _armorPoints() {
    let pts = 0;
    for (const s of this.armorInv) {
      if (!s) continue;
      const def = getItemDef(s.id);
      if (def?.armor) pts += def.armor.points || 0;
    }
    return Math.min(20, pts);
  }

  _xpInfo() {
    const total = Math.max(0, Number(this.xpTotal) || 0);
    const level = Math.max(0, Math.floor(-3 + Math.sqrt(9 + total)));
    const base = level * level + 6 * level;
    const span = 7 + 2 * level;
    const frac = clamp((total - base) / span, 0, 1);
    return { level, frac, total };
  }

  _addXp(amount) {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return;
    const before = this._xpInfo().level;
    this.xpTotal = Math.max(0, (Number(this.xpTotal) || 0) + n);
    const after = this._xpInfo().level;
    this.audio.xp?.();
    if (after > before) this.audio.levelUp?.();
    this._refreshHud();
  }

  _refreshHud() {
    const xp = this._xpInfo();
    this.ui.updateHUD({
      health: this.player.health,
      hunger: this.player.hunger,
      air: this.air,
      showAir: this.underwater && this.player.gameMode !== 'creative',
      xp: xp.frac,
      level: xp.level,
      selected: this.selected,
      inv: this.inventory,
    });
  }

  // =========================================================================
  // Targeting, mining, combat and block interaction
  // =========================================================================

  _reach() {
    return this.player.gameMode === 'creative' ? REACH_CREATIVE : REACH_SURVIVAL;
  }

  _lookDir() {
    const yaw = this.player.yaw, pitch = this.player.pitch;
    const cp = Math.cos(pitch);
    return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
  }

  _targetBlock(maxDist = null) {
    if (!this.world) return null;
    const d = this._lookDir();
    const reach = maxDist ?? this._reach();
    return raycastBlock(this.world, this.player.x, this.player.y + EYE_HEIGHT, this.player.z, d.x, d.y, d.z, reach);
  }

  _raycastAny(maxDist = null) {
    if (!this.world) return null;
    const world = this.world;
    const d = this._lookDir();
    const reach = maxDist ?? this._reach();
    const ox = this.player.x, oy = this.player.y + EYE_HEIGHT, oz = this.player.z;
    let dx = d.x, dy = d.y, dz = d.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-8) return null;
    dx /= len; dy /= len; dz /= len;
    let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;
    let tMaxX = stepX > 0 ? (x + 1 - ox) * tDeltaX : stepX < 0 ? (ox - x) * tDeltaX : Infinity;
    let tMaxY = stepY > 0 ? (y + 1 - oy) * tDeltaY : stepY < 0 ? (oy - y) * tDeltaY : Infinity;
    let tMaxZ = stepZ > 0 ? (z + 1 - oz) * tDeltaZ : stepZ < 0 ? (oz - z) * tDeltaZ : Infinity;
    let nx = 0, ny = 0, nz = 0, t = 0;
    for (let i = 0; i < 512; i++) {
      const id = world.getBlock(x, y, z);
      if (id !== 0) return { x, y, z, id, nx, ny, nz, dist: t };
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        t = tMaxX; if (t > reach) break;
        x += stepX; tMaxX += tDeltaX; nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY < tMaxZ) {
        t = tMaxY; if (t > reach) break;
        y += stepY; tMaxY += tDeltaY; nx = 0; ny = -stepY; nz = 0;
      } else {
        t = tMaxZ; if (t > reach) break;
        z += stepZ; tMaxZ += tDeltaZ; nx = 0; ny = 0; nz = -stepZ;
      }
    }
    return null;
  }

  _raycastMob(maxDist = null) {
    const reach = maxDist ?? this._reach();
    const ox = this.player.x, oy = this.player.y + EYE_HEIGHT, oz = this.player.z;
    const d = this._lookDir();
    let best = null;
    for (const m of this.mobs.values()) {
      if (!m || typeof m.x !== 'number') continue;
      const def = MOB_DEFS[m.type] || { width: 0.8, height: 1.4 };
      const hw = (def.width || 0.8) / 2;
      const h = def.height || 1.4;
      const dist = rayAABB(ox, oy, oz, d.x, d.y, d.z, m.x - hw, m.y, m.z - hw, m.x + hw, m.y + h, m.z + hw, reach);
      if (dist != null && (!best || dist < best.dist)) best = { mob: m, dist };
    }
    return best;
  }

  _breakTime(def) {
    if (!def || def.hardness < 0) return Infinity;
    const held = this._heldDef();
    const correct = def.tool !== 'none' && !!held?.tool && held.tool.kind === def.tool;
    const speed = correct ? (held.tool.speed || 1) : 1;
    const canDrop = this._canDrop(def);
    return Math.max(0, (def.hardness || 0) * (canDrop ? 1.5 : 5) / speed);
  }

  _canDrop(def) {
    if (!def || def.hardness < 0) return false;
    if (def.requiresTool) {
      const held = this._heldDef();
      if (!(def.tool !== 'none' && held?.tool && held.tool.kind === def.tool)) return false;
    }
    return true;
  }

  _rollDrops(def) {
    const out = [];
    if (!def) return out;
    if (Array.isArray(def.drops)) {
      for (const d of def.drops) {
        if (!d || !d.id) continue;
        const chance = d.chance == null ? 1 : Number(d.chance);
        if (!(Math.random() < chance)) continue;
        const min = Number.isFinite(Number(d.min)) ? Math.max(0, Math.floor(Number(d.min))) : 1;
        const max = Number.isFinite(Number(d.max)) ? Math.max(min, Math.floor(Number(d.max))) : min;
        const count = min + Math.floor(Math.random() * (max - min + 1));
        if (count > 0) out.push({ id: d.id, count });
      }
    } else if (def.drop) {
      out.push({ id: def.drop, count: 1 });
    }
    return out;
  }

  _updateLeft(dt) {
    this._attackTimer = Math.max(0, this._attackTimer - dt);
    if (!this.leftDown) {
      if (this.mining) this._stopMining();
      return;
    }
    if (!this.world) return;
    const reach = this._reach();
    const blockHit = this._targetBlock(reach);
    const mobHit = this._raycastMob(reach);

    if (mobHit && (!blockHit || mobHit.dist < blockHit.dist)) {
      if (this.mining) this._stopMining();
      if (this._attackTimer > 0) return;
      const held = this._heldDef();
      this._attackTimer = held?.tool?.kind === 'sword' ? 0.45 : 0.3;
      if (this.session?.started) this.conn?.send({ type: 'attack', mobId: mobHit.mob.id });
      this.renderer.swing();
      this.audio.swordSwing?.();
      return;
    }

    if (!blockHit) {
      if (this.mining) this._stopMining();
      if (this._attackTimer <= 0) {
        this._attackTimer = 0.3;
        this.renderer.swing();
        this.audio.swordSwing?.();
      }
      return;
    }

    const def = BLOCK_BY_ID[blockHit.id];
    if (!def || def.hardness < 0) {
      if (this.mining) this._stopMining();
      return;
    }

    if (this.player.gameMode === 'creative') {
      if (this.mining) this._stopMining();
      if (this._attackTimer <= 0) {
        this._attackTimer = 0.22;
        this._breakBlock(blockHit);
      }
      return;
    }

    let m = this.mining;
    if (!m || m.x !== blockHit.x || m.y !== blockHit.y || m.z !== blockHit.z || m.id !== blockHit.id) {
      this._stopMining();
      m = {
        x: blockHit.x, y: blockHit.y, z: blockHit.z, id: blockHit.id,
        nx: blockHit.nx, ny: blockHit.ny, nz: blockHit.nz,
        progress: 0, need: this._breakTime(def), hitTimer: 0,
      };
      this.mining = m;
    } else {
      m.nx = blockHit.nx; m.ny = blockHit.ny; m.nz = blockHit.nz;
    }
    if (!Number.isFinite(m.need)) { this._stopMining(); return; }
    if (this.world.getBlock(m.x, m.y, m.z) !== m.id) { this._stopMining(); return; }
    m.progress += dt;
    m.hitTimer -= dt;
    if (m.hitTimer <= 0) {
      m.hitTimer = 0.22;
      this.renderer.swing();
      this.renderer.spawnBlockHit(m.x, m.y, m.z, m.id, m.nx, m.ny, m.nz);
      this.audio.hitBlock?.(def.sound || 'stone');
    }
    if (m.progress >= m.need) {
      const hit = { x: m.x, y: m.y, z: m.z, id: m.id, nx: m.nx, ny: m.ny, nz: m.nz };
      this._stopMining();
      this._breakBlock(hit);
    }
  }

  _updateRight(dt) {
    this._useCooldown = Math.max(0, this._useCooldown - dt);
    if (this._pendingContainer) {
      if (performance.now() - (this._pendingContainer.at || 0) > 1200) this._pendingContainer = null;
      else return;
    }
    if (!this.rightDown || this.bowDrawing || this.eating) return;
    if (this._useCooldown > 0) return;
    const held = this._heldDef();
    if (!held || held.type !== 'block' || held.id === 0) return;
    this._useCooldown = 0.2;
    this._handleRightPress(true);
  }

  _handleRightPress(repeat = false) {
    if (this.state !== 'playing' || this.ui.modal || this.ui.isChatOpen()) return;
    const heldId = this._heldId();
    const held = heldId ? getItemDef(heldId) : null;
    const reach = this._reach();
    const hit = this._targetBlock(reach);
    const hitId = hit ? hit.id : 0;

    if (hit && (hitId === BLOCK_CHEST || hitId === BLOCK_FURNACE || hitId === BLOCK_LIT_FURNACE)) {
      if (!repeat) {
        const type = hitId === BLOCK_CHEST ? 'chest' : 'furnace';
        this._pendingContainer = { x: hit.x, y: hit.y, z: hit.z, type, at: performance.now() };
        if (this.session?.started) this.conn?.send({ type: 'containerOpen', x: hit.x, y: hit.y, z: hit.z });
        this._useCooldown = 0.2;
      }
      return;
    }
    if (hit && hitId === BLOCK_CRAFTING) {
      if (!repeat) this._openInventory();
      return;
    }
    if (repeat) {
      if (held && held.type === 'block' && heldId > 0 && heldId < 256) {
        this._useCooldown = 0.2;
        this._tryPlaceBlock();
      }
      return;
    }
    this._useCooldown = 0.2;

    if (held?.food) {
      if (this.player.hunger >= 20) { this.audio.denied?.(); return; }
      this.eating = { slot: this.selected, id: heldId, time: 0, soundTimer: 0 };
      this.bowDrawing = null;
      return;
    }
    if (heldId === ITEM_BOW) {
      if (this.player.gameMode !== 'creative' && countItem(this.inventory, ITEM_ARROW) <= 0) {
        this.ui.toast('No arrows!', 'warn');
        this.audio.denied?.();
        return;
      }
      this.bowDrawing = { slot: this.selected, time: 0 };
      this.eating = null;
      return;
    }
    if (heldId === ITEM_FLINT) {
      if (hit && hitId === ITEM_TNT && this.session?.started) {
        this.conn?.send({ type: 'tnt', x: hit.x, y: hit.y, z: hit.z });
        this.renderer.swing();
      }
      return;
    }
    if (heldId === ITEM_BUCKET || heldId === ITEM_WATER_BUCKET || heldId === ITEM_LAVA_BUCKET) {
      this._useBucket(heldId, hit, reach);
      return;
    }
    if (held && held.type === 'block' && heldId > 0 && heldId < 256) {
      this._tryPlaceBlock();
    }
  }

  _useBucket(heldId, hit, reach) {
    if (heldId === ITEM_BUCKET) {
      const any = this._raycastAny(reach);
      if (!any) return;
      let filled = 0;
      if (any.id === BLOCK_WATER) filled = ITEM_WATER_BUCKET;
      else if (any.id === BLOCK_LAVA) filled = ITEM_LAVA_BUCKET;
      if (!filled) return;
      const s = this.inventory[this.selected];
      if (!s || s.id !== ITEM_BUCKET) return;
      if (s.count > 1) {
        const test = this.inventory.map((x) => (x ? { ...x } : null));
        test[this.selected].count -= 1;
        if (test[this.selected].count <= 0) test[this.selected] = null;
        if (addItem(test, filled, 1) > 0) {
          this.ui.toast('Inventory full!', 'warn');
          this.audio.denied?.();
          return;
        }
      }
      if (!this._sendBlockChange(any.x, any.y, any.z, 0)) return;
      if (s.count > 1) {
        s.count -= 1;
        addItem(this.inventory, filled, 1);
      } else {
        this.inventory[this.selected] = makeStack(filled, 1);
      }
      this.renderer.spawnBlockBreak(any.x + 0.5, any.y, any.z + 0.5, any.id, 6);
      this.renderer.swing();
      if (any.id === BLOCK_WATER) this.audio.splash?.();
      else this.audio.placeBlock?.('lava');
      this._syncHeld(false);
      this._refreshHud();
      this._refreshInventoryUi();
      return;
    }

    // Full bucket: place water/lava source.
    if (!hit) return;
    const liquidId = heldId === ITEM_WATER_BUCKET ? BLOCK_WATER : BLOCK_LAVA;
    let tx, ty, tz;
    if (hit.id !== 0 && REPLACEABLE_BY_ID[hit.id] && !BLOCK_BY_ID[hit.id]?.liquid) {
      tx = hit.x; ty = hit.y; tz = hit.z;
    } else {
      tx = hit.x + hit.nx; ty = hit.y + hit.ny; tz = hit.z + hit.nz;
    }
    if (ty < 1 || ty >= WORLD_HEIGHT) return;
    const cur = this.world.getBlock(tx, ty, tz);
    if (cur === liquidId) return;
    if (cur !== 0 && !REPLACEABLE_BY_ID[cur]) return;
    if (!this._sendBlockChange(tx, ty, tz, liquidId)) return;
    this.inventory[this.selected] = makeStack(ITEM_BUCKET, 1);
    this.renderer.swing();
    if (liquidId === BLOCK_WATER) this.audio.splash?.();
    else this.audio.placeBlock?.('lava');
    this._syncHeld(false);
    this._refreshHud();
    this._refreshInventoryUi();
  }

  _tryPlaceBlock(blockId = null) {
    if (!this.world) return false;
    const heldId = blockId == null ? this._heldId() : blockId;
    if (!(heldId > 0 && heldId < 256) || !BLOCK_BY_ID[heldId]) return false;
    const def = BLOCK_BY_ID[heldId];
    const hit = this._targetBlock();
    if (!hit) return false;
    let tx, ty, tz;
    if (hit.id !== 0 && REPLACEABLE_BY_ID[hit.id]) {
      tx = hit.x; ty = hit.y; tz = hit.z;
    } else {
      tx = hit.x + hit.nx; ty = hit.y + hit.ny; tz = hit.z + hit.nz;
    }
    if (ty < 1 || ty >= WORLD_HEIGHT) return false;
    const cur = this.world.getBlock(tx, ty, tz);
    if (cur !== 0 && !REPLACEABLE_BY_ID[cur]) return false;
    if (cur === heldId) return false;
    if (SOLID_BY_ID[heldId]) {
      const p = this.player;
      const hw = PLAYER_WIDTH / 2;
      const overlap = p.x + hw > tx && p.x - hw < tx + 1 &&
        p.y + PLAYER_HEIGHT > ty && p.y < ty + 1 &&
        p.z + hw > tz && p.z - hw < tz + 1;
      if (overlap) return false;
    }
    if (!this._sendBlockChange(tx, ty, tz, heldId)) return false;
    this.renderer.swing();
    this.audio.placeBlock?.(def.sound || 'stone');
    if (this.player.gameMode === 'survival') {
      consumeOne(this.inventory, this.selected);
      this._syncHeld(true);
    } else {
      this._syncHeld(false);
    }
    this._refreshHud();
    this._refreshInventoryUi();
    return true;
  }

  _sendBlockChange(x, y, z, id) {
    if (!this.world) return false;
    x |= 0; y |= 0; z |= 0; id |= 0;
    if (!BLOCK_BY_ID[id]) return false;
    if (this.session?.started) this.conn?.send({ type: 'block', x, y, z, id });
    if (this.conn?.isLocal) return this.world.getBlock(x, y, z) === id;
    this.world.setBlock(x, y, z, id);
    this.renderer.markDirty(x, y, z);
    return true;
  }

  _breakBlock(hit) {
    if (!hit || !this.world) return false;
    const x = hit.x | 0, y = hit.y | 0, z = hit.z | 0;
    const id = hit.id ?? this.world.getBlock(x, y, z);
    const def = BLOCK_BY_ID[id];
    if (!def || def.hardness < 0) return false;
    if (!this._sendBlockChange(x, y, z, 0)) return false;
    this.renderer.spawnBlockBreak(x + 0.5, y, z + 0.5, id, 16);
    this.audio.breakBlock?.(def.sound || 'stone');
    this.renderer.swing();

    if (this.player.gameMode === 'survival') {
      const canDrop = this._canDrop(def);
      if (canDrop) {
        const drops = this._rollDrops(def);
        let warned = false;
        for (const d of drops) {
          if (!isValidItemId(d.id)) continue;
          const left = addItem(this.inventory, d.id, d.count);
          if (left > 0 && !warned) {
            warned = true;
            this.ui.toast('Inventory full!', 'warn');
          }
        }
        if (def.xp) this._addXp(def.xp);
      }
      const slotStack = this.inventory[this.selected];
      const heldDef = slotStack ? getItemDef(slotStack.id) : null;
      if (heldDef?.tool && def.hardness > 0) {
        slotStack.dur = (slotStack.dur ?? heldDef.tool.durability) - 1;
        if (slotStack.dur <= 0) {
          this.inventory[this.selected] = null;
          this.audio.toolBreak?.();
          this.ui.toast(`${heldDef.display || heldDef.name} broke!`, 'warn');
        }
      }
      this._syncHeld(false);
      this._refreshHud();
      this._refreshInventoryUi();
    }
    return true;
  }

  _releaseBow() {
    if (!this.bowDrawing) return;
    this.bowDrawing = null;
    if (this.state !== 'playing' || !this.session?.started) return;
    if (this._heldId() !== ITEM_BOW) return;
    const creative = this.player.gameMode === 'creative';
    if (!creative && countItem(this.inventory, ITEM_ARROW) <= 0) {
      this.ui.toast('No arrows!', 'warn');
      this.audio.denied?.();
      return;
    }
    const d = this._lookDir();
    this.conn?.send({ type: 'shoot', dx: d.x, dy: d.y, dz: d.z });
    if (!creative) {
      removeItem(this.inventory, ITEM_ARROW, 1);
      this._syncHeld(false);
      this._refreshHud();
      this._refreshInventoryUi();
    }
    this.audio.bowShoot?.();
    this.renderer.swing();
  }

  _updateEating(dt) {
    const e = this.eating;
    if (!e) return;
    const stack = this.inventory[e.slot];
    const def = stack ? getItemDef(stack.id) : null;
    if (!this.rightDown || this.selected !== e.slot || !stack || !def?.food || this.state !== 'playing' || this.ui.modal) {
      this.eating = null;
      return;
    }
    e.time += dt;
    e.soundTimer -= dt;
    if (e.soundTimer <= 0) {
      e.soundTimer = 0.22;
      this.renderer.spawnEatParticles(this.player.x, this.player.y, this.player.z, stack.id);
      this.audio.eat?.();
      this.renderer.swing();
    }
    if (e.time >= 1.2) {
      this.eating = null;
      this.player.hunger = clamp(this.player.hunger + def.food, 0, 20);
      consumeOne(this.inventory, e.slot);
      this.audio.burp?.();
      this._syncHeld(false);
      this._refreshHud();
      this._refreshInventoryUi();
      this._sendMove(true);
    }
  }

  _pickBlock() {
    if (this.state !== 'playing' || this.player.gameMode !== 'creative') return;
    const hit = this._targetBlock();
    if (!hit) return;
    const id = hit.id;
    const def = getItemDef(id);
    if (!def || id === 0) return;
    for (let i = 0; i < 9; i++) {
      const s = this.inventory[i];
      if (s && s.id === id) { this._selectSlot(i); this._syncHeld(true); return; }
    }
    let swapped = false;
    for (let i = 9; i < 36; i++) {
      const s = this.inventory[i];
      if (s && s.id === id) {
        const tmp = this.inventory[this.selected];
        this.inventory[this.selected] = s;
        this.inventory[i] = tmp;
        swapped = true;
        break;
      }
    }
    if (!swapped) {
      this.inventory[this.selected] = makeStack(id, getMaxStack(id));
    }
    this._syncHeld(true);
    this._refreshHud();
    this._refreshInventoryUi();
    this.audio.pop?.();
  }

  _sendChat(text) {
    const clean = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 240);
    if (clean && this.session?.started) this.conn?.send({ type: 'chat', text: clean });
    if (this.state === 'playing') this._requestLock();
  }

  _sendMove(force = false) {
    if (!this.session?.started || !this.conn || this.conn.closed) return;
    const p = this.player;
    const payload = {
      type: 'move',
      x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch,
      health: clamp(Number(p.health) || 0, 0, 20),
      hunger: clamp(Number(p.hunger) || 0, 0, 20),
      armor: this._armorPoints(),
      gameMode: p.gameMode, alive: !!p.alive,
      heldId: this._heldId(),
    };
    if (force && this.conn.isLocal) {
      const rec = this.conn.room?.players?.get(this.player.id);
      if (rec) rec.lastMoveAt = 0;
    }
    this.conn.send(payload);
  }

  // =========================================================================
  // Movement and survival
  // =========================================================================

  _updatePlayer(dt) {
    const p = this.player;
    if (!this.world) return;
    const k = this.keys;
    const fwd = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    const strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    const jumpHeld = k.has('Space');
    const shiftHeld = k.has('ShiftLeft') || k.has('ShiftRight');
    const ctrlHeld = k.has('ControlLeft') || k.has('ControlRight');
    const creative = p.gameMode === 'creative';
    if (!creative && this.flying) { this.flying = false; p.vy = Math.min(p.vy, 0); }
    const sneaking = shiftHeld && !this.flying;

    const sprinting = (ctrlHeld || this._sprintLatch) && fwd > 0 && !sneaking && (creative || p.hunger > 6);
    this.sprinting = sprinting;

    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    let mx = fx * fwd + rx * strafe;
    let mz = fz * fwd + rz * strafe;
    const mlen = Math.hypot(mx, mz);
    if (mlen > 0) { mx /= mlen; mz /= mlen; }
    const hasInput = mlen > 0;

    const feetLiquid = liquidAt(this.world, p.x, p.y, p.z, PLAYER_WIDTH, PLAYER_HEIGHT);
    const headLiquid = isHeadInLiquid(this.world, p.x, p.y, p.z, PLAYER_HEIGHT, PLAYER_WIDTH);
    const wasUnderwater = this.underwater;
    this.headInLava = headLiquid === 2 || feetLiquid === 2;
    this.inWater = feetLiquid === 1 || headLiquid === 1;
    this.inLava = feetLiquid === 2 || headLiquid === 2;
    this.underwater = headLiquid === 1;
    if (this.inWater && !wasUnderwater && this.state === 'playing') this.audio.splash?.();

    const oldX = p.x, oldY = p.y, oldZ = p.z;
    const onGroundBefore = this.onGround;

    if (this.flying && creative) {
      const speed = sprinting ? FLY_SPRINT : FLY_SPEED;
      p.vx = mx * speed;
      p.vz = mz * speed;
      p.vy = (jumpHeld ? speed : 0) + (shiftHeld ? -speed : 0);
      this.fallDistance = 0;
      this.onGround = false;
    } else {
      let speed = sprinting ? SPRINT_SPEED : sneaking ? SNEAK_SPEED : WALK_SPEED;
      if (this.inWater) speed *= 0.55;
      else if (this.inLava) speed *= 0.32;

      if (hasInput) {
        p.vx = mx * speed;
        p.vz = mz * speed;
      } else {
        const drag = this.inWater || this.inLava ? 6 : onGroundBefore ? 14 : 1.5;
        const f = Math.max(0, 1 - drag * dt);
        p.vx *= f;
        p.vz *= f;
        if (Math.abs(p.vx) < 0.002) p.vx = 0;
        if (Math.abs(p.vz) < 0.002) p.vz = 0;
      }

      if (this.inWater) {
        p.vy -= GRAVITY * 0.3 * dt;
        if (jumpHeld) p.vy += 20 * dt;
        p.vy = clamp(p.vy, -4.5, 4.25);
        this.fallDistance = 0;
      } else if (this.inLava) {
        p.vy -= GRAVITY * 0.45 * dt;
        if (jumpHeld) p.vy += 10 * dt;
        p.vy = clamp(p.vy, -4, 2.6);
        this.fallDistance = 0;
      } else {
        if (jumpHeld && onGroundBefore) {
          p.vy = JUMP_VEL;
          this.onGround = false;
          if (p.gameMode === 'survival') this.exhaustion += sprinting ? 0.2 : 0.05;
        }
        p.vy -= GRAVITY * dt;
        if (p.vy < -60) p.vy = -60;
      }
    }

    const prevVy = p.vy;
    const vel = { x: p.vx, y: p.vy, z: p.vz };
    let res;
    try {
      res = moveEntity(this.world, p, vel, PLAYER_WIDTH, PLAYER_HEIGHT, dt);
    } catch (err) {
      console.warn('[Game] moveEntity failed', err);
      res = { onGround: false, hitX: false, hitZ: false, hitY: false, hitCeiling: false };
    }
    p.vx = vel.x; p.vy = vel.y; p.vz = vel.z;
    const wasFlying = this.flying && creative;
    this.onGround = wasFlying ? false : !!res.onGround;

    if (wasFlying || this.inWater || this.inLava) {
      this.fallDistance = 0;
    } else if (res.onGround && prevVy <= 0.001) {
      if (this.fallDistance > 3) {
        const dmg = Math.floor(this.fallDistance - 3);
        if (dmg > 0 && this.state === 'playing') {
          this.audio.fall?.();
          this._applyLocalDamage(dmg, 'fall');
        }
      }
      this.fallDistance = 0;
    } else if (p.y < oldY) {
      this.fallDistance += oldY - p.y;
    }

    const movedH = Math.hypot(p.x - oldX, p.z - oldZ);
    const moved3 = Math.hypot(movedH, p.y - oldY);
    this._animMoving = moved3 > 0.004;
    const moveSpeed = moved3 / Math.max(dt, 1e-4);
    this._animSpeed01 = clamp(moveSpeed / SPRINT_SPEED, 0, 1);

    if (p.gameMode === 'survival' && movedH > 0) {
      this.exhaustion += movedH * (this.sprinting ? 0.1 : 0.01);
    }

    if (res.onGround && movedH > 0.001) {
      this.walkDist += movedH;
      const stride = this.sprinting ? 2.4 : 2;
      if (this.walkDist >= stride) {
        this.walkDist -= stride;
        const below = this.world.getBlock(Math.floor(p.x), Math.floor(p.y - 0.2), Math.floor(p.z));
        const bdef = BLOCK_BY_ID[below];
        if (bdef) this.audio.step?.(bdef.sound || 'stone');
      }
    } else if (this.inWater && moved3 > 0.01) {
      this.walkDist += moved3;
      if (this.walkDist >= 2.4) {
        this.walkDist = 0;
        this.audio.swim?.();
      }
    }

    if (p.gameMode === 'creative' && p.y < -20) {
      p.x = this.spawn.x; p.y = this.spawn.y; p.z = this.spawn.z;
      p.vx = 0; p.vy = 0; p.vz = 0;
      this.fallDistance = 0;
      this._sendMove(true);
    }
  }

  _updateSurvival(dt) {
    const p = this.player;
    if (!p || this.state !== 'playing') return;

    if (p.gameMode === 'creative') {
      p.health = 20;
      p.hunger = 20;
      this.air = 1;
      this.lavaTimer = 0;
      this.fireTimer = 0;
      this.fireTick = 0;
      this.drownTimer = 0;
      this.starveTimer = 0;
      this.regenTimer = 0;
      this.voidTimer = 0;
      this.exhaustion = 0;
      return;
    }
    if (!p.alive) return;

    // Air / drowning
    if (this.underwater) {
      this.air = Math.max(0, this.air - dt / 15);
      if (this.air <= 0) {
        this.drownTimer += dt;
        if (this.drownTimer >= 0.5) {
          this.drownTimer -= 0.5;
          this._applyLocalDamage(1, 'drown');
          if (this.state !== 'playing') return;
        }
      }
    } else {
      this.air = Math.min(1, this.air + dt / 15);
      this.drownTimer = 0;
    }

    // Lava and burning
    if (this.inLava) {
      this.fireTimer = Math.max(this.fireTimer, 8);
      this.lavaTimer += dt;
      if (this.lavaTimer >= 0.5) {
        this.lavaTimer -= 0.5;
        this._applyLocalDamage(4, 'lava');
        if (this.state !== 'playing') return;
      }
    } else {
      this.lavaTimer = 0;
    }
    if (this.inWater) {
      this.fireTimer = 0;
      this.fireTick = 0;
    }
    if (this.fireTimer > 0) {
      this.fireTimer = Math.max(0, this.fireTimer - dt);
      this.fireTick += dt;
      if (this.fireTick >= 1) {
        this.fireTick -= 1;
        this._applyLocalDamage(1, 'lava');
        if (this.state !== 'playing') return;
      }
    } else {
      this.fireTick = 0;
    }

    // Void
    if (p.y < -2) {
      if (p.y < -64) { this._die('void'); return; }
      this.voidTimer += dt;
      if (this.voidTimer >= 0.5) {
        this.voidTimer -= 0.5;
        this._applyLocalDamage(4, 'void');
        if (this.state !== 'playing') return;
      }
    } else {
      this.voidTimer = 0;
    }

    // Starvation
    if (p.hunger <= 0 && this.difficulty !== 'peaceful') {
      this.starveTimer += dt;
      if (this.starveTimer >= 4) {
        this.starveTimer -= 4;
        if (p.health > 1 || this.difficulty === 'hard') {
          this._applyLocalDamage(1, 'starve');
          if (this.state !== 'playing') return;
        }
      }
    } else {
      this.starveTimer = 0;
    }

    // Natural regeneration
    if (p.hunger >= 18 && p.health > 0 && p.health < 20) {
      this.regenTimer += dt;
      if (this.regenTimer >= 4) {
        this.regenTimer -= 4;
        p.health = Math.min(20, p.health + 1);
        this.exhaustion += 3;
        this._refreshHud();
      }
    } else {
      this.regenTimer = 0;
    }

    // Exhaustion -> hunger
    if (this.exhaustion >= 4) {
      this.exhaustion -= 4;
      if (this.difficulty !== 'peaceful' && p.hunger > 0) {
        p.hunger = Math.max(0, p.hunger - 1);
        this._refreshHud();
      }
      if (this.exhaustion > 16) this.exhaustion = 16;
    } else if (this.exhaustion < 0) {
      this.exhaustion = 0;
    }
  }

  _applyLocalDamage(amount, source = 'generic', { armor = false } = {}) {
    const p = this.player;
    if (!p || this.state !== 'playing' || !p.alive || p.gameMode === 'creative') return;
    let dmg = Number(amount) || 0;
    if (dmg <= 0) return;
    if (armor) dmg = Math.max(0.5, dmg * Math.max(0.2, 1 - this._armorPoints() * 0.04));
    p.health = Math.max(0, p.health - dmg);
    this.ui.flashHurt();
    this.audio.hurt?.();
    this.renderer.addShake(Math.min(0.6, 0.25 + dmg * 0.03));
    this._refreshHud();
    if (p.health <= 0) {
      this._die(source);
    } else {
      this._sendMove(true);
    }
  }

  // =========================================================================
  // Debug overlay & main loop
  // =========================================================================

  _refreshDebug() {
    const showFps = this.settings?.showFps !== false;
    if (!this.debugVisible) {
      this.ui.updateDebug(showFps ? `${Math.round(this.fps || 0)} FPS` : '');
      return;
    }
    const lines = [];
    lines.push(`MC2Web ${GAME_VERSION}  ${Math.round(this.fps || 0)} FPS`);
    if (!this.world) {
      this.ui.updateDebug(lines.join('\n'));
      return;
    }
    const p = this.player;
    lines.push(`XYZ: ${p.x.toFixed(2)} / ${p.y.toFixed(2)} / ${p.z.toFixed(2)}`);
    const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
    lines.push(`Block: ${bx} ${by} ${bz}   Chunk: ${bx >> 4} ${bz >> 4}`);
    const yawDeg = (((-p.yaw * 180) / Math.PI) % 360 + 360) % 360;
    const faces = ['north', 'east', 'south', 'west'];
    const face = faces[Math.round(yawDeg / 90) % 4];
    lines.push(`Facing: ${face} (yaw ${yawDeg.toFixed(1)}, pitch ${((p.pitch * 180) / Math.PI).toFixed(1)})`);
    let biome = 'Unknown';
    try {
      const info = this.world.generator.columnInfo(bx, bz);
      biome = info ? (BIOME_NAMES[info.biome] || info.biome) : 'Unknown';
    } catch { /* ignore */ }
    lines.push(`Biome: ${biome}`);
    lines.push(`Time: ${Math.floor(this.time)} (day ${this.day})  Weather: ${this.weather}`);
    lines.push(`Mode: ${p.gameMode === 'creative' ? 'Creative' : 'Survival'}  Difficulty: ${this.difficulty}  Seed: ${this.worldMeta?.seed ?? this.world.seed}`);
    const s = this.session;
    if (s) {
      if (s.kind === 'local') {
        lines.push(`Session: Singleplayer  World: ${this.worldMeta?.name || s.meta?.name || ''}`);
      } else {
        lines.push(`Session: Multiplayer ${s.remote?.address || ''}  Players: ${this.remotePlayers.size + 1}${s.remote?.world ? `  World: ${s.remote.world}` : ''}`);
      }
    }
    const chunks = this.renderer.getChunkCount ? this.renderer.getChunkCount() : (this.renderer.chunks?.size || 0);
    lines.push(`Entities: ${this.mobs.size} mobs, ${this.remotePlayers.size} players, ${this.projectiles.size} arrows, ${this.tnts.size} TNT  Chunks: ${chunks}`);
    const hid = this._heldId();
    const hdef = hid ? getItemDef(hid) : null;
    const hs = this.inventory[this.selected];
    let held = hdef ? (hdef.display || hdef.name) : 'Empty';
    if (hdef?.tool) held += ` (${hs?.dur ?? hdef.tool.durability}/${hdef.tool.durability})`;
    if (hs && hs.count > 1) held += ` ×${hs.count}`;
    lines.push(`Held: ${held}`);
    const flags = [];
    if (this.underwater) flags.push('underwater');
    if (this.headInLava) flags.push('in lava');
    if (this.flying) flags.push('flying');
    if (this.sprinting) flags.push('sprinting');
    if (this.onGround) flags.push('grounded');
    if (this.inWater) flags.push('in water');
    if (this.fireTimer > 0) flags.push('on fire');
    lines.push(`State: ${flags.length ? flags.join(', ') : 'idle'}`);
    this.ui.updateDebug(lines.join('\n'));
  }

  update(dt) {
    dt = Math.max(0, Math.min(0.1, Number(dt) || 0));
    if (dt > 0) {
      this._fpsAccum += dt;
      this._fpsFrames++;
      if (this._fpsAccum >= 0.5) {
        this.fps = this._fpsFrames / this._fpsAccum;
        this._fpsAccum = 0;
        this._fpsFrames = 0;
      }
    }

    if (this.state === 'playing' && this.world && this.player.alive) {
      this._updatePlayer(dt);
      if (this.state === 'playing') this._updateLeft(dt);
      if (this.state === 'playing') this._updateEating(dt);
      if (this.state === 'playing') this._updateRight(dt);
      if (this.state === 'playing') this._updateSurvival(dt);

      if (this.state === 'playing') {
        const p = this.player;
        this.renderer.setCamera(p.x, p.y, p.z, p.yaw, p.pitch, EYE_HEIGHT);
        this.renderer.worldTime = this.time;
        this.renderer.setEnv({
          time: this.time, day: this.day, weather: this.weather,
          underwater: !!this.underwater, inLava: !!this.headInLava,
        });
        const lowHealth = p.gameMode !== 'creative' && p.health > 0 && p.health <= 4;
        const fxKey = `${this.underwater ? 1 : 0}|${this.headInLava ? 1 : 0}|${lowHealth ? 1 : 0}`;
        if (fxKey !== this._fxKey) {
          this._fxKey = fxKey;
          this.ui.setScreenFx({ underwater: !!this.underwater, inLava: !!this.headInLava, lowHealth });
        }
        this.renderer.setMoveAnimation(!!this._animMoving, this._animSpeed01);

        const canTarget = !this.ui.modal && !this.ui.isChatOpen();
        if (canTarget) {
          const hit = this._targetBlock();
          if (hit) {
            this.renderer.highlight.visible = true;
            this.renderer.highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          } else {
            this.renderer.highlight.visible = false;
          }
          const m = this.mining;
          if (m) {
            const frac = m.need > 0 ? clamp(m.progress / m.need, 0, 1) : 1;
            this.renderer.breakBox.visible = true;
            this.renderer.breakBox.position.set(m.x + 0.5, m.y + 0.5, m.z + 0.5);
            this.renderer.breakBox.material.opacity = 0.15 + 0.75 * frac;
          } else {
            this.renderer.breakBox.visible = false;
          }
        } else {
          this.renderer.highlight.visible = false;
          this.renderer.breakBox.visible = false;
        }

        this._hudAccum += dt;
        if (this._hudAccum >= 0.1) {
          this._hudAccum = 0;
          this._refreshHud();
        }
        this._debugAccum += dt;
        if (this._debugAccum >= 0.15) {
          this._debugAccum = 0;
          this._refreshDebug();
        }
        this._moveAccum += dt;
        if (this._moveAccum >= 0.05) {
          this._moveAccum = 0;
          this._sendMove(false);
        }
        const s = this.session;
        if (s) {
          s.playTime = (Number(s.playTime) || 0) + dt;
          if (s.kind === 'local' && s.started) {
            s.saveAccum = (Number(s.saveAccum) || 0) + dt;
            if (s.saveAccum >= AUTOSAVE_INTERVAL) {
              s.saveAccum = 0;
              this._saveLocalNow();
            }
          }
        }
      } else {
        this.renderer.highlight.visible = false;
        this.renderer.breakBox.visible = false;
        this.renderer.setMoveAnimation(false, 0);
      }
    } else {
      this.renderer.highlight.visible = false;
      this.renderer.breakBox.visible = false;
      this.renderer.setMoveAnimation(false, 0);
      if (this.state === 'paused' || this.state === 'dead' || this.state === 'title') {
        this._debugAccum += dt;
        if (this._debugAccum >= 0.2) {
          this._debugAccum = 0;
          if (this.debugVisible || this.settings?.showFps !== false) this._refreshDebug();
        }
      }
    }

    this.renderer.frame(dt);
  }
}
