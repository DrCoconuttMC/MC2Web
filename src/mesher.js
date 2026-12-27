// Voxel chunk mesher: face culling, ambient occlusion, cutout/cross models and water.

import * as THREE from 'three';
import { BLOCK_BY_ID } from '../shared/constants.js';
import { OPAQUE_BY_ID } from '../shared/world.js';

// Corners are listed bottom-left, bottom-right, top-right, top-left as seen from outside.
// u/v point in the directions of increasing texture U/V.
const FACES = [
  {
    name: 'east', normal: [1, 0, 0], shade: 0.74, uDir: [0, 0, -1], vDir: [0, 1, 0],
    corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
  },
  {
    name: 'west', normal: [-1, 0, 0], shade: 0.74, uDir: [0, 0, 1], vDir: [0, 1, 0],
    corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
  },
  {
    name: 'top', normal: [0, 1, 0], shade: 1.0, uDir: [1, 0, 0], vDir: [0, 0, -1],
    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
  },
  {
    name: 'bottom', normal: [0, -1, 0], shade: 0.54, uDir: [1, 0, 0], vDir: [0, 0, 1],
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  },
  {
    name: 'south', normal: [0, 0, 1], shade: 0.86, uDir: [1, 0, 0], vDir: [0, 1, 0],
    corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  },
  {
    name: 'north', normal: [0, 0, -1], shade: 0.86, uDir: [-1, 0, 0], vDir: [0, 1, 0],
    corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
  },
];

const AO_LEVELS = [0.5, 0.68, 0.84, 1.0];
const CORNER_SIGNS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

function newLayer() {
  return { pos: [], uv: [], col: [], idx: [] };
}

function makeGeometry(layer) {
  if (!layer || layer.idx.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(layer.pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(layer.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(layer.col, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(layer.idx), 1));
  g.computeBoundingSphere();
  return g;
}

function isFullCube(id) {
  const b = BLOCK_BY_ID[id];
  if (!b) return false;
  return b.render === 'cube' || b.render === 'liquid';
}

function layerFor(id) {
  const b = BLOCK_BY_ID[id];
  if (!b) return null;
  if (id === 8) return 'water';
  if (b.render === 'cross' || b.render === 'torch') return 'cutout';
  if (b.cutout) return 'cutout';
  if (b.transparent && !b.liquid) return 'cutout';
  return 'solid';
}

function shouldCull(id, neighborId) {
  if (neighborId === 0) return false;
  const nb = BLOCK_BY_ID[neighborId];
  if (!nb) return false;
  if (OPAQUE_BY_ID[neighborId]) return true; // current isn't opaque (opaque blocks handle separately)
  const b = BLOCK_BY_ID[id];
  // Same transparent / liquid blocks hide their shared face.
  if (neighborId === id && (b.cutout || b.liquid || b.transparent)) return true;
  if (b.liquid && nb.liquid) return true;
  return false;
}

/**
 * Build geometries for a chunk.
 * @returns {{solid: THREE.BufferGeometry|null, cutout: THREE.BufferGeometry|null, water: THREE.BufferGeometry|null}}
 */
export function buildChunkMesh(world, cx, cz, atlas) {
  const layers = { solid: newLayer(), cutout: newLayer(), water: newLayer() };
  const x0 = cx * 16;
  const z0 = cz * 16;
  const getUV = (name) => atlas.getUV(name);

  for (let ly = 0; ly < 128; ly++) {
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const wx = x0 + lx, wy = ly, wz = z0 + lz;
        const id = world.getBlock(wx, wy, wz);
        if (id === 0) continue;
        const block = BLOCK_BY_ID[id];
        if (!block) continue;
        const layerName = layerFor(id);
        if (!layerName) continue;
        const layer = layers[layerName];

        if (block.render === 'cross' || block.render === 'torch') {
          const tileName = block.faceTile('side');
          const uv = getUV(tileName);
          const isTorch = block.render === 'torch';
          const w = isTorch ? 0.34 : 0.5;
          const top = isTorch ? 0.78 : 1.0;
          const y0 = isTorch ? 0.0 : 0.0;
          const a = 0.5 - w / 2, b = 0.5 + w / 2;
          const quads = [
            [[a, y0, a], [b, y0, b], [b, top, b], [a, top, a]],
            [[b, y0, a], [a, y0, b], [a, top, b], [b, top, a]],
          ];
          const shade = isTorch ? 1.0 : 0.9;
          for (const q of quads) {
            for (let side = 0; side < 2; side++) {
              const base = layer.pos.length / 3;
              const uvs = [[uv.u0, uv.vBottom], [uv.u1, uv.vBottom], [uv.u1, uv.vTop], [uv.u0, uv.vTop]];
              for (let i = 0; i < 4; i++) {
                const src = side === 0 ? i : (i === 1 ? 0 : i === 0 ? 1 : i === 2 ? 3 : 2);
                const c = q[src];
                layer.pos.push(wx + c[0], wy + c[1], wz + c[2]);
                layer.uv.push(uvs[i][0], uvs[i][1]);
                layer.col.push(shade, shade, shade);
              }
              layer.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
            }
          }
          continue;
        }

        const isWater = id === 8;
        const isLava = id === 9;
        const aboveId = world.getBlock(wx, wy + 1, wz);
        const lowerTop = (isWater && aboveId !== 8) || (isLava && aboveId !== 9);
        const topScale = isWater ? 0.875 : isLava ? 0.9 : 1.0;

        for (const face of FACES) {
          const n = face.normal;
          const nx = wx + n[0], ny = wy + n[1], nz = wz + n[2];
          const neighborId = world.getBlock(nx, ny, nz);
          if (OPAQUE_BY_ID[neighborId]) {
            // Opaque neighbors always hide the shared face (liquids included).
            continue;
          }
          if (shouldCull(id, neighborId)) continue;

          const tileName = block.faceTile(face.name);
          const uv = getUV(tileName);
          const base = layer.pos.length / 3;
          const isLiquid = isWater || isLava;

          for (let ci = 0; ci < 4; ci++) {
            const c = face.corners[ci];
            let py = c[1];
            if (lowerTop && c[1] === 1) py = topScale;
            layer.pos.push(wx + c[0], wy + py, wz + c[2]);
            const u = ci === 1 || ci === 2 ? uv.u1 : uv.u0;
            const v = ci === 2 || ci === 3 ? uv.vTop : uv.vBottom;
            layer.uv.push(u, v);

            let shade = face.shade;
            if (!isLiquid) {
              const [su, sv] = CORNER_SIGNS[ci];
              const uD = face.uDir, vD = face.vDir;
              const s1 = OPAQUE_BY_ID[world.getBlock(nx + uD[0] * su, ny + uD[1] * su, nz + uD[2] * su)];
              const s2 = OPAQUE_BY_ID[world.getBlock(nx + vD[0] * sv, ny + vD[1] * sv, nz + vD[2] * sv)];
              const co = OPAQUE_BY_ID[world.getBlock(nx + uD[0] * su + vD[0] * sv, ny + uD[1] * su + vD[1] * sv, nz + uD[2] * su + vD[2] * sv)];
              const ao = s1 && s2 ? 0 : 3 - (s1 + s2 + co);
              shade *= AO_LEVELS[ao];
            }
            layer.col.push(shade, shade, shade);
          }
          layer.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    }
  }

  return {
    solid: makeGeometry(layers.solid),
    cutout: makeGeometry(layers.cutout),
    water: makeGeometry(layers.water),
  };
}
