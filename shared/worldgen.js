// Deterministic procedural terrain for MC2Web. Shared by browser worlds and the server.
// Every chunk is a pure function of (seed, chunkX, chunkZ), including trees and plants
// that cross chunk boundaries, so clients and servers always agree without shipping terrain.

import { Perlin, hash2i, hash3i, hashFloat2, hashFloat3, smoothstep, clamp, parseSeed } from './noise.js';
import {
  CHUNK_SIZE, WORLD_HEIGHT, SEA_LEVEL, BLOCK_BY_NAME,
} from './constants.js';

export const CS = CHUNK_SIZE;
export const WH = WORLD_HEIGHT;

const ID = Object.fromEntries(Object.entries(BLOCK_BY_NAME).map(([k, v]) => [k, v.id]));

// Cardinal offsets used by cave entrance safety checks etc.
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function blockIdx(x, y, z) {
  return x | (z << 4) | (y << 8);
}

export class WorldGenerator {
  constructor(seed) {
    this.seed = parseSeed(seed);
    const s = this.seed;
    this.nCont = new Perlin(s ^ 0x1a2b3c4d);
    this.nHill = new Perlin(s + 1013);
    this.nDetail = new Perlin(s + 2027);
    this.nMount = new Perlin(s + 3037);
    this.nRidge = new Perlin(s + 4051);
    this.nTemp = new Perlin(s + 5051);
    this.nHumid = new Perlin(s + 6067);
    this.nCave = new Perlin(s + 7079);
    this.nCave2 = new Perlin(s + 8089);
    this.nOre = new Perlin(s + 9091);
    this.nPatch = new Perlin(s + 10007);
    this._colCache = new Map();
  }

  /** Integer top solid block Y of the base terrain column (before trees). */
  heightAt(x, z) {
    const cont = this.nCont.fbm2(x * 0.0031, z * 0.0031, 4, 2, 0.5);
    const hill = this.nHill.fbm2(x * 0.0125, z * 0.0125, 3, 2, 0.5);
    const detail = this.nDetail.noise2(x * 0.05, z * 0.05);
    const mountMask = smoothstep(0.02, 0.36, this.nMount.fbm2(x * 0.0019 + 31.7, z * 0.0019 - 17.3, 3, 2, 0.5));
    const ridged = this.nRidge.ridged2(x * 0.0055, z * 0.0055, 3, 2, 0.5);
    let h = SEA_LEVEL + 4 + cont * 26 + hill * 8 * (0.45 + 0.55 * Math.max(0, cont)) + detail * 1.4;
    h += mountMask * (5 + (ridged - 0.36) * 88);
    return clamp(Math.round(h), 3, 116);
  }

  /** Basic climate values at a column. */
  climateAt(x, z, h = null) {
    const height = h == null ? this.heightAt(x, z) : h;
    let temp = this.nTemp.fbm2(x * 0.0017, z * 0.0017, 2, 2, 0.5);
    const humid = this.nHumid.fbm2(x * 0.0021 + 50, z * 0.0021 - 20, 2, 2, 0.5);
    temp -= Math.max(0, height - SEA_LEVEL - 30) * 0.006;
    return { temp, humid };
  }

  biomeAt(x, z, h = null) {
    const height = h == null ? this.heightAt(x, z) : h;
    const { temp, humid } = this.climateAt(x, z, height);
    if (height < SEA_LEVEL - 1) return 'ocean';
    if (height <= SEA_LEVEL + 2 && height >= SEA_LEVEL - 1) {
      if (temp < -0.34) return 'snowy';
      if (temp > 0.27 && humid < 0.08) return 'desert';
      return 'beach';
    }
    if (height >= 74) return 'mountains';
    if (temp < -0.32) return 'snowy';
    if (temp > 0.25 && humid < 0.07) return 'desert';
    if (humid > 0.06) return 'forest';
    return 'plains';
  }

