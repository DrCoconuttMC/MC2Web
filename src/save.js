// Persistent singleplayer worlds backed by IndexedDB (with a localStorage fallback).
// We only store metadata plus sparse block diffs, so saves stay tiny.

const DB_NAME = 'mc2web';
const DB_VERSION = 1;
const STORE_WORLDS = 'worlds';
const STORE_SAVES = 'saves';

function hasIDB() {
  try { return typeof indexedDB !== 'undefined'; } catch { return false; }
}

let _dbPromise = null;
function openDB() {
  if (!hasIDB()) return Promise.resolve(null);
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch { resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_WORLDS)) db.createObjectStore(STORE_WORLDS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_SAVES)) db.createObjectStore(STORE_SAVES, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return _dbPromise;
}

function idbRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(name, mode, fn) {
  const db = await openDB();
  if (!db) return null;
  const tx = db.transaction(name, mode);
  const store = tx.objectStore(name);
  const result = await fn(store);
  await new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  return result;
}

// --- localStorage fallback -------------------------------------------------
const LS_WORLDS = 'mc2web:worlds';
const LS_SAVE_PREFIX = 'mc2web:save:';
function lsList() {
  try { return JSON.parse(localStorage.getItem(LS_WORLDS) || '[]'); } catch { return []; }
}
function lsWriteList(list) {
  try { localStorage.setItem(LS_WORLDS, JSON.stringify(list)); } catch { /* ignore */ }
}

export function makeWorldId() {
  return `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function listWorlds() {
  let list;
  const db = await openDB();
  if (db) {
    try {
      list = await withStore(STORE_WORLDS, 'readonly', (s) => idbRequest(s.getAll()));
    } catch { list = null; }
  }
  if (!list) list = lsList();
  return (list || []).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
}

export async function getWorldMeta(id) {
  const list = await listWorlds();
  return list.find((w) => w.id === id) || null;
}

export async function createWorld({ name, seed, gameMode = 'survival', difficulty = 'normal', id = null } = {}) {
  const now = Date.now();
  let seedText = seed == null ? '' : String(seed).trim();
  if (!seedText) seedText = String(Math.floor(Math.random() * 2147483647));
  const meta = {
    id: id || makeWorldId(),
    name: (String(name || '').trim() || 'New World').slice(0, 32),
    seed: seedText,
    gameMode: gameMode === 'creative' ? 'creative' : 'survival',
    difficulty: ['peaceful', 'easy', 'normal', 'hard'].includes(difficulty) ? difficulty : 'normal',
    createdAt: now,
    lastPlayed: now,
    diffCount: 0,
    playTime: 0,
  };
  const db = await openDB();
  if (db) {
    await withStore(STORE_WORLDS, 'readwrite', (s) => idbRequest(s.put(meta)));
  } else {
    const list = lsList();
    list.push(meta);
    lsWriteList(list);
  }
  return meta;
}

export async function updateWorldMeta(id, patch) {
  const db = await openDB();
  if (db) {
    let meta = null;
    try {
      meta = await withStore(STORE_WORLDS, 'readonly', (s) => idbRequest(s.get(id)));
    } catch { meta = null; }
    if (!meta) return null;
    meta = { ...meta, ...patch };
    await withStore(STORE_WORLDS, 'readwrite', (s) => idbRequest(s.put(meta)));
    return meta;
  }
  const list = lsList();
  const i = list.findIndex((w) => w.id === id);
  if (i < 0) return null;
  list[i] = { ...list[i], ...patch };
  lsWriteList(list);
  return list[i];
}

export async function saveWorld(id, data) {
  const now = Date.now();
  const record = { id, data, updated: now };
  const db = await openDB();
  if (db) {
    await withStore(STORE_SAVES, 'readwrite', (s) => idbRequest(s.put(record)));
  } else {
    try { localStorage.setItem(LS_SAVE_PREFIX + id, JSON.stringify(record)); } catch { /* ignore */ }
  }
  await updateWorldMeta(id, { lastPlayed: now, diffCount: Array.isArray(data?.diffs) ? data.diffs.length : 0 });
}

export async function loadWorldSave(id) {
  const db = await openDB();
  if (db) {
    try {
      const rec = await withStore(STORE_SAVES, 'readonly', (s) => idbRequest(s.get(id)));
      return rec ? rec.data : null;
    } catch { return null; }
  }
  try {
    const rec = JSON.parse(localStorage.getItem(LS_SAVE_PREFIX + id) || 'null');
    return rec ? rec.data : null;
  } catch { return null; }
}

export async function deleteWorld(id) {
  const db = await openDB();
  if (db) {
    await withStore(STORE_WORLDS, 'readwrite', (s) => idbRequest(s.delete(id)));
    await withStore(STORE_SAVES, 'readwrite', (s) => idbRequest(s.delete(id)));
  } else {
    lsWriteList(lsList().filter((w) => w.id !== id));
    try { localStorage.removeItem(LS_SAVE_PREFIX + id); } catch { /* ignore */ }
  }
}

// --- Simple key/value settings store --------------------------------------
const SETTINGS_KEY = 'mc2web:settings';
export const DEFAULT_SETTINGS = {
  renderDistance: 6,
  fov: 75,
  sensitivity: 1.0,
  volume: 70,
  showFps: true,
  bob: true,
  playerName: '',
  invertY: false,
};

export function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return { ...DEFAULT_SETTINGS, ...raw };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
}

export function loadPlayerName() {
  try { return localStorage.getItem('mc2web:name') || ''; } catch { return ''; }
}

export function savePlayerName(name) {
  try { localStorage.setItem('mc2web:name', String(name || '')); } catch { /* ignore */ }
}

export function lastServerKey() {
  try { return JSON.parse(localStorage.getItem('mc2web:servers') || '[]'); } catch { return []; }
}

export function saveServerList(list) {
  try { localStorage.setItem('mc2web:servers', JSON.stringify(list)); } catch { /* ignore */ }
}
