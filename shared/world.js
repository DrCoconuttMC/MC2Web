// A deterministic voxel world with a sparse overlay of player/server modifications.

import { BLOCKS, BLOCK_BY_ID, BLOCK_BY_NAME, CHUNK_SIZE, WORLD_HEIGHT, SEA_LEVEL, AIR } from './constants.js';
import { WorldGenerator, CS, WH } from './worldgen.js';
import { parseSeed } from './noise.js';

export const SOLID_BY_ID = new Uint8Array(256);
export const OPAQUE_BY_ID = new Uint8Array(256);
export const LIQUID_BY_ID = new Uint8Array(256);
export const LIGHT_BY_ID = new Uint8Array(256);
export const REPLACEABLE_BY_ID = new Uint8Array(256);
for (const b of BLOCKS) {
  if (!b) continue;
  SOLID_BY_ID[b.id] = b.solid ? 1 : 0;
  OPAQUE_BY_ID[b.id] = b.opaque ? 1 : 0;
  LIQUID_BY_ID[b.id] = b.liquid ? (b.liquid === 'lava' ? 2 : 1) : 0;
  LIGHT_BY_ID[b.id] = b.light || 0;
  REPLACEABLE_BY_ID[b.id] = b.replaceable || b.id === AIR ? 1 : 0;
}

export function blockKey(x, y, z) {
  return `${x},${y},${z}`;
}

export function parseBlockKey(key) {
  const p = key.split(',');
  return [Number(p[0]), Number(p[1]), Number(p[2])];
}

export class SharedWorld {
  constructor({ seed, diffs = null, maxBaseChunks = 500 } = {}) {
    this.seed = parseSeed(seed);
    this.generator = new WorldGenerator(this.seed);
    this.diffs = diffs instanceof Map ? diffs : new Map();
    this.maxBaseChunks = maxBaseChunks;
    this._base = new Map();
    this._lastBase = null;
    this._lastKey = '';
  }

  getBaseChunk(cx, cz) {
    const key = `${cx},${cz}`;
    let chunk = this._base.get(key);
    if (chunk) {
      // Refresh LRU position only occasionally to keep this cheap.
      return chunk;
    }
    chunk = this.generator.generateChunk(cx, cz);
    this._base.set(key, chunk);
    if (this._base.size > this.maxBaseChunks) {
      let drop = Math.floor(this.maxBaseChunks / 5);
      for (const k of this._base.keys()) {
        if (drop-- <= 0) break;
        this._base.delete(k);
      }
    }
    return chunk;
  }

  dropBaseChunk(cx, cz) {
    this._base.delete(`${cx},${cz}`);
  }

  getBaseBlock(x, y, z) {
    if (y < 0 || y >= WH) return AIR;
    const cx = x >> 4;
    const cz = z >> 4;
    const chunk = this.getBaseChunk(cx, cz);
    return chunk[((x & 15)) | ((z & 15) << 4) | (y << 8)];
  }

  getBlock(x, y, z) {
    if (y < 0 || y >= WH) return AIR;
    x |= 0; y |= 0; z |= 0;
    const key = `${x},${y},${z}`;
    const d = this.diffs.get(key);
    if (d !== undefined) return d;
    const chunk = this.getBaseChunk(x >> 4, z >> 4);
    return chunk[(x & 15) | ((z & 15) << 4) | (y << 8)];
  }

  /** Fast path for meshing: returns (diff if present) else base block. */
  hasDiff(x, y, z) {
    return this.diffs.has(`${x},${y},${z}`);
  }

  setBlock(x, y, z, id) {
    x |= 0; y |= 0; z |= 0;
    if (y < 0 || y >= WH) return false;
    if (!BLOCK_BY_ID[id]) return false;
    const key = `${x},${y},${z}`;
    const base = this.getBaseChunk(x >> 4, z >> 4)[(x & 15) | ((z & 15) << 4) | (y << 8)];
    const old = this.diffs.has(key) ? this.diffs.get(key) : base;
    if (old === id) return false;
    if (base === id) this.diffs.delete(key);
    else this.diffs.set(key, id);
    return true;
  }

  isSolid(x, y, z) {
    return !!SOLID_BY_ID[this.getBlock(x, y, z)];
  }

  isOpaque(x, y, z) {
    return !!OPAQUE_BY_ID[this.getBlock(x, y, z)];
  }

  isLiquid(x, y, z) {
    return LIQUID_BY_ID[this.getBlock(x, y, z)];
  }

  /** Load diff entries, accepting [[x,y,z,id], ...] or a plain object. */
  applyDiffList(list) {
    if (!list) return;
    if (Array.isArray(list)) {
      for (const e of list) {
        if (!Array.isArray(e) || e.length !== 4) continue;
        this.setBlock(e[0], e[1], e[2], e[3]);
      }
    } else {
      for (const [k, v] of Object.entries(list)) this.diffs.set(k, v);
    }
  }

  diffList() {
    const out = [];
    for (const [key, id] of this.diffs) {
      const [x, y, z] = parseBlockKey(key);
      out.push([x, y, z, id]);
    }
    return out;
  }

  /** Highest non-foliage solid block in a column, or -1. */
  surfaceY(x, z) {
    for (let y = WH - 1; y >= 0; y--) {
      const id = this.getBlock(x, y, z);
      const b = BLOCK_BY_ID[id];
      if (b && b.solid && id !== 16 && id !== 15) return y;
    }
    return -1;
  }

  /** Find a safe two-block-high standing spot near (x,z). Deterministic. */
  findSafeSpawn(x, z) {
    const baseX = Math.floor(x);
    const baseZ = Math.floor(z);
    let fallback = null;
    const offsets = [[0, 0]];
    for (let r = 1; r <= 6; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) === r) offsets.push([dx, dz]);
        }
      }
    }
    for (const [dx, dz] of offsets) {
      const wx = baseX + dx;
      const wz = baseZ + dz;
      const info = this.generator.columnInfo(wx, wz);
      if (info.h < SEA_LEVEL) continue;
      // Scan down from the top of the generated column to find real surface
      let y = WH - 2;
      while (y > 1) {
        const id = this.getBlock(wx, y, wz);
        const b = BLOCK_BY_ID[id];
        if (b && b.solid) break;
        y--;
      }
      const groundId = this.getBlock(wx, y, wz);
      if (groundId === BLOCK_BY_NAME.leaves.id || groundId === BLOCK_BY_NAME.log.id) {
        if (!fallback) fallback = { x: wx + 0.5, y: y + 1, z: wz + 0.5, groundY: y, groundId };
        continue;
      }
      if (!SOLID_BY_ID[groundId]) continue;
      if (groundId === BLOCK_BY_NAME.water.id || groundId === BLOCK_BY_NAME.lava.id) continue;
      if (LIQUID_BY_ID[this.getBlock(wx, y + 1, wz)] || LIQUID_BY_ID[this.getBlock(wx, y + 2, wz)]) continue;
      if (SOLID_BY_ID[this.getBlock(wx, y + 1, wz)] || SOLID_BY_ID[this.getBlock(wx, y + 2, wz)]) continue;
      return { x: wx + 0.5, y: y + 1, z: wz + 0.5, groundY: y, groundId };
    }
    if (fallback) return fallback;
    const info = this.generator.columnInfo(baseX, baseZ);
    return { x: baseX + 0.5, y: info.h + 1, z: baseZ + 0.5, groundY: info.h, groundId: 0 };
  }
}

export { CS, WH };