  /** Cached height + biome + climate + top block for a world column. */
  columnInfo(x, z) {
    const key = `${x},${z}`;
    let c = this._colCache.get(key);
    if (c) return c;
    const h = this.heightAt(x, z);
    const biome = this.biomeAt(x, z, h);
    const climate = this.climateAt(x, z, h);
    let top;
    if (biome === 'desert' || biome === 'beach') top = ID.sand;
    else if (biome === 'snowy') top = ID.snow_block;
    else if (biome === 'mountains' && h >= 82) top = ID.snow_block;
    else if (biome === 'mountains' && h >= 76) top = ID.stone;
    else if (biome === 'ocean') top = ID.gravel;
    else top = ID.grass;
    c = { h, biome, temp: climate.temp, humid: climate.humid, top };
    if (this._colCache.size > 180000) this._colCache.clear();
    this._colCache.set(key, c);
    return c;
  }

  _caveAt(x, y, z) {
    const n = this.nCave.fbm3(x * 0.043, y * 0.085, z * 0.043, 2, 2, 0.5);
    if (n > 0.34) return true;
    const n2 = this.nCave2.noise3(x * 0.065 + 17.2, y * 0.12 - 4.1, z * 0.065 + 8.8);
    return n2 > 0.46 && y < 44;
  }

  _oreAt(x, y, z) {
    if (y < 2 || y > 76) return 0;
    const n = this.nOre.noise3(x * 0.155, y * 0.155, z * 0.155);
    if (n < 0.42) return 0;
    const r = hashFloat3(x, y, z, this.seed ^ 0x51a7);
    if (y <= 15 && r < 0.085) return ID.diamond_ore;
    if (y <= 16 && r < 0.19) return ID.redstone_ore;
    if (y <= 30 && r < 0.33) return ID.gold_ore;
    if (y <= 24 && r < 0.48) return ID.lapis_ore;
    if (y <= 58 && r < 0.74) return ID.iron_ore;
    return ID.coal_ore;
  }

  /** Generate the complete base chunk array (16 x 128 x 16). */
  generateChunk(cx, cz) {
    const blocks = new Uint8Array(CS * CS * WH);
    const x0 = cx * CS;
    const z0 = cz * CS;
    const heights = new Int16Array(CS * CS);

    for (let lz = 0; lz < CS; lz++) {
      for (let lx = 0; lx < CS; lx++) {
        const wx = x0 + lx;
        const wz = z0 + lz;
        const info = this.columnInfo(wx, wz);
        const h = info.h;
        heights[lx + lz * CS] = h;
        const biome = info.biome;
        const underwater = h < SEA_LEVEL;

        let surface = info.top;
        let filler = ID.dirt;
        let fillerDepth = 3;

        if (biome === 'ocean') {
          // Patchy ocean floor
          const patch = this.nPatch.noise2(wx * 0.04, wz * 0.04);
          if (patch > 0.28) surface = ID.gravel;
          else if (patch < -0.38) surface = ID.clay;
          else surface = ID.sand;
          filler = surface === ID.clay ? ID.clay : ID.sand;
          fillerDepth = 2;
        } else if (biome === 'beach') {
          surface = ID.sand;
          filler = ID.sand;
          fillerDepth = 3;
        } else if (biome === 'desert') {
          surface = ID.sand;
          filler = ID.sand;
          fillerDepth = 4;
        } else if (biome === 'snowy') {
          surface = ID.snow_block;
          filler = ID.dirt;
        } else if (biome === 'mountains') {
          if (h >= 82) {
            surface = ID.snow_block;
            filler = ID.stone;
            fillerDepth = 1;
          } else if (h >= 76) {
            surface = ID.stone;
            filler = ID.stone;
            fillerDepth = 1;
          }
        }

        const maxY = Math.max(h, SEA_LEVEL);
        for (let y = 0; y <= maxY; y++) {
          let id = 0;
          if (y === 0) id = ID.bedrock;
          else if (y <= 3 && hashFloat3(wx, y, wz, this.seed ^ 0xb37) < 0.55 - y * 0.12) id = ID.bedrock;
          else if (y <= h) {
            const depth = h - y;
            if (depth === 0) {
              if (biome === 'desert' && h > SEA_LEVEL + 4) {
                id = ID.sand;
              } else if (biome === 'beach' || biome === 'ocean') {
                id = surface;
              } else {
                id = surface;
              }
            } else if (depth <= fillerDepth) {
              id = filler;
            } else if (biome === 'desert' && depth <= 7) {
              id = ID.sandstone;
            } else {
              id = ID.stone;
            }

            // Caves (not on the very surface and not under oceans)
            if (y >= 4 && y < h - 1 && h >= SEA_LEVEL + 2 && id !== ID.bedrock) {
              if (this._caveAt(wx, y, wz)) {
                id = y <= 9 ? ID.lava : 0;
              }
            }

            if (id === ID.stone && !(y >= 4 && y < h - 1 && false)) {
              const ore = this._oreAt(wx, y, wz);
              if (ore) id = ore;
            }
          } else if (y <= SEA_LEVEL) {
            id = info.temp < -0.34 && y === SEA_LEVEL ? ID.ice : ID.water;
          }
          blocks[blockIdx(lx, y, lz)] = id;
        }
      }
    }

    this._decorate(blocks, cx, cz, x0, z0, heights);
    return blocks;
  }

