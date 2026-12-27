// DOM user interface: title/singleplayer/multiplayer/pause/death screens, HUD,
// chat, inventory/creative/furnace/chest modals, settings, controls, toasts and
// tooltips. All gameplay actions are emitted through a single onAction handler.

import {
  BLOCK_BY_NAME, CREATIVE_ITEMS, CREATIVE_CATEGORIES, GAME_VERSION, getItemDef,
} from '../shared/constants.js';
import {
  lastServerKey, saveServerList, loadPlayerName, savePlayerName,
} from './save.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const SPLASHES = [
  'Now in your browser!', '100% JavaScript!', 'Zero installs!', 'Punch trees!',
  'Dedicated servers inside!', 'WebSocket powered!', 'Clean-room crafted!',
  'Diamonds await!', 'Blocks included!', 'Procedural everything!',
  'Also try /help!', 'Made of pixels!', 'TNT approved!', 'No plugins needed!',
];

const ARMOR_SLOTS = ['head', 'chest', 'legs', 'feet'];
const ARMOR_PLACEHOLDER = ['H', 'C', 'L', 'B'];
const ARMOR_NAMES = ['Helmet', 'Chestplate', 'Leggings', 'Boots'];

function fmtAgo(ts) {
  if (!ts) return 'never';
  const d = Math.max(0, Date.now() - ts);
  const m = Math.floor(d / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  return days < 30 ? `${days}d ago` : new Date(ts).toLocaleDateString();
}

function fmtPlayTime(sec) {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const LOADING_TIPS = [
  'Punch a tree to collect logs. Craft planks, sticks and a crafting table.',
  'Right-click a crafting table to use recipes that need a 3×3 grid.',
  'Coal ore can be found in cliffs and caves. It fuels furnaces for 80 seconds.',
  'Smelt raw iron ore in a furnace to make iron ingots for tools and armor.',
  'Creepers explode when they get close. Keep your distance!',
  'Zombies and skeletons burn in daylight. Build a shelter before nightfall.',
  'Press T to chat, and type /help to see server commands.',
  'TNT can be ignited with flint and steel. Run!',
  'Press F3 to inspect coordinates, biome and world seed.',
  'Armor reduces damage. Craft a full set for maximum protection.',
  'Buckets can pick up and place water or lava sources.',
  'In Creative mode, double-tap Space to fly.',
];

function formatServerAddress(addr) {
  return String(addr || '').trim();
}

export class UI {
  constructor(root, { atlas, icons, audio } = {}) {
    this.root = root;
    this.atlas = atlas;
    this.icons = icons;
    this.audio = audio || { click() {}, hover() {}, open() {}, close() {}, denied() {} };
    this.onAction = () => {};
    this.modal = null;
    this.screen = null;
    this.settings = null;
    this.playerName = loadPlayerName();
    this.cursorStack = null;
    this.pointer = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    this.chatOpen = false;
    this._chatTimers = [];
    this._chatLines = [];
    this._itemNameTimer = null;
    this._tooltipTarget = null;
    this._hudSigs = {};
    this._creative = { cat: 'all', query: '' };
    this._deleteConfirm = { id: null, until: 0 };
    this._mp = { open: null, loading: false, error: null, servers: [], manual: [] };
    this._mpNote = { text: '', kind: '' };
    this._modalScroll = {};
    this._screenScroll = {};
    this.sessionInfo = { mode: 'Singleplayer', worldName: '', seed: '', gameMode: 'survival', difficulty: 'normal' };
    this._buildShell();

    // Assets used for dirt backgrounds.
    if (atlas?.makeDirtBackground) {
      try { document.documentElement.style.setProperty('--dirt-bg', `url(${atlas.makeDirtBackground(4, 64)})`); } catch { /* ignore */ }
    }

    this._bindEvents();
  }

  // -------------------------------------------------------------------------
  // Shell
  // -------------------------------------------------------------------------

  _buildShell() {
    this.root.innerHTML = `
      <div id="screen-fx"></div>
      <div id="hud" class="hidden">
        <div id="crosshair"></div>
        <div id="debug-panel" style="display:none"></div>
        <div id="hud-bottom">
          <div id="hud-status">
            <div id="health-row" class="icon-row"></div>
            <div class="status-right">
              <div id="air-row" class="hidden"></div>
              <div id="hunger-row" class="icon-row"></div>
            </div>
          </div>
          <div id="xp-bar"><div id="xp-fill"></div><span id="xp-level"></span></div>
          <div id="hotbar" class="hotbar"></div>
          <div id="item-name"></div>
        </div>
      </div>
      <div id="screens"></div>
      <div id="chat-layer" class="hidden">
        <div class="chat-log" id="chat-log"></div>
        <div class="chat-input-row hidden" id="chat-input-row">
          <span class="chat-prompt">Chat:</span>
          <input id="chat-input" type="text" maxlength="240" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
        </div>
      </div>
      <div id="modal-layer"><div class="modal-stack" id="modal-stack"></div></div>
      <div id="toast-layer"></div>
      <div id="tooltip"></div>
      <div id="cursor-stack"></div>
    `;
    const $ = (id) => this.root.querySelector(`#${id}`);
    this.el = {
      fx: $('screen-fx'), hud: $('hud'), debug: $('debug-panel'), screens: $('screens'),
      chat: $('chat-layer'), chatLog: $('chat-log'), chatRow: $('chat-input-row'), chatInput: $('chat-input'),
      modalLayer: $('modal-layer'), modalStack: $('modal-stack'), toasts: $('toast-layer'),
      tooltip: $('tooltip'), cursor: $('cursor-stack'), health: $('health-row'), hunger: $('hunger-row'),
      air: $('air-row'), hotbar: $('hotbar'), xpFill: $('xp-fill'), xpLevel: $('xp-level'), itemName: $('item-name'),
    };
    this.chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const text = this.chatInput.value;
        this.hideChatInput();
        this._emit('chatSend', { text });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.hideChatInput();
        this._emit('chatCancel', {});
      }
      e.stopPropagation();
    });
    this.chatInput.addEventListener('keyup', (e) => e.stopPropagation());
  }

  setActionHandler(fn) {
    this.onAction = typeof fn === 'function' ? fn : () => {};
  }

  _emit(action, payload = {}, ev = null) {
    try {
      this.onAction(action, payload, ev);
    } catch (err) {
      console.error(`[UI] action "${action}" failed`, err);
    }
  }

  // -------------------------------------------------------------------------
  // Event delegation
  // -------------------------------------------------------------------------

  _bindEvents() {
    this.root.addEventListener('click', (e) => {
      const el = e.target.closest?.('[data-ui]');
      if (!el || !this.root.contains(el) || el.disabled) return;
      const action = el.dataset.ui;
      const payload = this._payload(el, e);
      const form = el.closest('form');
      if (form && action !== 'slotClick') payload.form = this._formValues(form);
      if (el.tagName === 'A') e.preventDefault();

      // Purely local UI interactions handled here to keep the action surface small.
      if (action === 'toggleCreateWorld') { this._toggleForm('create-world-form'); return; }
      if (action === 'toggleMpForm') { this._toggleMpForm(el.dataset.formId); return; }
      if (action === 'refreshServers') { this._refreshServers(); return; }
      if (action === 'addServer') { this._handleAddServer(payload.form || {}); return; }
      if (action === 'deleteServer') { this._handleDeleteServer(payload.address); return; }
      if (action === 'createServer') { this._handleCreateServer(payload.form || {}); return; }
      if (action === 'creativeCategory') { this._setCreativeCat(el.dataset.cat || 'all'); return; }
      if (action === 'deleteWorld') {
        // Two-step delete confirmation.
        const id = el.dataset.id;
        const now = Date.now();
        if (this._deleteConfirm.id === id && now < this._deleteConfirm.until) {
          this._deleteConfirm = { id: null, until: 0 };
          this._emit('deleteWorld', { id });
        } else {
          // Reset any other confirm buttons.
          for (const b of this.root.querySelectorAll('.row-del.confirm')) {
            b.classList.remove('confirm'); b.textContent = 'Delete';
          }
          this._deleteConfirm = { id, until: now + 4000 };
          el.classList.add('confirm');
          el.textContent = 'Confirm?';
        }
        return;
      }
      this.audio.click?.();
      this._emit(action, payload, e);
    });

    this.root.addEventListener('contextmenu', (e) => {
      const el = e.target.closest?.('[data-ui]');
      if (!el || !this.root.contains(el)) return;
      if (el.dataset.ui === 'slotClick' || el.dataset.ui === 'creativePick') {
        e.preventDefault();
        const payload = this._payload(el, e);
        payload.button = 2;
        this._emit(el.dataset.ui, payload, e);
      } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        // allow native context menu in text fields
      } else {
        e.preventDefault();
      }
    });

    this.root.addEventListener('submit', (e) => {
      const form = e.target.closest?.('form');
      if (!form || !this.root.contains(form)) return;
      e.preventDefault();
      const btn = form.querySelector('button[type="submit"][data-ui]');
      if (btn) btn.click();
    });

    const onInput = (e) => {
      const el = e.target.closest?.('[data-ui-input]');
      if (!el || !this.root.contains(el)) return;
      const action = el.dataset.uiInput;
      if (action === 'creativeSearch') {
        this._creative.query = String(el.value || '');
        this._renderCreativeGrid();
        return;
      }
      let value;
      if (el.type === 'checkbox') value = el.checked;
      else if (el.type === 'range' || el.type === 'number') value = Number(el.value);
      else value = el.value;
      const payload = this._payload(el, e);
      payload.value = value;
      if (action === 'settingChange' || action === 'playerName') {
        if (action === 'settingChange') {
          if (!this.settings) this.settings = {};
          this.settings[payload.key] = value;
          const span = this.root.querySelector(`[data-setting-value="${payload.key}"]`);
          if (span) span.textContent = this._formatSetting(payload.key, value);
        } else {
          this.playerName = String(value || '');
        }
      }
      this._emit(action, payload, e);
    };
    this.root.addEventListener('input', onInput);
    this.root.addEventListener('change', (e) => {
      // 'input' covers modern browsers; only handle change for controls that
      // didn't already emit input (older engines / autofill).
      const el = e.target.closest?.('[data-ui-input]');
      if (!el || !this.root.contains(el)) return;
      if (el.tagName === 'SELECT' || el.type === 'checkbox') {
        if (el._uiHandled) { el._uiHandled = false; return; }
        onInput(e);
      }
    });
    this.root.addEventListener('input', (e) => {
      const el = e.target.closest?.('[data-ui-input]');
      if (el && (el.tagName === 'SELECT' || el.type === 'checkbox')) el._uiHandled = true;
    }, true);

    document.addEventListener('mousemove', (e) => {
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      if (this.cursorStack) {
        this.el.cursor.style.left = `${e.clientX}px`;
        this.el.cursor.style.top = `${e.clientY}px`;
      }
      this._updateTooltip(e);
    });
    document.addEventListener('mouseleave', () => this._hideTooltip());

    window.addEventListener('keydown', (e) => {
      // Enter in chat input handled by its own listener; keep tab focus inside modals reasonable.
      if (e.key === 'Escape' && this.chatOpen) return;
    });
  }

  _payload(el, ev = null) {
    const payload = {};
    for (const [k, v] of Object.entries(el.dataset)) if (k !== 'ui' && k !== 'uiInput') payload[k] = v;
    if (payload.index !== undefined && /^-?\d+$/.test(payload.index)) payload.index = Number(payload.index);
    if (payload.count !== undefined && /^-?\d+$/.test(payload.count)) payload.count = Number(payload.count);
    if (payload.id !== undefined && /^-?\d+$/.test(payload.id)) payload.idNum = Number(payload.id);
    if (ev) payload.shift = !!ev.shiftKey;
    return payload;
  }

  _formValues(form) {
    const out = {};
    for (const el of form.elements) {
      if (!el.name || el.disabled) continue;
      out[el.name] = el.type === 'checkbox' ? el.checked : String(el.value ?? '').trim();
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Tooltip / cursor stack
  // -------------------------------------------------------------------------

  itemTip(stack) {
    const def = getItemDef(stack.id);
    if (!def) return '';
    let tip = def.display || def.name;
    if (def.tool) {
      const max = def.tool.durability;
      tip += `\nDurability: ${stack.dur ?? max} / ${max}`;
      tip += `\nMining speed: ${def.tool.speed}× · Damage: ${def.tool.damage}`;
    }
    if (def.armor) tip += `\nArmor: +${def.armor.points} (${def.armor.slot})`;
    if (def.food) tip += `\nRestores ${def.food} hunger`;
    if (def.fuel) tip += `\nFuel: ${def.fuel}s`;
    return tip;
  }

  _showTooltip(text, x, y) {
    if (!text) { this._hideTooltip(); return; }
    const tt = this.el.tooltip;
    tt.textContent = text;
    tt.style.display = 'block';
    const r = tt.getBoundingClientRect();
    let left = x + 16, top = y + 16;
    if (left + r.width > window.innerWidth - 6) left = Math.max(6, x - r.width - 12);
    if (top + r.height > window.innerHeight - 6) top = Math.max(6, y - r.height - 12);
    tt.style.left = `${left}px`;
    tt.style.top = `${top}px`;
  }

  _hideTooltip() {
    this.el.tooltip.style.display = 'none';
    this._tooltipTarget = null;
  }

  _updateTooltip(e) {
    const el = e.target?.closest?.('[data-tip]');
    if (!el || !this.root.contains(el) || this.cursorStack) {
      this._hideTooltip();
      return;
    }
    this._showTooltip(el.dataset.tip, e.clientX, e.clientY);
  }

  updateCursor(stack) {
    this.cursorStack = stack && stack.count > 0 ? stack : null;
    const el = this.el.cursor;
    if (!this.cursorStack) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    const s = this.cursorStack;
    el.innerHTML = `<img src="${this.icons.get(s.id)}" alt="" draggable="false">` +
      (s.count > 1 ? `<span class="stack-count">${s.count}</span>` : '');
    el.style.display = 'block';
    el.style.left = `${this.pointer.x}px`;
    el.style.top = `${this.pointer.y}px`;
    this._hideTooltip();
  }

  // -------------------------------------------------------------------------
  // Logo
  // -------------------------------------------------------------------------

  prepareLogo(canvas) {
    if (!canvas) return;
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    const text = 'MC2WEB';
    let fontSize = Math.floor(H * 0.58);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = `${fontSize}px "Press Start 2P", "Silkscreen", monospace`;
    let metrics = ctx.measureText(text);
    if (metrics.width > W - 90) {
      fontSize = Math.floor(fontSize * ((W - 90) / metrics.width));
      ctx.font = `${fontSize}px "Press Start 2P", "Silkscreen", monospace`;
      metrics = ctx.measureText(text);
    }
    const x = Math.round((W - metrics.width) / 2);
    const y = Math.round(H * 0.69);
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    // Extruded 3D layers.
    const depth = Math.max(8, Math.round(fontSize * 0.11));
    for (let d = depth; d >= 1; d--) {
      const shade = Math.round(10 + (d / depth) * 20);
      ctx.fillStyle = `rgb(${Math.round(shade * 0.55)}, ${shade + 12}, ${Math.round(shade * 0.4)})`;
      ctx.strokeStyle = '#07130a';
      ctx.lineWidth = Math.max(6, fontSize * 0.075);
      ctx.strokeText(text, x + d * 0.55, y + d);
      ctx.fillText(text, x + d * 0.55, y + d);
    }

    // Front face rendered on an offscreen layer so we can texture-clip it.
    const face = document.createElement('canvas');
    face.width = W; face.height = H;
    const fg = face.getContext('2d');
    fg.textBaseline = 'alphabetic';
    fg.font = ctx.font;
    const grad = fg.createLinearGradient(0, y - fontSize * 0.8, 0, y + fontSize * 0.12);
    grad.addColorStop(0, '#e2ffc4');
    grad.addColorStop(0.3, '#9fe86b');
    grad.addColorStop(0.62, '#66bd40');
    grad.addColorStop(1, '#3d8b2c');
    fg.fillStyle = grad;
    fg.fillText(text, x, y);
    // Pixel-block texture leaning on the letters.
    fg.globalCompositeOperation = 'source-atop';
    let seed = 0x4d433257;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const px = Math.max(5, Math.round(fontSize / 14));
    for (let i = 0; i < 260; i++) {
      const bx = Math.floor(rnd() * (W / px)) * px;
      const by = Math.floor(rnd() * (H / px)) * px;
      fg.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.11)' : 'rgba(0,0,0,0.12)';
      fg.fillRect(bx, by, px * (1 + Math.floor(rnd() * 2)), px);
    }
    // Highlight band near the top and soft shade at the bottom.
    const hi = fg.createLinearGradient(0, y - fontSize * 0.78, 0, y - fontSize * 0.48);
    hi.addColorStop(0, 'rgba(255,255,255,0.38)');
    hi.addColorStop(1, 'rgba(255,255,255,0)');
    fg.fillStyle = hi;
    fg.fillRect(0, 0, W, H);
    const sh = fg.createLinearGradient(0, y - fontSize * 0.2, 0, y + fontSize * 0.08);
    sh.addColorStop(0, 'rgba(0,0,0,0)');
    sh.addColorStop(1, 'rgba(0,0,0,0.3)');
    fg.fillStyle = sh;
    fg.fillRect(0, 0, W, H);

    // Outline behind the front face.
    ctx.strokeStyle = '#0a1908';
    ctx.lineWidth = Math.max(7, fontSize * 0.08);
    ctx.strokeText(text, x, y);
    ctx.drawImage(face, 0, 0);

    // Little grass speckles on top for flavor.
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 26; i++) {
      const sx = x + (i / 26) * metrics.width + (rnd() - 0.5) * 8;
      const sy = y - fontSize * 0.74 + (rnd() - 0.5) * 6;
      ctx.fillStyle = i % 2 ? '#9fe86b' : '#6cc947';
      ctx.fillRect(Math.round(sx), Math.round(sy), px, px);
    }
    ctx.restore();
  }

  pickSplash() {
    return SPLASHES[Math.floor(Math.random() * SPLASHES.length)];
  }

  // -------------------------------------------------------------------------
  // Screens
  // -------------------------------------------------------------------------

  _setScreen(name, html) {
    const scrolls = {};
    for (const el of this.el.screens.querySelectorAll('.list-box')) if (el.id) scrolls[el.id] = el.scrollTop;
    this.screen = name;
    this.el.screens.innerHTML = html;
    for (const el of this.el.screens.querySelectorAll('.list-box')) if (el.id && scrolls[el.id]) el.scrollTop = scrolls[el.id];
    if (name !== 'loading') this._loadingActive = false;
  }

  hideScreens() {
    this.screen = null;
    this.el.screens.innerHTML = '';
  }

  _loadingTip() {
    return LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)];
  }

  showLoading(sub = 'Loading...', tip = null) {
    this._loadingActive = true;
    this._setScreen('loading', `
      <div id="screen-loading" class="screen dirt">
        <div class="loading-box">
          <div class="loading-title">MC2WEB</div>
          <div class="loading-sub" id="loading-sub">${esc(sub)}</div>
          <div class="loading-bar"><div class="loading-fill" id="loading-fill"></div></div>
          <div class="loading-pct" id="loading-pct">0%</div>
          <div class="loading-tip" id="loading-tip">${esc(tip ?? this._loadingTip())}</div>
        </div>
      </div>
    `);
    this._setScreenRaw?.(null);
  }

  updateLoading(frac, sub = null) {
    if (!this._loadingActive) return;
    const pct = Math.max(0, Math.min(1, Number(frac) || 0));
    const fill = this.root.querySelector('#loading-fill');
    const pctEl = this.root.querySelector('#loading-pct');
    const subEl = this.root.querySelector('#loading-sub');
    if (fill) fill.style.width = `${(pct * 100).toFixed(1)}%`;
    if (pctEl) pctEl.textContent = `${Math.round(pct * 100)}%`;
    if (subEl && sub != null) subEl.textContent = sub;
  }

  hideLoading() {
    this._loadingActive = false;
    if (this.screen === 'loading') this.hideScreens();
  }

  showTitle({ splash = null } = {}) {
    this._setScreen('title', `
      <div id="screen-title" class="screen">
        <div class="logo-wrap">
          <canvas class="logo-canvas" id="logo-canvas" width="1100" height="236"></canvas>
          <span class="splash">${esc(splash || this.pickSplash())}</span>
        </div>
        <div class="title-sub">BROWSER VOXEL SANDBOX · v${esc(GAME_VERSION)}</div>
        <div class="title-menu">
          <button class="btn primary" type="button" data-ui="openSingleplayer">Singleplayer</button>
          <button class="btn" type="button" data-ui="openMultiplayer">Multiplayer</button>
          <button class="btn" type="button" data-ui="openSettings">Options...</button>
          <button class="btn" type="button" data-ui="openControls">Controls</button>
        </div>
        <div class="title-footer">
          <span>MC2Web ${esc(GAME_VERSION)}</span>
          <span class="right">Clean-room voxel sandbox<br>Singleplayer &amp; dedicated servers</span>
        </div>
      </div>
    `);
    const canvas = this.root.querySelector('#logo-canvas');
    this.prepareLogo(canvas);
  }

  // ---- Singleplayer --------------------------------------------------------

  async showSingleplayer(worlds = null) {
    if (!worlds) {
      try { worlds = await (await import('./save.js')).listWorlds(); } catch { worlds = []; }
    }
    this._worlds = worlds;
    const grassIcon = this.icons.get(BLOCK_BY_NAME.grass.id);
    const creativeIcon = this.icons.get(BLOCK_BY_NAME.diamond_block.id);
    const rows = worlds.length ? worlds.map((w) => {
      const creative = w.gameMode === 'creative';
      const metaCls = creative ? 'good' : '';
      return `
        <div class="menu-row" data-ui="playWorld" data-id="${esc(w.id)}" data-tip="Click to play ${esc(w.name)}">
          <img class="row-icon" src="${creative ? creativeIcon : grassIcon}" alt="">
          <div class="row-main">
            <div class="row-name">${esc(w.name)}</div>
            <div class="row-meta ${metaCls}">${creative ? 'Creative' : 'Survival'} · ${esc(w.difficulty || 'normal')} · Seed: ${esc(w.seed)}</div>
            <div class="row-meta">Last played ${fmtAgo(w.lastPlayed)} · ${w.diffCount || 0} blocks changed</div>
          </div>
          <div class="row-right">
            <div class="row-stat">${fmtPlayTime(w.playTime)}<small>${creative ? 'CREATIVE' : 'SURVIVAL'}</small></div>
            <button class="row-del" type="button" data-ui="deleteWorld" data-id="${esc(w.id)}">Delete</button>
          </div>
        </div>`;
    }).join('') : `<div class="empty-note">No worlds yet.<br>Create a new world below to start exploring!</div>`;

    this._setScreen('singleplayer', `
      <div id="screen-singleplayer" class="screen dirt deep">
        <div class="menu-wrap">
          <div class="menu-header">
            <img class="header-icon" src="${grassIcon}" alt="">
            <h1>Select World</h1>
            <button class="btn small" type="button" data-ui="backToTitle">Back</button>
          </div>
          <div class="mc-panel dark">
            <div class="panel-heading">Saved Worlds <span class="sub">${worlds.length} world${worlds.length === 1 ? '' : 's'}</span></div>
            <div class="list-box" id="world-list">${rows}</div>
            <div class="menu-actions">
              <button class="btn primary" type="button" data-ui="toggleCreateWorld">Create New World</button>
              <button class="btn" type="button" data-ui="backToTitle">Cancel</button>
            </div>
            <form class="form-panel hidden" id="create-world-form" autocomplete="off">
              <div class="form-grid">
                <div class="form-field span2">
                  <label class="form-label">World Name</label>
                  <input class="field" name="name" maxlength="32" value="New World" placeholder="New World" required>
                </div>
                <div class="form-field">
                  <label class="form-label">Seed (blank = random)</label>
                  <input class="field" name="seed" maxlength="40" placeholder="e.g. 1210 or MC2Web">
                </div>
                <div class="form-field">
                  <label class="form-label">Game Mode</label>
                  <select class="field" name="gameMode">
                    <option value="survival">Survival</option>
                    <option value="creative">Creative</option>
                  </select>
                </div>
                <div class="form-field">
                  <label class="form-label">Difficulty</label>
                  <select class="field" name="difficulty">
                    <option value="peaceful">Peaceful</option>
                    <option value="easy">Easy</option>
                    <option value="normal" selected>Normal</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>
              </div>
              <div class="menu-actions">
                <button class="btn primary" type="submit" data-ui="createWorld">Create World</button>
                <button class="btn" type="button" data-ui="toggleCreateWorld">Cancel</button>
              </div>
            </form>
            <div class="menu-footer-note" id="world-note"></div>
          </div>
        </div>
      </div>
    `);
  }

  setScreenNote(id, text, kind = '') {
    const el = this.root.querySelector(`#${id}`);
    if (el) { el.textContent = text || ''; el.className = `menu-footer-note ${kind}`.trim(); }
  }

  _toggleForm(id) {
    const form = this.root.querySelector(`#${id}`);
    if (!form) return;
    form.classList.toggle('hidden');
    if (!form.classList.contains('hidden')) {
      const first = form.querySelector('input, select');
      first?.focus();
    }
  }

  _toggleMpForm(formId) {
    this._mp.open = this._mp.open === formId ? null : formId;
    this._renderMultiplayer();
  }

  // ---- Multiplayer ---------------------------------------------------------

  async showMultiplayer() {
    this._mp.loading = true;
    this._mp.error = null;
    this._mpNote = { text: '', kind: '' };
    this._mp.open = null;
    this._renderMultiplayer();
    await this._fetchServers();
    this._mp.loading = false;
    this._renderMultiplayer();
  }

  async _fetchServers() {
    let list = [];
    let error = null;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch('/api/servers', { signal: ctrl.signal, headers: { accept: 'application/json' } });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      list = Array.isArray(data?.servers) ? data.servers : [];
    } catch (err) {
      error = err?.name === 'AbortError' ? 'Server list timed out.' : 'Could not reach the server list API.';
    }
    this._mp.servers = list;
    this._mp.error = error;
    this._mp.manual = (lastServerKey() || []).filter((s) => s && typeof s === 'object' && s.address);
  }

  async _refreshServers() {
    this._mp.loading = true;
    this._mpNote = { text: 'Refreshing server list...', kind: '' };
    this._renderMultiplayer();
    await this._fetchServers();
    this._mp.loading = false;
    this._mpNote = this._mp.error ? { text: this._mp.error, kind: 'error' } : { text: 'Server list refreshed.', kind: 'good' };
    this._renderMultiplayer();
  }

  _saveManual(list) {
    this._mp.manual = list;
    saveServerList(list);
  }

  _handleAddServer(form) {
    const address = formatServerAddress(form.address);
    if (!address) { this._mpNote = { text: 'Enter a server address first.', kind: 'error' }; this._renderMultiplayer(); return; }
    const name = String(form.name || '').trim().slice(0, 40) || address;
    const world = String(form.world || '').trim();
    const manual = this._mp.manual.slice();
    if (manual.some((s) => s.address === address && (s.world || '') === world)) {
      this._mpNote = { text: 'That server is already in your list.', kind: 'error' };
      this._renderMultiplayer();
      return;
    }
    manual.push({ name, address, world });
    this._saveManual(manual);
    this._mp.open = null;
    this._mpNote = { text: `Added "${name}" to your server list.`, kind: 'good' };
    this._renderMultiplayer();
  }

  _handleDeleteServer(address) {
    const manual = this._mp.manual.filter((s) => s.address !== address);
    this._saveManual(manual);
    this._mpNote = { text: 'Server removed.', kind: '' };
    this._renderMultiplayer();
  }

  async _handleCreateServer(form) {
    const payload = {
      name: String(form.name || '').trim() || 'New Server',
      motd: String(form.motd || '').trim(),
      seed: String(form.seed || '').trim(),
      gameMode: form.gameMode === 'creative' ? 'creative' : 'survival',
      difficulty: ['peaceful', 'easy', 'normal', 'hard'].includes(form.difficulty) ? form.difficulty : 'normal',
    };
    this._mpNote = { text: 'Creating dedicated server...', kind: '' };
    this._renderMultiplayer();
    try {
      const res = await fetch('/api/servers', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      await this._fetchServers();
      this._mp.open = null;
      this._mpNote = { text: `Server "${payload.name}" is live! Click it to join.`, kind: 'good' };
    } catch (err) {
      this._mpNote = { text: `Could not create server: ${err.message || 'unknown error'}`, kind: 'error' };
    }
    this._renderMultiplayer();
  }

  _serverRows() {
    const rows = [];
    const host = location.host;
    const icon = this.icons.get(BLOCK_BY_NAME.chest.id);
    for (const s of this._mp.servers) {
      const addr = s.address || host;
      const players = s.players ?? 0;
      const max = s.maxPlayers ?? 12;
      const full = players >= max;
      rows.push(`
        <div class="menu-row" data-ui="joinServer" data-address="${esc(addr)}" data-world="${esc(s.id || '')}" data-name="${esc(s.name || '')}" data-tip="Click to join ${esc(s.name || 'server')}">
          <img class="row-icon" src="${icon}" alt="">
          <div class="row-main">
            <div class="row-name">${esc(s.name || 'Server')}</div>
            <div class="row-meta ${full ? 'warn' : 'good'}">${esc(s.motd || 'A dedicated MC2Web server')}</div>
            <div class="row-meta">${esc(addr)} · ${esc(s.gameMode === 'creative' ? 'Creative' : 'Survival')} · ${esc(s.difficulty || 'normal')} · Seed ${esc(s.seed ?? '')}</div>
          </div>
          <div class="row-right">
            <div class="row-stat">${players}/${max}<small>${full ? 'FULL' : 'ONLINE'}</small></div>
          </div>
        </div>`);
    }
    for (const m of this._mp.manual) {
      rows.push(`
        <div class="menu-row" data-ui="joinServer" data-address="${esc(m.address)}" data-world="${esc(m.world || '')}" data-name="${esc(m.name || '')}" data-tip="Click to join ${esc(m.name || m.address)}">
          <img class="row-icon" src="${this.icons.get(1)}" alt="">
          <div class="row-main">
            <div class="row-name">${esc(m.name || m.address)}</div>
            <div class="row-meta good">Saved server · ${esc(m.address)}</div>
            <div class="row-meta">Custom server address${m.world ? ` · world: ${esc(m.world)}` : ''}</div>
          </div>
          <div class="row-right">
            <div class="row-stat">MANUAL<small>SAVED</small></div>
            <button class="row-del" type="button" data-ui="deleteServer" data-address="${esc(m.address)}">Remove</button>
          </div>
        </div>`);
    }
    return rows;
  }

  _mpFormHTML() {
    const open = this._mp.open;
    if (open === 'direct') {
      return `
        <form class="form-panel" id="mp-form-direct" autocomplete="off">
          <div class="panel-heading">Direct Connect <span class="sub">Connect to any MC2Web server</span></div>
          <div class="form-grid">
            <div class="form-field"><label class="form-label">Server Address</label><input class="field" name="address" placeholder="localhost:8080" required></div>
            <div class="form-field"><label class="form-label">World ID (optional)</label><input class="field" name="world" placeholder="default"></div>
          </div>
          <div class="menu-actions">
            <button class="btn primary" type="submit" data-ui="joinServer">Join Server</button>
            <button class="btn" type="button" data-ui="toggleMpForm" data-form-id="direct">Cancel</button>
          </div>
        </form>`;
    }
    if (open === 'add') {
      return `
        <form class="form-panel" id="mp-form-add" autocomplete="off">
          <div class="panel-heading">Add Server <span class="sub">Save an address locally</span></div>
          <div class="form-grid">
            <div class="form-field"><label class="form-label">Server Name</label><input class="field" name="name" maxlength="40" placeholder="My Server"></div>
            <div class="form-field"><label class="form-label">Server Address</label><input class="field" name="address" placeholder="ws://host:8080/ws" required></div>
            <div class="form-field span2"><label class="form-label">World ID (optional)</label><input class="field" name="world" placeholder="leave blank for default"></div>
          </div>
          <div class="menu-actions">
            <button class="btn primary" type="submit" data-ui="addServer">Add to List</button>
            <button class="btn" type="button" data-ui="toggleMpForm" data-form-id="add">Cancel</button>
          </div>
        </form>`;
    }
    if (open === 'create') {
      return `
        <form class="form-panel" id="mp-form-create" autocomplete="off">
          <div class="panel-heading">Create Dedicated Server <span class="sub">Hosted by this node</span></div>
          <div class="form-grid">
            <div class="form-field"><label class="form-label">Server Name</label><input class="field" name="name" maxlength="40" value="My MC2Web Server" required></div>
            <div class="form-field"><label class="form-label">MOTD</label><input class="field" name="motd" maxlength="80" placeholder="Welcome!"></div>
            <div class="form-field"><label class="form-label">Seed (blank = random)</label><input class="field" name="seed" placeholder="e.g. 1210"></div>
            <div class="form-field"><label class="form-label">Game Mode</label><select class="field" name="gameMode"><option value="survival">Survival</option><option value="creative">Creative</option></select></div>
            <div class="form-field"><label class="form-label">Difficulty</label><select class="field" name="difficulty"><option value="peaceful">Peaceful</option><option value="easy">Easy</option><option value="normal" selected>Normal</option><option value="hard">Hard</option></select></div>
          </div>
          <div class="menu-actions">
            <button class="btn primary" type="submit" data-ui="createServer">Create &amp; Host</button>
            <button class="btn" type="button" data-ui="toggleMpForm" data-form-id="create">Cancel</button>
          </div>
        </form>`;
    }
    return '';
  }

  _renderMultiplayer() {
    if (this.screen !== 'multiplayer') return;
    const scroller = this.root.querySelector('#server-list');
    const prevScroll = scroller ? scroller.scrollTop : 0;
    const note = this.root.querySelector('#mp-note');
    const keepNote = { text: note?.textContent || '', kind: note?.dataset.kind || '' };
    if (!this._mpNote.text && keepNote.text) this._mpNote = keepNote;

    const rows = this._serverRows();
    let listHTML;
    if (this._mp.loading && rows.length === 0) {
      listHTML = `<div class="empty-note">Scanning for servers...</div>`;
    } else if (rows.length === 0) {
      listHTML = `<div class="empty-note">${this._mp.error ? esc(this._mp.error) : 'No servers listed yet.'}<br>Use <b>Direct Connect</b> or create a dedicated server below.</div>`;
    } else {
      listHTML = rows.join('');
    }
    const noteText = this._mpNote.text || (this._mp.error && rows.length ? this._mp.error : '');
    const noteKind = this._mpNote.text ? this._mpNote.kind : (this._mp.error && rows.length ? 'error' : '');
    const icon = this.icons.get(BLOCK_BY_NAME.chest.id);

    this._setScreen('multiplayer', `
      <div id="screen-multiplayer" class="screen dirt deep">
        <div class="menu-wrap">
          <div class="menu-header">
            <img class="header-icon" src="${icon}" alt="">
            <h1>Play Multiplayer</h1>
            <button class="btn small" type="button" data-ui="backToTitle">Back</button>
          </div>
          <div class="mc-panel dark">
            <div class="panel-heading">Server List <span class="sub">${this._mp.servers.length} hosted · ${this._mp.manual.length} saved</span></div>
            <div class="form-panel" style="margin-top:0;margin-bottom:8px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">
              <label class="form-label" for="mp-name">Player Name</label>
              <input class="field" id="mp-name" data-ui-input="playerName" style="max-width:260px;flex:1" maxlength="16" placeholder="Steve" value="${esc(this.playerName)}" autocomplete="off" spellcheck="false">
              <span class="menu-hint" style="font-size:17px">Shown to other players</span>
            </div>
            <div class="list-box" id="server-list">${listHTML}</div>
            <div class="menu-actions">
              <button class="btn primary" type="button" data-ui="toggleMpForm" data-form-id="direct">Direct Connect</button>
              <button class="btn" type="button" data-ui="toggleMpForm" data-form-id="add">Add Server</button>
              <button class="btn" type="button" data-ui="toggleMpForm" data-form-id="create">Create Server</button>
              <button class="btn" type="button" data-ui="refreshServers">Refresh</button>
            </div>
            ${this._mpFormHTML()}
            <div class="menu-footer-note ${noteKind}" id="mp-note" data-kind="${noteKind}">${esc(noteText)}</div>
          </div>
        </div>
      </div>
    `);
    const list = this.root.querySelector('#server-list');
    if (list) list.scrollTop = prevScroll;
  }

  // ---- Pause / death -------------------------------------------------------

  showPause() {
    const info = this.sessionInfo || {};
    this._setScreen('pause', `
      <div id="screen-pause" class="screen dirt deep">
        <div class="menu-wrap" style="width:min(460px,92vw)">
          <div class="menu-header">
            <h1>Game Menu</h1>
          </div>
          <div class="mc-panel dark">
            <div class="title-menu" style="width:100%">
              <button class="btn primary wide" type="button" data-ui="resume">Back to Game</button>
              <button class="btn wide" type="button" data-ui="openSettings">Options...</button>
              <button class="btn wide" type="button" data-ui="openControls">Controls</button>
              <button class="btn danger wide" type="button" data-ui="saveQuit">Save and Quit to Title</button>
            </div>
            <div class="menu-footer-note" style="text-align:center">${esc(info.worldName || 'World')} · ${esc(info.gameMode === 'creative' ? 'Creative' : 'Survival')} · ${esc(info.difficulty || 'normal')}${info.mode ? ` · ${esc(info.mode)}` : ''}</div>
          </div>
        </div>
      </div>
    `);
  }

  showDeath({ message = 'You ran out of health.', stats = '' } = {}) {
    this._setScreen('death', `
      <div id="screen-death" class="screen" style="background:rgba(60,0,0,0.42)">
        <div class="death-panel modal-card">
          <h2 class="death-title">You Died!</h2>
          <p class="death-sub">${esc(message)}</p>
          <div class="death-stats">${esc(stats)}</div>
          <div class="modal-buttons">
            <button class="btn primary wide" type="button" data-ui="respawn">Respawn</button>
            <button class="btn wide" type="button" data-ui="saveQuit">Title Screen</button>
          </div>
        </div>
      </div>
    `);
  }

  setSessionInfo(info) {
    this.sessionInfo = { ...this.sessionInfo, ...info };
  }

  // ---- Modal base ----------------------------------------------------------

  _captureModalState() {
    const state = { scrolls: {}, active: null };
    for (const el of this.el.modalStack.querySelectorAll('[data-keep-scroll]')) {
      state.scrolls[el.dataset.keepScroll] = el.scrollTop;
    }
    const a = document.activeElement;
    if (a && this.el.modalStack.contains(a) && a.id) {
      state.active = { id: a.id, start: a.selectionStart, end: a.selectionEnd };
    }
    return state;
  }

  _applyModalState(state) {
    if (!state) return;
    for (const el of this.el.modalStack.querySelectorAll('[data-keep-scroll]')) {
      const v = state.scrolls[el.dataset.keepScroll];
      if (v) el.scrollTop = v;
    }
    if (state.active) {
      const a = this.root.querySelector(`#${state.active.id}`);
      if (a) {
        a.focus({ preventScroll: true });
        try { if (state.active.start != null) a.setSelectionRange(state.active.start, state.active.end); } catch { /* ignore */ }
      }
    }
  }

  _renderModal(html) {
    const state = this._captureModalState();
    this.el.modalLayer.classList.add('active');
    this.el.modalStack.innerHTML = html;
    this._applyModalState(state);
  }

  hideModals() {
    this.el.modalLayer.classList.remove('active');
    this.el.modalStack.innerHTML = '';
    this.modal = null;
    this._hideTooltip();
  }

  // ---- Inventory / creative ------------------------------------------------

  _armorTip(i, stack) {
    if (stack) return undefined;
    return `${ARMOR_NAMES[i]} slot\nEquip armor by placing it here`;
  }

  _invSection(inv, selected) {
    let h = '<div class="inv-grid three-rows">';
    for (let i = 9; i < 36; i++) h += this._slotHTML('inv', i, inv[i]);
    h += '</div><div class="inv-grid">';
    for (let i = 0; i < 9; i++) h += this._slotHTML('inv', i, inv[i], { selected: i === selected });
    h += '</div>';
    return h;
  }

  _slotHTML(kind, index, stack, opts = {}) {
    const def = stack ? getItemDef(stack.id) : null;
    let inner = '';
    if (stack && def) {
      inner += `<img class="icon" src="${this.icons.get(stack.id)}" alt="" draggable="false">`;
      if (stack.count > 1) inner += `<span class="stack-count">${stack.count}</span>`;
      if (def.tool && stack.dur != null) {
        const frac = Math.max(0, Math.min(1, stack.dur / def.tool.durability));
        const col = frac > 0.5 ? '#3ee04a' : frac > 0.25 ? '#f0d43c' : '#e84b3c';
        inner += `<span class="dur-bar"><span class="dur-fill" style="width:${(frac * 100).toFixed(1)}%;background:${col}"></span></span>`;
      }
    } else if (opts.placeholder) {
      inner = `<span class="slot-placeholder">${esc(opts.placeholder)}</span>`;
    }
    const tip = opts.tip !== undefined ? opts.tip : (stack ? this.itemTip(stack) : '');
    const cls = ['inv-slot'];
    if (opts.selected) cls.push('selected');
    if (opts.readonly) cls.push('readonly');
    return `<button type="button" class="${cls.join(' ')}" data-ui="slotClick" data-kind="${kind}" data-index="${index}"${tip ? ` data-tip="${esc(tip)}"` : ''}>${inner}</button>`;
  }

  _recipeHTML(vm) {
    const recipes = Array.isArray(vm.recipes) ? vm.recipes.slice() : [];
    if (!recipes.length) return '<div class="recipe-empty">No recipes available.</div>';
    recipes.sort((a, b) => (b.can ? 1 : 0) - (a.can ? 1 : 0));
    return recipes.map(({ recipe, can }) => {
      const rdef = getItemDef(recipe.result.id);
      if (!rdef) return '';
      const needs = recipe.ingredients.map((ing) => {
        const d = getItemDef(ing.id);
        return `${ing.count}× ${d ? (d.display || d.name) : '?'}`;
      }).join(', ');
      const station = recipe.station === 'table' ? '\nRequires a crafting table' : '';
      const icon = this.icons.get(recipe.result.id);
      const ings = recipe.ingredients.map((ing) => (
        `<span class="recipe-ing" style="display:inline-flex;align-items:center"><img src="${this.icons.get(ing.id)}" alt=""><span>${ing.count}</span></span>`
      )).join('');
      return `
        <button type="button" class="recipe-row ${can ? 'can' : 'disabled'}" data-ui="craftRecipe" data-key="${esc(recipe.key)}" data-tip="${esc(`${rdef.display || rdef.name}${recipe.result.count > 1 ? ` ×${recipe.result.count}` : ''}\nNeeds: ${needs}${station}\nClick to craft · Shift-click to craft many`)}">
          <img src="${icon}" alt="" draggable="false">
          <span class="recipe-main">
            <span class="recipe-name">${esc(rdef.display || rdef.name)}${recipe.result.count > 1 ? ` ×${recipe.result.count}` : ''}</span>
            <span style="display:flex;flex-wrap:wrap;gap:2px 6px;align-items:center">${ings}</span>
            ${recipe.station === 'table' && !vm.hasTable ? '<span class="recipe-needs">Needs crafting table</span>' : ''}
          </span>
        </button>`;
    }).join('');
  }

  showInventory(vm) {
    this.modal = 'inventory';
    if (vm.gameMode === 'creative') {
      this._creativeVm = vm;
      this._renderModal(this._creativeHTML(vm));
    } else {
      const inv = vm.inv || new Array(36).fill(null);
      const armor = vm.armor || new Array(4).fill(null);
      const armorSlots = [0, 1, 2, 3].map((i) => this._slotHTML('armor', i, armor[i], {
        placeholder: ARMOR_PLACEHOLDER[i], tip: this._armorTip(i, armor[i]),
      })).join('');
      const html = `
        <div class="inventory-panel mc-panel modal-card">
          <div class="inv-left">
            <div class="armor-col">${armorSlots}</div>
            <div class="inv-info">
              <b>${esc(vm.playerName || 'Player')}</b>
              Survival<br>Armor ${vm.armorPoints || 0}/20<br>HP ${vm.health ?? 20}/20<br>Hunger ${vm.hunger ?? 20}/20
            </div>
          </div>
          <div class="inv-center">
            <div class="inv-title-row">
              <span class="inv-title">Inventory</span>
              <span class="inv-sub">Press E or Esc to close</span>
            </div>
            ${this._invSection(inv, vm.selected || 0)}
          </div>
          <div class="inv-right">
            <div class="inv-title-row">
              <span class="inv-title">Crafting</span>
              <span class="inv-sub">${vm.hasTable ? 'Table nearby' : 'Basic recipes'}</span>
            </div>
            <div class="recipe-list" data-keep-scroll="recipes">${this._recipeHTML(vm)}</div>
          </div>
        </div>`;
      this._renderModal(html);
    }
  }

  _creativeItems() {
    const { cat, query } = this._creative;
    const q = String(query || '').trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    return CREATIVE_ITEMS.map((id) => ({ id, def: getItemDef(id) })).filter(({ def }) => {
      if (!def) return false;
      if (cat !== 'all') {
        if (cat === 'misc') { if (def.category !== 'misc' && def.category !== 'redstone') return false; }
        else if (def.category !== cat) return false;
      }
      if (!tokens.length) return true;
      const hay = `${def.display || def.name || ''} ${def.key || ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    }).map((x) => x.id);
  }

  _creativeGridHTML() {
    const items = this._creativeItems();
    if (!items.length) return '<div class="empty-note" style="grid-column:1/-1">No items match your search.</div>';
    return items.map((id) => {
      const def = getItemDef(id);
      return `<button type="button" class="inv-slot" data-ui="creativePick" data-id="${id}" data-tip="${esc(def.display || def.name)}">` +
        `<img class="icon" src="${this.icons.get(id)}" alt="" draggable="false"></button>`;
    }).join('');
  }

  _renderCreativeGrid() {
    const grid = this.root.querySelector('#creative-grid');
    if (grid) grid.innerHTML = this._creativeGridHTML();
    for (const b of this.root.querySelectorAll('.creative-cats .cat-btn')) {
      b.classList.toggle('active', b.dataset.cat === this._creative.cat);
    }
  }

  _setCreativeCat(cat) {
    this._creative.cat = cat || 'all';
    this._renderCreativeGrid();
  }

  _creativeHTML(vm) {
    const inv = vm.inv || new Array(36).fill(null);
    const cats = CREATIVE_CATEGORIES.map((c) => (
      `<button type="button" class="cat-btn ${this._creative.cat === c.id ? 'active' : ''}" data-ui="creativeCategory" data-cat="${esc(c.id)}">${esc(c.label)}</button>`
    )).join('');
    let hotbar = '';
    for (let i = 0; i < 9; i++) hotbar += this._slotHTML('inv', i, inv[i], { selected: i === (vm.selected || 0) });
    return `
      <div class="inventory-panel mc-panel modal-card creative-panel">
        <div class="creative-top">
          <span class="inv-title">Creative Inventory</span>
          <input class="creative-search" id="creative-search" type="text" data-ui-input="creativeSearch" placeholder="Search items..." value="${esc(this._creative.query)}" autocomplete="off" spellcheck="false">
          <button class="btn small" type="button" data-ui="closeModal">Done</button>
        </div>
        <div class="creative-body">
          <div class="creative-cats" data-keep-scroll="cats">${cats}</div>
          <div class="creative-grid" id="creative-grid" data-keep-scroll="cgrid">${this._creativeGridHTML()}</div>
        </div>
        <div class="creative-bottom">
          <div class="creative-hint">Click an item to grab a stack, right-click for one, or shift-click to send it straight to your inventory. Press E or Esc to close.</div>
          <div class="creative-hotbar">${hotbar}</div>
        </div>
      </div>`;
  }

  // ---- Furnace / chest -----------------------------------------------------

  showFurnace(vm) {
    this.modal = 'furnace';
    const slots = vm.slots || [null, null, null];
    const burn = vm.burn || 0, burnMax = vm.burnMax || 0, cook = vm.cook || 0;
    const burnPct = burn > 0 && burnMax > 0 ? Math.max(8, Math.min(100, (burn / burnMax) * 100)) : 0;
    const cookPct = Math.max(0, Math.min(100, (cook / 8) * 100));
    const html = `
      <div class="container-panel mc-panel modal-card">
        <div class="inv-title-row" style="width:100%">
          <span class="inv-title">Furnace</span>
          <span class="inv-sub">${burn > 0 ? `Smelting · ${Math.ceil(burn)}s fuel left` : 'Idle'}</span>
        </div>
        <div class="furnace-top">
          <div class="furnace-col">
            ${this._slotHTML('furnace', 0, slots[0], { placeholder: 'In', tip: slots[0] ? undefined : 'Smeltable input\nOres, sand, cobblestone, logs, raw food...' })}
            <div class="flame" data-tip="Fuel flame ${burn > 0 ? `${Math.ceil(burn)}s remaining` : 'not burning'}"><div class="flame-fill" style="height:${burnPct.toFixed(1)}%"></div></div>
            ${this._slotHTML('furnace', 1, slots[1], { placeholder: 'Fuel', tip: slots[1] ? undefined : 'Fuel slot\nCoal, charcoal, planks, logs, sticks...' })}
          </div>
          <div class="furnace-arrow" data-tip="Smelting progress ${Math.round(cookPct)}%"><div class="arrow-fill" style="width:${cookPct.toFixed(1)}%"></div></div>
          <div class="furnace-col">
            ${this._slotHTML('furnace', 2, slots[2], { readonly: true, placeholder: 'Out', tip: slots[2] ? undefined : 'Smelted output\nTakes ' + (cookPct > 0 ? 'a moment' : '8 seconds') + ' per item' })}
          </div>
        </div>
        <div class="container-sub">Inventory</div>
        ${this._invSection(vm.inv || new Array(36).fill(null), vm.selected || 0)}
      </div>`;
    this._renderModal(html);
  }

  showChest(vm) {
    this.modal = 'chest';
    const slots = vm.slots || new Array(27).fill(null);
    let grid = '';
    for (let i = 0; i < 27; i++) grid += this._slotHTML('chest', i, slots[i]);
    const html = `
      <div class="container-panel mc-panel modal-card">
        <div class="inv-title-row" style="width:100%">
          <span class="inv-title">Chest</span>
          <span class="inv-sub">27 slots</span>
        </div>
        <div class="chest-grid">${grid}</div>
        <div class="container-sub">Inventory</div>
        ${this._invSection(vm.inv || new Array(36).fill(null), vm.selected || 0)}
      </div>`;
    this._renderModal(html);
  }

  // ---- Settings / controls / errors ---------------------------------------

  _formatSetting(key, value) {
    switch (key) {
      case 'renderDistance': return `${value} chunks`;
      case 'fov': return `${value}°`;
      case 'sensitivity': return `${Math.round(Number(value) * 100)}%`;
      case 'volume': return `${value}%`;
      default: return String(value);
    }
  }

  showSettings(settings) {
    this.settings = { ...settings };
    this.modal = 'settings';
    const s = this.settings;
    const slider = (key, label, min, max, step) => `
      <div class="setting-row">
        <span class="setting-label">${esc(label)}</span>
        <input class="field" type="range" min="${min}" max="${max}" step="${step}" value="${Number(s[key])}" data-ui-input="settingChange" data-key="${key}" data-type="number">
        <span class="setting-value" data-setting-value="${key}">${esc(this._formatSetting(key, s[key]))}</span>
      </div>`;
    const check = (key, label, hint) => `
      <label class="setting-check-row">
        <span><span class="setting-label">${esc(label)}</span><br><span style="font-family:var(--font-body);font-size:19px;color:#bdb4a6">${esc(hint)}</span></span>
        <input type="checkbox" ${s[key] ? 'checked' : ''} data-ui-input="settingChange" data-key="${key}">
      </label>`;
    const html = `
      <div class="settings-panel mc-panel dark modal-card">
        <div class="panel-heading">Options <span class="sub">Changes save automatically</span></div>
        <div class="setting-row">
          <span class="setting-label">Player Name</span>
          <input class="field" style="grid-column:span 2" type="text" maxlength="16" value="${esc(this.playerName || '')}" placeholder="Steve" data-ui-input="playerName" autocomplete="off" spellcheck="false">
        </div>
        ${slider('renderDistance', 'Render Distance', 2, 12, 1)}
        ${slider('fov', 'Field of View', 50, 110, 1)}
        ${slider('sensitivity', 'Mouse Sensitivity', 0.2, 2.5, 0.05)}
        ${slider('volume', 'Volume', 0, 100, 1)}
        ${check('showFps', 'Show FPS', 'Compact frame counter; press F3 for full debug info')}
        ${check('bob', 'View Bobbing', 'Reserved for hand & camera bob tuning')}
        ${check('invertY', 'Invert Mouse', 'Flip vertical camera look')}
        <div class="settings-actions">
          <button class="btn primary" type="button" data-ui="closeModal">Done</button>
        </div>
      </div>`;
    this._renderModal(html);
  }

  showControls() {
    this.modal = 'controls';
    const keys = [
      ['W A S D', 'Move around'],
      ['Mouse', 'Look around'],
      ['Space', 'Jump / swim up · double-tap to toggle flight in Creative'],
      ['Shift', 'Sneak / fly down'],
      ['Ctrl or double-tap W', 'Sprint (survival consumes extra hunger)'],
      ['Left Click', 'Mine block / attack mobs (hold to keep mining or attacking)'],
      ['Right Click', 'Place block / use item / open containers / eat food'],
      ['Right Click (bow)', 'Hold to draw, release to shoot arrows'],
      ['Middle Click', 'Pick block in Creative mode'],
      ['1 – 9 / Mouse Wheel', 'Select hotbar slot'],
      ['E', 'Open inventory & crafting'],
      ['T or /', 'Open chat · /help lists server commands'],
      ['F3', 'Toggle detailed debug overlay'],
      ['Esc', 'Pause / close current screen'],
    ].map(([k, d]) => `<span class="key">${esc(k)}</span><span>${esc(d)}</span>`).join('');
    const html = `
      <div class="controls-panel mc-panel dark modal-card">
        <div class="panel-heading">Controls <span class="sub">Keyboard &amp; mouse</span></div>
        <div class="controls-list">${keys}</div>
        <div class="controls-note">
          <b>Survival tips:</b> Punch trees for logs, craft planks and sticks, then a crafting table and wooden pickaxe.
          Right-click a crafting table to open the recipe book; right-click furnaces and chests to use them.
          In multiplayer, type <b>/help</b> in chat for commands like <b>/time set night</b>, <b>/gamemode creative</b>, <b>/give diamond_pickaxe</b>, <b>/tp</b>, <b>/summon pig 3</b> and <b>/weather thunder</b>.
        </div>
        <div class="settings-actions">
          <button class="btn primary" type="button" data-ui="closeModal">Done</button>
        </div>
      </div>`;
    this._renderModal(html);
  }

  showError(message, { title = 'Something went wrong', button = 'Back', dismissible = true } = {}) {
    this.modal = 'error';
    const html = `
      <div class="small-panel mc-panel dark modal-card">
        <h2>${esc(title)}</h2>
        <p>${esc(message)}</p>
        <div class="modal-buttons">
          ${dismissible ? `<button class="btn primary" type="button" data-ui="closeModal">${esc(button)}</button>` : ''}
        </div>
      </div>`;
    this._renderModal(html);
  }

  // -------------------------------------------------------------------------
  // HUD
  // -------------------------------------------------------------------------

  showHUD() { this.el.hud.classList.remove('hidden'); }

  hideHUD() { this.el.hud.classList.add('hidden'); this._hudSigs = {}; }

  _hudModelSig(model) {
    return JSON.stringify([model.health, model.hunger, model.air, model.showAir]);
  }

  updateHUD(model) {
    if (!model) return;
    const health = Math.max(0, Math.min(20, Number(model.health) || 0));
    const hunger = Math.max(0, Math.min(20, Number(model.hunger) || 0));
    const air = model.air == null ? 1 : Math.max(0, Math.min(1, Number(model.air)));
    const showAir = !!model.showAir;
    const hs = `${health}|${hunger}|${air.toFixed(3)}|${showAir}`;
    if (this._hudSigs.status !== hs) {
      this._hudSigs.status = hs;
      let hearts = '';
      for (let i = 0; i < 10; i++) {
        const pts = health - i * 2;
        const kind = pts >= 2 ? 'heart' : pts >= 1 ? 'heart_half' : 'heart_empty';
        hearts += `<img src="${this.icons.hud(kind)}" alt="">`;
      }
      this.el.health.innerHTML = hearts;
      let food = '';
      for (let i = 0; i < 10; i++) {
        const pts = hunger - i * 2;
        const kind = pts >= 2 ? 'food' : pts >= 1 ? 'food_half' : 'food_empty';
        food += `<img src="${this.icons.hud(kind)}" alt="">`;
      }
      this.el.hunger.innerHTML = food;
      if (showAir) {
        this.el.air.classList.remove('hidden');
        const bubbles = Math.ceil(air * 10);
        let h = '';
        for (let i = 0; i < 10; i++) {
          h += i < bubbles ? `<img src="${this.icons.hud(bubbles <= 2 && i === bubbles - 1 ? 'bubble_pop' : 'bubble')}" alt="">` : '';
        }
        this.el.air.innerHTML = h;
      } else {
        this.el.air.classList.add('hidden');
        this.el.air.innerHTML = '';
      }
    }
    const xp = Math.max(0, Math.min(1, Number(model.xp) || 0));
    const level = Math.max(0, Math.floor(Number(model.level) || 0));
    const xs = `${xp.toFixed(4)}|${level}`;
    if (this._hudSigs.xp !== xs) {
      this._hudSigs.xp = xs;
      this.el.xpFill.style.width = `${(xp * 100).toFixed(1)}%`;
      this.el.xpLevel.textContent = level > 0 ? String(level) : '';
    }
    const inv = model.inv || [];
    const hot = [];
    for (let i = 0; i < 9; i++) {
      const s = inv[i];
      hot.push(s ? [s.id, s.count, s.dur ?? null] : null);
    }
    const hotSig = JSON.stringify([model.selected, hot]);
    if (this._hudSigs.hotbar !== hotSig) {
      this._hudSigs.hotbar = hotSig;
      let h = '';
      for (let i = 0; i < 9; i++) {
        const s = inv[i];
        const def = s ? getItemDef(s.id) : null;
        let inner = '';
        if (s && def) {
          inner += `<img class="icon" src="${this.icons.get(s.id)}" alt="" draggable="false">`;
          if (s.count > 1) inner += `<span class="stack-count">${s.count}</span>`;
          if (def.tool && s.dur != null) {
            const frac = Math.max(0, Math.min(1, s.dur / def.tool.durability));
            const col = frac > 0.5 ? '#3ee04a' : frac > 0.25 ? '#f0d43c' : '#e84b3c';
            inner += `<span class="dur-bar"><span class="dur-fill" style="width:${(frac * 100).toFixed(1)}%;background:${col}"></span></span>`;
          }
        }
        h += `<div class="hotbar-slot hud-slot ${model.selected === i ? 'selected' : ''}" data-slot="${i}">${inner}</div>`;
      }
      this.el.hotbar.innerHTML = h;
    }
  }

  showItemName(text) {
    const el = this.el.itemName;
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('show', !!text);
    clearTimeout(this._itemNameTimer);
    if (text) this._itemNameTimer = setTimeout(() => el.classList.remove('show'), 1700);
  }

  updateDebug(text) {
    const el = this.el.debug;
    if (!el) return;
    if (!text) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    if (el.textContent !== text) el.textContent = text;
  }

  // -------------------------------------------------------------------------
  // Chat
  // -------------------------------------------------------------------------

  setChatVisible(visible) {
    this.el.chat.classList.toggle('hidden', !visible);
    if (!visible) this.hideChatInput();
  }

  pushChat({ from = '', text = '', kind = 'chat' } = {}) {
    const log = this.el.chatLog;
    const line = document.createElement('div');
    const k = kind || 'chat';
    let cls = 'chat-line';
    if (k === 'system' || k === 'success' || k === 'error') cls += ` system${k !== 'system' ? ` ${k}` : ''}`;
    else if (k === 'me') cls += ' me';
    line.className = cls;
    if (from) {
      const f = document.createElement('span');
      f.className = 'chat-from';
      f.textContent = `<${from}> `;
      line.appendChild(f);
      line.appendChild(document.createTextNode(String(text)));
    } else {
      line.textContent = String(text);
    }
    log.appendChild(line);
    const entry = { el: line, timer: null };
    this._chatLines.push(entry);
    while (this._chatLines.length > 30) {
      const old = this._chatLines.shift();
      clearTimeout(old.timer);
      old.el.remove();
    }
    if (!this.chatOpen) {
      entry.timer = setTimeout(() => {
        line.classList.add('fade');
        entry.timer = setTimeout(() => { line.remove(); this._chatLines = this._chatLines.filter((e) => e !== entry); }, 900);
      }, from ? 9000 : 12000);
    }
    // Newest messages are always visible.
    this.el.chatLog.scrollTop = this.el.chatLog.scrollHeight;
  }

  clearChat() {
    for (const e of this._chatLines) clearTimeout(e.timer);
    this._chatLines = [];
    this.el.chatLog.innerHTML = '';
  }

  isChatOpen() { return this.chatOpen; }

  showChatInput(initial = '') {
    this.chatOpen = true;
    for (const e of this._chatLines) {
      clearTimeout(e.timer);
      e.timer = null;
      e.el.classList.remove('fade');
    }
    this.el.chatRow.classList.remove('hidden');
    this.el.chatInput.value = initial;
    this.el.chatInput.focus();
    const len = this.el.chatInput.value.length;
    try { this.el.chatInput.setSelectionRange(len, len); } catch { /* ignore */ }
  }

  hideChatInput() {
    if (!this.chatOpen && this.el.chatRow.classList.contains('hidden')) return;
    this.chatOpen = false;
    this.el.chatRow.classList.add('hidden');
    this.el.chatInput.blur();
    this.el.chatInput.value = '';
    if (this.cursorStack) return;
    for (const e of this._chatLines) {
      if (e.timer) continue;
      e.timer = setTimeout(() => {
        e.el.classList.add('fade');
        e.timer = setTimeout(() => { e.el.remove(); this._chatLines = this._chatLines.filter((x) => x !== e); }, 900);
      }, 5000);
    }
  }

  // -------------------------------------------------------------------------
  // Screen effects, toasts
  // -------------------------------------------------------------------------

  setScreenFx({ underwater = false, inLava = false, lowHealth = false } = {}) {
    const fx = this.el.fx;
    fx.classList.toggle('underwater', !!underwater);
    fx.classList.toggle('lava', !!inLava);
    fx.classList.toggle('low-health', !!lowHealth);
  }

  flashHurt() {
    const fx = this.el.fx;
    fx.classList.remove('hurt');
    void fx.offsetWidth;
    fx.classList.add('hurt');
  }

  toast(text, kind = '') {
    if (!text) return;
    const layer = this.el.toasts;
    const el = document.createElement('div');
    el.className = `toast ${kind}`.trim();
    el.textContent = String(text);
    layer.appendChild(el);
    while (layer.children.length > 5) layer.firstElementChild.remove();
    setTimeout(() => el.classList.add('leaving'), 3300);
    setTimeout(() => el.remove(), 3700);
  }

  async copyText(text) {
    try { await navigator.clipboard?.writeText(String(text)); } catch { /* ignore */ }
  }

  // ---- Name helpers --------------------------------------------------------

  setPlayerName(name) {
    this.playerName = String(name || '');
    savePlayerName(this.playerName);
    const el = this.root.querySelector('#mp-name');
    if (el && document.activeElement !== el && el.value !== this.playerName) el.value = this.playerName;
  }
}
