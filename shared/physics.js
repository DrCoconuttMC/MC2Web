// Shared entity physics, collision queries and voxel ray casting.

import { SOLID_BY_ID, LIQUID_BY_ID } from './world.js';
import { BLOCK_BY_ID } from './constants.js';

const EPS = 1e-4;

function collidingBlocks(world, minX, minY, minZ, maxX, maxY, maxZ) {
  const x0 = Math.floor(minX + EPS);
  const x1 = Math.floor(maxX - EPS);
  const y0 = Math.floor(minY + EPS);
  const y1 = Math.floor(maxY - EPS);
  const z0 = Math.floor(minZ + EPS);
  const z1 = Math.floor(maxZ - EPS);
  const hits = [];
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const id = world.getBlock(x, y, z);
        if (SOLID_BY_ID[id]) hits.push({ x, y, z, id });
      }
    }
  }
  return hits;
}

export function aabbCollides(world, x, y, z, width, height) {
  const hw = width / 2;
  return collidingBlocks(world, x - hw, y, z - hw, x + hw, y + height, z + hw).length > 0;
}

export function moveEntity(world, pos, vel, width, height, dt, opts = {}) {
  // Sub-step large displacements so fast entities can't tunnel through blocks.
  let remaining = dt;
  const hw = width / 2;
  let onGround = false;
  let hitX = false;
  let hitZ = false;
  let hitY = false;
  let hitCeiling = false;
  while (remaining > 1e-6) {
    const step = Math.min(remaining, 0.05);
    remaining -= step;
    let dx = vel.x * step;
    let dy = vel.y * step;
    let dz = vel.z * step;
    if (opts.noClip) {
      pos.x += dx; pos.y += dy; pos.z += dz;
      continue;
    }

    // X axis
    if (dx !== 0) {
      pos.x += dx;
      const hits = collidingBlocks(world, pos.x - hw, pos.y, pos.z - hw, pos.x + hw, pos.y + height, pos.z + hw);
      if (hits.length) {
        hitX = true;
        if (dx > 0) {
          let bound = Infinity;
          for (const h of hits) bound = Math.min(bound, h.x);
          pos.x = bound - hw - EPS;
        } else {
          let bound = -Infinity;
          for (const h of hits) bound = Math.max(bound, h.x + 1);
          pos.x = bound + hw + EPS;
        }
        vel.x = 0;
      }
    }
    // Z axis
    if (dz !== 0) {
      pos.z += dz;
      const hits = collidingBlocks(world, pos.x - hw, pos.y, pos.z - hw, pos.x + hw, pos.y + height, pos.z + hw);
      if (hits.length) {
        hitZ = true;
        if (dz > 0) {
          let bound = Infinity;
          for (const h of hits) bound = Math.min(bound, h.z);
          pos.z = bound - hw - EPS;
        } else {
          let bound = -Infinity;
          for (const h of hits) bound = Math.max(bound, h.z + 1);
          pos.z = bound + hw + EPS;
        }
        vel.z = 0;
      }
    }
    // Y axis
    if (dy !== 0) {
      onGround = false;
      pos.y += dy;
      const hits = collidingBlocks(world, pos.x - hw, pos.y, pos.z - hw, pos.x + hw, pos.y + height, pos.z + hw);
      if (hits.length) {
        hitY = true;
        if (dy < 0) {
          let bound = -Infinity;
          for (const h of hits) bound = Math.max(bound, h.y + 1);
          pos.y = bound;
          onGround = true;
        } else {
          let bound = Infinity;
          for (const h of hits) bound = Math.min(bound, h.y);
          pos.y = bound - height - EPS;
          hitCeiling = true;
        }
        vel.y = 0;
      }
    }
  }
  if (!opts.noClip && vel.y <= 1e-4) {
    // Support probe: if we're resting on a block, report onGround even when dy was zero.
    const below = collidingBlocks(world, pos.x - hw, pos.y - 0.04, pos.z - hw, pos.x + hw, pos.y, pos.z + hw);
    if (below.length && pos.y - (Math.max(...below.map((h) => h.y)) + 1) < 0.05) onGround = true;
  }
  return { onGround, hitX, hitZ, hitY, hitCeiling };
}

/** Returns 0 (none), 1 (water) or 2 (lava) for the AABB around a point/entity. */
export function liquidAt(world, x, y, z, width = 0.6, height = 1.8) {
  const hw = width / 2;
  let found = 0;
  const x0 = Math.floor(x - hw + 0.05);
  const x1 = Math.floor(x + hw - 0.05);
  const z0 = Math.floor(z - hw + 0.05);
  const z1 = Math.floor(z + hw - 0.05);
  const y0 = Math.floor(y + 0.05);
  const y1 = Math.floor(y + height - 0.05);
  for (let by = y0; by <= y1; by++) {
    for (let bz = z0; bz <= z1; bz++) {
      for (let bx = x0; bx <= x1; bx++) {
        const l = LIQUID_BY_ID[world.getBlock(bx, by, bz)];
        if (l > found) found = l;
      }
    }
  }
  return found;
}

export function isHeadInLiquid(world, x, y, z, height = 1.8, width = 0.6) {
  const hw = width / 2;
  const eye = y + height - 0.15;
  return LIQUID_BY_ID[world.getBlock(Math.floor(x), Math.floor(eye), Math.floor(z))];
}

/**
 * Voxel DDA ray cast. Ignores air and liquids (you can't target water).
 * Returns { x, y, z, id, nx, ny, nz, dist } or null.
 */
export function raycastBlock(world, ox, oy, oz, dx, dy, dz, maxDist = 5) {
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-8) return null;
  dx /= len; dy /= len; dz /= len;

  let x = Math.floor(ox);
  let y = Math.floor(oy);
  let z = Math.floor(oz);
  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

  let tMaxX = stepX > 0 ? (x + 1 - ox) * tDeltaX : stepX < 0 ? (ox - x) * tDeltaX : Infinity;
  let tMaxY = stepY > 0 ? (y + 1 - oy) * tDeltaY : stepY < 0 ? (oy - y) * tDeltaY : Infinity;
  let tMaxZ = stepZ > 0 ? (z + 1 - oz) * tDeltaZ : stepZ < 0 ? (oz - z) * tDeltaZ : Infinity;

  let nx = 0, ny = 0, nz = 0;
  let t = 0;
  for (let i = 0; i < 512; i++) {
    const id = world.getBlock(x, y, z);
    if (id !== 0) {
      const b = BLOCK_BY_ID[id];
      if (b && !b.liquid) {
        return { x, y, z, id, nx, ny, nz, dist: t };
      }
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      t = tMaxX;
      if (t > maxDist) break;
      x += stepX;
      tMaxX += tDeltaX;
      nx = -stepX; ny = 0; nz = 0;
    } else if (tMaxY < tMaxZ) {
      t = tMaxY;
      if (t > maxDist) break;
      y += stepY;
      tMaxY += tDeltaY;
      nx = 0; ny = -stepY; nz = 0;
    } else {
      t = tMaxZ;
      if (t > maxDist) break;
      z += stepZ;
      tMaxZ += tDeltaZ;
      nx = 0; ny = 0; nz = -stepZ;
    }
  }
  return null;
}

/** Ray vs AABB slab intersection; returns entry distance or null. */
export function rayAABB(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ, maxDist = 5) {
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-8) return null;
  dx /= len; dy /= len; dz /= len;
  let tmin = 0;
  let tmax = maxDist;
  const axes = [[ox, dx, minX, maxX], [oy, dy, minY, maxY], [oz, dz, minZ, maxZ]];
  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return null;
    } else {
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}