  _decorate(blocks, cx, cz, x0, z0, heights) {
    const seed = this.seed;

    const set = (wx, wy, wz, id, overwrite = false) => {
      const lx = wx - x0;
      const lz = wz - z0;
      if (lx < 0 || lx >= CS || lz < 0 || lz >= CS || wy < 1 || wy >= WH) return;
      const i = blockIdx(lx, wy, lz);
      if (overwrite || blocks[i] === 0 || blocks[i] === ID.tall_grass || blocks[i] === ID.snow_block) {
        blocks[i] = id;
      }
    };
    const get = (wx, wy, wz) => {
      const lx = wx - x0;
      const lz = wz - z0;
      if (lx < 0 || lx >= CS || lz < 0 || lz >= CS || wy < 0 || wy >= WH) return -1;
      return blocks[blockIdx(lx, wy, lz)];
    };

    // --- Trees: cell-based features so neighboring chunks agree exactly. ---
    const CELL = 6;
    const gx0 = Math.floor((x0 - 3) / CELL);
    const gx1 = Math.floor((x0 + CS + 3) / CELL);
    const gz0 = Math.floor((z0 - 3) / CELL);
    const gz1 = Math.floor((z0 + CS + 3) / CELL);
    for (let gz = gz0; gz <= gz1; gz++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const r0 = hashFloat2(gx, gz, seed ^ 0x7a11);
        const tx = gx * CELL + 1 + Math.floor(hashFloat2(gx, gz, seed ^ 0x7a12) * (CELL - 2));
        const tz = gz * CELL + 1 + Math.floor(hashFloat2(gx, gz, seed ^ 0x7a13) * (CELL - 2));
        if (tx < x0 - 3 || tx > x0 + CS + 2 || tz < z0 - 3 || tz > z0 + CS + 2) continue;
        const info = this.columnInfo(tx, tz);
        let density = 0;
        if (info.biome === 'forest') density = 0.82;
        else if (info.biome === 'plains') density = 0.13;
        else if (info.biome === 'snowy') density = 0.3;
        else if (info.biome === 'mountains') density = info.h <= 80 ? 0.16 : 0;
        if (r0 >= density) continue;
        if (info.h < SEA_LEVEL || info.h > 80) continue;
        if (info.biome === 'beach' || info.biome === 'ocean' || info.biome === 'desert') continue;

        const groundY = info.h;
        const treeH = 4 + Math.floor(hashFloat2(gx, gz, seed ^ 0x7a14) * 3);
        const topY = groundY + treeH;

        // Canopy first (logs overwrite leaves afterwards)
        for (let ly = topY - 2; ly <= topY + 1; ly++) {
          const radius = ly <= topY - 1 ? 2 : 1;
          for (let dz = -radius; dz <= radius; dz++) {
            for (let dx = -radius; dx <= radius; dx++) {
              const absx = Math.abs(dx);
              const absz = Math.abs(dz);
              if (absx === radius && absz === radius) {
                if (radius === 2 && hashFloat3(tx + dx, ly, tz + dz, seed ^ 0x1eaf) < 0.65) continue;
                if (radius === 1 && hashFloat3(tx + dx, ly, tz + dz, seed ^ 0x1eaf) < 0.25) continue;
              }
              if (dx === 0 && dz === 0 && ly <= topY) continue;
              const cur = get(tx + dx, ly, tz + dz);
              if (cur === 0 || cur === ID.snow_block) set(tx + dx, ly, tz + dz, ID.leaves, false);
            }
          }
        }
        // Trunk
        for (let ly = groundY + 1; ly <= topY; ly++) {
          // Remove snow layer / grass in the way
          set(tx, ly, tz, ID.log, true);
        }
        // Replace a snow top block with dirt under the trunk
        set(tx, groundY, tz, ID.dirt, true);
      }
    }

    // --- Cacti in deserts ---
    const CC = 7;
    for (let gz = Math.floor(z0 / CC); gz <= Math.floor((z0 + CS - 1) / CC); gz++) {
      for (let gx = Math.floor(x0 / CC); gx <= Math.floor((x0 + CS - 1) / CC); gx++) {
        const r = hashFloat2(gx, gz, seed ^ 0xca0c);
        if (r > 0.42) continue;
        const tx = gx * CC + 1 + Math.floor(hashFloat2(gx, gz, seed ^ 0xca0d) * (CC - 2));
        const tz = gz * CC + 1 + Math.floor(hashFloat2(gx, gz, seed ^ 0xca0e) * (CC - 2));
        if (tx < x0 || tx >= x0 + CS || tz < z0 || tz >= z0 + CS) continue;
        const info = this.columnInfo(tx, tz);
        if (info.biome !== 'desert' || info.h <= SEA_LEVEL + 1) continue;
        const ch = 1 + Math.floor(hashFloat2(gx, gz, seed ^ 0xca0f) * 3);
        for (let i = 1; i <= ch; i++) {
          if (get(tx, info.h + i, tz) === 0) set(tx, info.h + i, tz, ID.cactus, true);
        }
      }
    }

    // --- Pumpkins: very rare patches in plains/forest ---
    const PC = 13;
    for (let gz = Math.floor(z0 / PC); gz <= Math.floor((z0 + CS - 1) / PC); gz++) {
      for (let gx = Math.floor(x0 / PC); gx <= Math.floor((x0 + CS - 1) / PC); gx++) {
        if (hashFloat2(gx, gz, seed ^ 0x9a3c) > 0.16) continue;
        const tx = gx * PC + 2 + Math.floor(hashFloat2(gx, gz, seed ^ 0x9a3d) * (PC - 4));
        const tz = gz * PC + 2 + Math.floor(hashFloat2(gx, gz, seed ^ 0x9a3e) * (PC - 4));
        if (tx < x0 || tx >= x0 + CS || tz < z0 || tz >= z0 + CS) continue;
        const info = this.columnInfo(tx, tz);
        if ((info.biome !== 'plains' && info.biome !== 'forest') || info.h < SEA_LEVEL + 1) continue;
        if (get(tx, info.h + 1, tz) === 0) set(tx, info.h + 1, tz, ID.pumpkin, true);
      }
    }

    // --- Ground cover: grass, flowers, mushrooms, dead bushes, sugar cane ---
    for (let lz = 0; lz < CS; lz++) {
      for (let lx = 0; lx < CS; lx++) {
        const wx = x0 + lx;
        const wz = z0 + lz;
        const h = heights[lx + lz * CS];
        if (h < SEA_LEVEL || h >= WH - 4) continue;
        const above = blocks[blockIdx(lx, h + 1, lz)];
        if (above !== 0) continue;
        const top = blocks[blockIdx(lx, h, lz)];
        const info = this.columnInfo(wx, wz);
        const biome = info.biome;
        const r = hashFloat2(wx, wz, seed ^ 0xf10a);
        const r2 = hashFloat2(wx, wz, seed ^ 0xf10b);
        const r3 = hashFloat2(wx, wz, seed ^ 0xf10c);

        if (top === ID.grass) {
          if (biome === 'plains') {
            if (r < 0.17) set(wx, h + 1, wz, ID.tall_grass, true);
            else if (r < 0.2) set(wx, h + 1, wz, r2 < 0.55 ? ID.dandelion : ID.rose, true);
          } else if (biome === 'forest') {
            if (r < 0.11) set(wx, h + 1, wz, ID.tall_grass, true);
            else if (r < 0.135) set(wx, h + 1, wz, r2 < 0.5 ? ID.dandelion : r2 < 0.8 ? ID.rose : (r3 < 0.5 ? ID.brown_mushroom : ID.red_mushroom), true);
          } else if (biome === 'mountains') {
            if (r < 0.06) set(wx, h + 1, wz, ID.tall_grass, true);
            else if (r < 0.07) set(wx, h + 1, wz, ID.dandelion, true);
          } else if (biome === 'snowy') {
            if (r < 0.025) set(wx, h + 1, wz, ID.tall_grass, true);
          }

          // Sugar cane on grass/sand next to water at sea level
          if (h === SEA_LEVEL && r3 < 0.35 && biome !== 'snowy') {
            let nearWater = false;
            for (const [dx, dz] of DIRS) {
              const nx = wx + dx;
              const nz = wz + dz;
              const nh = this.heightAt(nx, nz);
              if (nh < SEA_LEVEL) { nearWater = true; break; }
            }
            if (nearWater) {
              const len = 2 + Math.floor(r2 * 2);
              for (let i = 1; i <= len; i++) {
                if (get(wx, h + i, wz) === 0) set(wx, h + i, wz, ID.sugar_cane, true);
              }
            }
          }
        } else if (top === ID.sand && biome === 'desert') {
          if (r < 0.014) set(wx, h + 1, wz, ID.dead_bush, true);
        }
      }
    }
  }

  /** Find a pleasant, deterministic land spawn for this seed. */
  findSpawn() {
    let best = null;
    let bestScore = -Infinity;
    for (let r = 0; r <= 320; r += 6) {
      const steps = r === 0 ? 1 : Math.max(8, Math.floor((r * Math.PI * 2) / 12));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = Math.round(Math.cos(a) * r);
        const z = Math.round(Math.sin(a) * r);
        const info = this.columnInfo(x, z);
        if (info.h < SEA_LEVEL + 2 || info.h > SEA_LEVEL + 16) continue;
        if (info.biome === 'ocean' || info.biome === 'beach' || info.biome === 'mountains') continue;
        if (info.biome === 'snowy') continue;
        // Reject tiny islands / shorelines right at the spawn column
        let waterNear = 0;
        for (const [dx, dz] of [[5, 0], [-5, 0], [0, 5], [0, -5], [7, 5], [-7, -5]]) {
          if (this.heightAt(x + dx, z + dz) < SEA_LEVEL) waterNear++;
        }
        if (waterNear > 2) continue;
        let score = -r * 0.08 - Math.abs(info.h - (SEA_LEVEL + 8)) * 0.6;
        if (info.biome === 'forest') score += 6;
        if (info.biome === 'plains') score += 4;
        if (info.biome === 'desert') score -= 3;
        // Avoid spawning inside a tree trunk cell: prefer an open column
        if (score > bestScore) {
          bestScore = score;
          best = { x: x + 0.5, y: info.h + 1, z: z + 0.5, yaw: 0, pitch: 0, biome: info.biome };
        }
      }
      if (best && r > 60) break;
    }
    if (!best) {
      const info = this.columnInfo(0, 0);
      const y = Math.max(info.h, SEA_LEVEL) + 1;
      best = { x: 0.5, y, z: 0.5, yaw: 0, pitch: 0, biome: info.biome };
    }
    // Nudge spawn Y up if a decoration occupies the spot (trees are resolved lazily).
    const ground = this.heightAt(Math.floor(best.x), Math.floor(best.z));
    best.y = ground + 1;
    return best;
  }
}
