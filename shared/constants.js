// Game data shared by the browser client and the dedicated server.
// Block IDs are stable byte values (0-255); item-only IDs start at 256.

export const CHUNK_SIZE = 16;
export const WORLD_HEIGHT = 128;
export const SEA_LEVEL = 32;
export const PROTOCOL_VERSION = 1;
export const GAME_VERSION = '1.0.0';
export const MAX_STACK = 64;

export const WOOL_COLORS = [
  'white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black',
];

export const WOOL_HEX = {
  white: '#e9ecec', orange: '#f07613', magenta: '#bd44b3', light_blue: '#3aafd9',
  yellow: '#f8c627', lime: '#70b919', pink: '#ed8dac', gray: '#3e4447',
  light_gray: '#8e8e86', cyan: '#158991', purple: '#792aac', blue: '#35399d',
  brown: '#724728', green: '#546d1b', red: '#a12722', black: '#141519',
};

export const TEXTURE_NAMES = [
  'stone', 'dirt', 'grass_top', 'grass_side', 'cobblestone', 'planks', 'bedrock',
  'water', 'lava', 'sand', 'gravel', 'log_side', 'log_top', 'leaves', 'sponge',
  'glass', 'sandstone_top', 'sandstone_side', 'sandstone_bottom', 'gold_block',
  'iron_block', 'diamond_block', 'stone_slab', 'bricks', 'tnt_side', 'tnt_top',
  'tnt_bottom', 'bookshelf', 'mossy_cobblestone', 'obsidian', 'torch', 'chest_top',
  'chest_side', 'crafting_table_top', 'crafting_table_side', 'farmland', 'furnace_top',
  'furnace_side', 'furnace_front', 'lit_furnace_front', 'ladder', 'rail', 'snow',
  'ice', 'cactus_side', 'cactus_top', 'clay', 'sugar_cane', 'jukebox_side', 'jukebox_top',
  'pumpkin_side', 'pumpkin_top', 'pumpkin_front', 'netherrack', 'soul_sand', 'glowstone',
  'portal', 'jack_o_lantern', 'cake_top', 'cake_side', 'melon_side', 'melon_top',
  'coal_ore', 'iron_ore', 'gold_ore', 'diamond_ore', 'lapis_ore', 'redstone_ore',
  'dandelion', 'rose', 'brown_mushroom', 'red_mushroom', 'sapling', 'tall_grass',
  'dead_bush', ...WOOL_COLORS.map((c) => `wool_${c}`),
];

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export const BLOCKS = [];
export const BLOCK_BY_ID = [];
export const BLOCK_BY_NAME = {};

function block(id, key, name, opts = {}) {
  const b = {
    id,
    key,
    name,
    display: name,
    type: 'block',
    render: 'cube',
    faces: { top: key, bottom: key, side: key },
    solid: true,
    opaque: true,
    transparent: false,
    hardness: 1,
    tool: 'none',
    requiresTool: false,
    drop: id,
    drops: null,
    sound: 'stone',
    light: 0,
    replaceable: false,
    creative: true,
    category: 'building',
    ...opts,
  };
  if (typeof b.faces === 'string') b.faces = { top: b.faces, bottom: b.faces, side: b.faces };
  b.faceTile = (dir) => {
    if (dir === 'top') return b.faces.top || b.faces.side;
    if (dir === 'bottom') return b.faces.bottom || b.faces.side;
    return b.faces[dir] || b.faces.side;
  };
  BLOCKS[id] = b;
  BLOCK_BY_ID[id] = b;
  BLOCK_BY_NAME[key] = b;
  return b;
}

export const AIR = 0;
block(0, 'air', 'Air', {
  display: 'Air', render: 'none', solid: false, opaque: false, transparent: true,
  hardness: 0, drop: 0, creative: false, replaceable: true, faces: 'stone',
});
block(1, 'stone', 'Stone', { hardness: 1.5, tool: 'pickaxe', requiresTool: true, drop: 4, category: 'building' });
block(2, 'grass', 'Grass Block', {
  hardness: 0.6, tool: 'shovel', drop: 3, sound: 'grass', category: 'nature',
  faces: { top: 'grass_top', side: 'grass_side', bottom: 'dirt' },
});
block(3, 'dirt', 'Dirt', { hardness: 0.5, tool: 'shovel', sound: 'grass', category: 'nature' });
block(4, 'cobblestone', 'Cobblestone', { hardness: 2, tool: 'pickaxe', requiresTool: true, category: 'building' });
block(5, 'planks', 'Oak Wood Planks', { hardness: 2, tool: 'axe', sound: 'wood', category: 'building', fuel: 15 });
block(6, 'sapling', 'Oak Sapling', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0, sound: 'grass',
  category: 'nature', fuel: 5, drop: 6,
});
block(7, 'bedrock', 'Bedrock', { hardness: -1, drop: 0, creative: true, category: 'misc' });
block(8, 'water', 'Water', {
  render: 'liquid', liquid: 'water', solid: false, opaque: false, transparent: true,
  hardness: -1, drop: 0, replaceable: true, category: 'nature', sound: 'water',
});
block(9, 'lava', 'Lava', {
  render: 'liquid', liquid: 'lava', solid: false, opaque: false, transparent: false,
  hardness: -1, drop: 0, replaceable: true, light: 15, category: 'nature', sound: 'lava',
});
block(10, 'sand', 'Sand', { hardness: 0.5, tool: 'shovel', sound: 'sand', category: 'nature' });
block(11, 'gravel', 'Gravel', { hardness: 0.6, tool: 'shovel', sound: 'gravel', category: 'nature' });
block(12, 'gold_ore', 'Gold Ore', { hardness: 3, tool: 'pickaxe', requiresTool: true, drop: 12, category: 'nature', xp: 2 });
block(13, 'iron_ore', 'Iron Ore', { hardness: 3, tool: 'pickaxe', requiresTool: true, drop: 13, category: 'nature' });
block(14, 'coal_ore', 'Coal Ore', { hardness: 3, tool: 'pickaxe', requiresTool: true, drop: 257, category: 'nature', xp: 1 });
block(15, 'log', 'Oak Log', {
  hardness: 2, tool: 'axe', sound: 'wood', category: 'nature', fuel: 15,
  faces: { top: 'log_top', side: 'log_side', bottom: 'log_top' },
});
block(16, 'leaves', 'Oak Leaves', {
  hardness: 0.2, tool: 'none', sound: 'grass', opaque: false, transparent: true, cutout: true,
  category: 'nature', drop: 0,
  drops: [{ id: 6, chance: 0.1 }, { id: 262, chance: 0.02 }],
  faces: 'leaves',
});
block(17, 'sponge', 'Sponge', { hardness: 0.6, sound: 'grass', category: 'building' });
block(18, 'glass', 'Glass', {
  hardness: 0.3, sound: 'glass', opaque: false, transparent: true, cutout: true, drop: 0,
  category: 'building',
});
block(19, 'lapis_ore', 'Lapis Lazuli Ore', {
  hardness: 3, tool: 'pickaxe', requiresTool: true, drop: 287, drops: [{ id: 287, min: 4, max: 8 }],
  category: 'nature', xp: 3,
});
block(20, 'sandstone', 'Sandstone', {
  hardness: 0.8, tool: 'pickaxe', requiresTool: true, category: 'building',
  faces: { top: 'sandstone_top', side: 'sandstone_side', bottom: 'sandstone_bottom' },
});
block(21, 'dandelion', 'Dandelion', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0, sound: 'grass', category: 'nature',
});
block(22, 'rose', 'Rose', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0, sound: 'grass', category: 'nature',
});
block(23, 'brown_mushroom', 'Brown Mushroom', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0, sound: 'grass', category: 'nature',
});
block(24, 'red_mushroom', 'Red Mushroom', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0, sound: 'grass', category: 'nature',
});
block(25, 'gold_block', 'Block of Gold', { hardness: 3, tool: 'pickaxe', requiresTool: true, sound: 'metal', category: 'building' });
block(26, 'iron_block', 'Block of Iron', { hardness: 5, tool: 'pickaxe', requiresTool: true, sound: 'metal', category: 'building' });
block(27, 'stone_slab', 'Stone Slab', {
  hardness: 2, tool: 'pickaxe', requiresTool: true, category: 'building',
  faces: { top: 'stone', side: 'stone_slab', bottom: 'stone' },
});
block(28, 'bricks', 'Bricks', { hardness: 2, tool: 'pickaxe', requiresTool: true, category: 'building' });
block(29, 'tnt', 'TNT', {
  hardness: 0, sound: 'grass', category: 'redstone',
  faces: { top: 'tnt_top', side: 'tnt_side', bottom: 'tnt_bottom' },
});
block(30, 'bookshelf', 'Bookshelf', {
  hardness: 1.5, tool: 'axe', sound: 'wood', category: 'building', fuel: 15,
  drops: [{ id: 284, chance: 1, min: 3, max: 3 }],
  faces: { top: 'planks', side: 'bookshelf', bottom: 'planks' },
});
block(31, 'mossy_cobblestone', 'Mossy Cobblestone', { hardness: 2, tool: 'pickaxe', requiresTool: true, category: 'building' });
block(32, 'obsidian', 'Obsidian', { hardness: 50, tool: 'pickaxe', requiresTool: true, category: 'building' });
block(33, 'torch', 'Torch', {
  render: 'torch', solid: false, opaque: false, transparent: true, hardness: 0, sound: 'wood',
  light: 14, category: 'decor', cutout: true,
});
block(34, 'chest', 'Chest', {
  hardness: 2.5, tool: 'axe', sound: 'wood', category: 'decor', fuel: 15, interactive: 'chest',
  faces: { top: 'chest_top', side: 'chest_side', bottom: 'chest_top' },
});
block(35, 'diamond_ore', 'Diamond Ore', {
  hardness: 3, tool: 'pickaxe', requiresTool: true, drop: 259, category: 'nature', xp: 4,
});
block(36, 'diamond_block', 'Block of Diamond', { hardness: 5, tool: 'pickaxe', requiresTool: true, sound: 'metal', category: 'building' });
block(37, 'crafting_table', 'Crafting Table', {
  hardness: 2.5, tool: 'axe', sound: 'wood', category: 'decor', fuel: 15, interactive: 'crafting',
  faces: { top: 'crafting_table_top', side: 'crafting_table_side', bottom: 'planks' },
});
block(38, 'farmland', 'Farmland', {
  hardness: 0.6, tool: 'shovel', sound: 'grass', category: 'nature', drop: 3,
  faces: { top: 'farmland', side: 'dirt', bottom: 'dirt' },
});
block(39, 'furnace', 'Furnace', {
  hardness: 3.5, tool: 'pickaxe', requiresTool: true, category: 'decor', interactive: 'furnace',
  faces: { top: 'furnace_top', side: 'furnace_front', bottom: 'furnace_top' },
});
block(40, 'lit_furnace', 'Lit Furnace', {
  hardness: 3.5, tool: 'pickaxe', requiresTool: true, category: 'decor', interactive: 'furnace',
  light: 13, drop: 39,
  faces: { top: 'furnace_top', side: 'lit_furnace_front', bottom: 'furnace_top' },
  creative: false,
});
block(41, 'ladder', 'Ladder', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0.4, tool: 'axe',
  sound: 'wood', category: 'decor', fuel: 15, cutout: true,
});
block(42, 'rail', 'Rail', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0.7, tool: 'pickaxe',
  sound: 'metal', category: 'redstone', cutout: true,
});
block(43, 'snow_block', 'Snow Block', { hardness: 0.2, tool: 'shovel', sound: 'snow', category: 'nature' });
block(44, 'ice', 'Ice', { hardness: 0.5, tool: 'pickaxe', sound: 'glass', category: 'nature' });
block(45, 'cactus', 'Cactus', {
  hardness: 0.4, sound: 'cloth', category: 'nature',
  faces: { top: 'cactus_top', side: 'cactus_side', bottom: 'cactus_top' },
});
block(46, 'clay', 'Clay', {
  hardness: 0.6, tool: 'shovel', sound: 'gravel', category: 'nature',
  drop: 281, drops: [{ id: 281, min: 4, max: 4 }],
});
block(47, 'sugar_cane', 'Sugar Cane', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0, sound: 'grass',
  category: 'nature', cutout: true,
});
block(48, 'jukebox', 'Jukebox', {
  hardness: 2, tool: 'axe', sound: 'wood', category: 'decor', fuel: 15,
  faces: { top: 'jukebox_top', side: 'jukebox_side', bottom: 'planks' },
});
block(49, 'pumpkin', 'Pumpkin', {
  hardness: 1, tool: 'axe', sound: 'wood', category: 'nature', cutout: false,
  faces: { top: 'pumpkin_top', side: 'pumpkin_front', bottom: 'pumpkin_top' },
});
block(50, 'netherrack', 'Netherrack', { hardness: 0.4, tool: 'pickaxe', requiresTool: true, category: 'building' });
block(51, 'soul_sand', 'Soul Sand', { hardness: 0.5, tool: 'shovel', sound: 'sand', category: 'building' });
block(52, 'glowstone', 'Glowstone', { hardness: 0.3, sound: 'glass', light: 15, category: 'decor', cutout: true, opaque: false, transparent: true });
block(53, 'portal', 'Nether Portal', {
  startup: 0, solid: false, opaque: false, transparent: true, cutout: true, hardness: -1, drop: 0,
  light: 11, category: 'decor', creative: false,
});
block(54, 'jack_o_lantern', 'Jack o\'Lantern', {
  hardness: 1, tool: 'axe', sound: 'wood', light: 15, category: 'decor',
  faces: { top: 'pumpkin_top', side: 'jack_o_lantern', bottom: 'pumpkin_top' },
});
block(55, 'cake', 'Cake', {
  hardness: 0.5, sound: 'cloth', category: 'food', render: 'cube',
  faces: { top: 'cake_top', side: 'cake_side', bottom: 'planks' },
});
block(56, 'redstone_ore', 'Redstone Ore', {
  hardness: 3, tool: 'pickaxe', requiresTool: true, drop: 288, drops: [{ id: 288, min: 4, max: 5 }],
  category: 'nature', xp: 2,
});
block(57, 'melon', 'Melon', {
  hardness: 1, tool: 'axe', sound: 'wood', category: 'nature',
  faces: { top: 'melon_top', side: 'melon_side', bottom: 'melon_top' },
});
block(58, 'tall_grass', 'Tall Grass', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0, sound: 'grass',
  category: 'nature', cutout: true, replaceable: true, drop: 0,
  drops: [{ id: 267, chance: 0.18 }],
});
block(59, 'dead_bush', 'Dead Bush', {
  render: 'cross', solid: false, opaque: false, transparent: true, hardness: 0, sound: 'grass',
  category: 'nature', cutout: true, replaceable: true, drop: 0, fuel: 5,
});

for (let i = 0; i < WOOL_COLORS.length; i++) {
  const color = WOOL_COLORS[i];
  const name = color.split('_').map((s) => s[0].toUpperCase() + s.slice(1)).join(' ') + ' Wool';
  block(64 + i, `wool_${color}`, name, { hardness: 0.8, sound: 'cloth', category: 'building', fuel: 5 });
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export const ITEMS = {};
export const ITEM_BY_ID = {};

function matColor(tier) {
  return { wood: '#a27b4d', stone: '#969696', iron: '#dcdcdc', gold: '#f3d13c', diamond: '#4fe6d4', leather: '#9b5b35' }[tier] || '#bbbbbb';
}

function tool(key, id, name, kind, tier, opts = {}) {
  const speeds = { wood: 2, stone: 4, iron: 6, diamond: 8, gold: 12 };
  const durabilities = { wood: 60, stone: 132, iron: 251, diamond: 1562, gold: 33 };
  const swordDamage = { wood: 4, stone: 5, iron: 6, diamond: 7, gold: 4 };
  const toolDamage = {
    pickaxe: { wood: 2, stone: 3, iron: 4, diamond: 5, gold: 2 },
    axe: { wood: 3, stone: 4, iron: 5, diamond: 6, gold: 3 },
    shovel: { wood: 1, stone: 2, iron: 3, diamond: 4, gold: 1 },
  };
  const damage = kind === 'sword' ? swordDamage[tier] : toolDamage[kind][tier];
  return item(id, key, name, {
    stackSize: 1,
    category: kind === 'sword' ? 'combat' : 'tools',
    fuel: tier === 'wood' ? 10 : undefined,
    tool: { kind, tier, speed: speeds[tier], durability: durabilities[tier], damage },
    ...opts,
  });
}

function armor(key, id, name, tier, slot, points) {
  return item(id, key, name, {
    stackSize: 1,
    category: 'combat',
    armor: { slot, points, tier },
  });
}

function item(id, key, name, opts = {}) {
  const it = {
    id, key, name, display: name, type: 'item', stackSize: 64, category: 'misc',
    ...opts,
  };
  ITEMS[id] = it;
  ITEM_BY_ID[id] = it;
  return it;
}

item(256, 'stick', 'Stick', { fuel: 5 });
item(257, 'coal', 'Coal', { fuel: 80, category: 'materials' });
item(258, 'charcoal', 'Charcoal', { fuel: 80, category: 'materials' });
item(259, 'diamond', 'Diamond', { category: 'materials' });
item(260, 'iron_ingot', 'Iron Ingot', { category: 'materials' });
item(261, 'gold_ingot', 'Gold Ingot', { category: 'materials' });
item(262, 'apple', 'Apple', { food: 4, category: 'food' });
item(263, 'bread', 'Bread', { food: 5, category: 'food' });
item(264, 'porkchop', 'Raw Porkchop', { food: 3, category: 'food' });
item(265, 'cooked_porkchop', 'Cooked Porkchop', { food: 8, category: 'food' });
item(266, 'wheat', 'Wheat', { category: 'materials' });
item(267, 'seeds', 'Wheat Seeds', { category: 'materials' });
item(268, 'bucket', 'Bucket', { stackSize: 16, category: 'tools' });
item(269, 'water_bucket', 'Water Bucket', { stackSize: 1, category: 'tools' });
item(270, 'lava_bucket', 'Lava Bucket', { stackSize: 1, category: 'tools', fuel: 1000 });
item(271, 'flint', 'Flint', { category: 'materials' });
item(272, 'flint_and_steel', 'Flint and Steel', { stackSize: 1, category: 'tools' });
item(273, 'bow', 'Bow', { stackSize: 1, category: 'combat' });
item(274, 'arrow', 'Arrow', { category: 'combat' });
item(275, 'string', 'String', { category: 'materials' });
item(276, 'feather', 'Feather', { category: 'materials' });
item(277, 'gunpowder', 'Gunpowder', { category: 'materials' });
item(278, 'leather', 'Leather', { category: 'materials' });
item(279, 'bone', 'Bone', { category: 'materials' });
item(280, 'rotten_flesh', 'Rotten Flesh', { food: 4, category: 'food' });
item(281, 'clay_ball', 'Clay', { category: 'materials' });
item(282, 'brick', 'Brick', { category: 'materials' });
item(283, 'paper', 'Paper', { category: 'materials' });
item(284, 'book', 'Book', { category: 'materials' });
item(285, 'sugar', 'Sugar', { category: 'materials' });
item(286, 'egg', 'Egg', { stackSize: 16, category: 'materials' });
item(287, 'lapis_lazuli', 'Lapis Lazuli', { category: 'materials' });
item(288, 'redstone', 'Redstone', { category: 'materials' });
item(289, 'melon_slice', 'Melon Slice', { food: 2, category: 'food' });

tool('wooden_sword', 300, 'Wooden Sword', 'sword', 'wood');
tool('stone_sword', 301, 'Stone Sword', 'sword', 'stone');
tool('iron_sword', 302, 'Iron Sword', 'sword', 'iron');
tool('golden_sword', 303, 'Golden Sword', 'sword', 'gold');
tool('diamond_sword', 304, 'Diamond Sword', 'sword', 'diamond');

tool('wooden_shovel', 310, 'Wooden Shovel', 'shovel', 'wood');
tool('stone_shovel', 311, 'Stone Shovel', 'shovel', 'stone');
tool('iron_shovel', 312, 'Iron Shovel', 'shovel', 'iron');
tool('golden_shovel', 313, 'Golden Shovel', 'shovel', 'gold');
tool('diamond_shovel', 314, 'Diamond Shovel', 'shovel', 'diamond');

tool('wooden_pickaxe', 320, 'Wooden Pickaxe', 'pickaxe', 'wood');
tool('stone_pickaxe', 321, 'Stone Pickaxe', 'pickaxe', 'stone');
tool('iron_pickaxe', 322, 'Iron Pickaxe', 'pickaxe', 'iron');
tool('golden_pickaxe', 323, 'Golden Pickaxe', 'pickaxe', 'gold');
tool('diamond_pickaxe', 324, 'Diamond Pickaxe', 'pickaxe', 'diamond');

tool('wooden_axe', 330, 'Wooden Axe', 'axe', 'wood');
tool('stone_axe', 331, 'Stone Axe', 'axe', 'stone');
tool('iron_axe', 332, 'Iron Axe', 'axe', 'iron');
tool('golden_axe', 333, 'Golden Axe', 'axe', 'gold');
tool('diamond_axe', 334, 'Diamond Axe', 'axe', 'diamond');

armor('leather_helmet', 340, 'Leather Cap', 'leather', 'head', 1);
armor('leather_chestplate', 341, 'Leather Tunic', 'leather', 'chest', 3);
armor('leather_leggings', 342, 'Leather Pants', 'leather', 'legs', 2);
armor('leather_boots', 343, 'Leather Boots', 'leather', 'feet', 1);
armor('iron_helmet', 344, 'Iron Helmet', 'iron', 'head', 2);
armor('iron_chestplate', 345, 'Iron Chestplate', 'iron', 'chest', 6);
armor('iron_leggings', 346, 'Iron Leggings', 'iron', 'legs', 5);
armor('iron_boots', 347, 'Iron Boots', 'iron', 'feet', 2);
armor('diamond_helmet', 348, 'Diamond Helmet', 'diamond', 'head', 3);
armor('diamond_chestplate', 349, 'Diamond Chestplate', 'diamond', 'chest', 8);
armor('diamond_leggings', 350, 'Diamond Leggings', 'diamond', 'legs', 6);
armor('diamond_boots', 351, 'Diamond Boots', 'diamond', 'feet', 3);
armor('golden_helmet', 352, 'Golden Helmet', 'gold', 'head', 2);
armor('golden_chestplate', 353, 'Golden Chestplate', 'gold', 'chest', 5);
armor('golden_leggings', 354, 'Golden Leggings', 'gold', 'legs', 3);
armor('golden_boots', 355, 'Golden Boots', 'gold', 'feet', 1);

export const ARMOR_TIER_COLORS = {
  leather: '#9b5b35', iron: '#d8d8d8', gold: '#f3d13c', diamond: '#4fe6d4',
};

export function getItemDef(id) {
  if (id == null) return null;
  if (id < 256) return BLOCK_BY_ID[id] || null;
  return ITEM_BY_ID[id] || null;
}

export function getMaxStack(id) {
  const def = getItemDef(id);
  if (!def) return 64;
  return def.stackSize || MAX_STACK;
}

export function getItemName(id) {
  const def = getItemDef(id);
  return def ? (def.display || def.name) : 'Unknown';
}

/** All item ids shown in the creative inventory, in a pleasing order. */
export const CREATIVE_ITEMS = (() => {
  const order = [
    'grass', 'dirt', 'stone', 'cobblestone', 'planks', 'log', 'sand', 'sandstone', 'gravel',
    'clay', 'bricks', 'stone_slab', 'glass', 'obsidian', 'bedrock', 'snow_block', 'ice',
    'mossy_cobblestone', 'sponge', 'netherrack', 'soul_sand',
    'coal_ore', 'iron_ore', 'gold_ore', 'diamond_ore', 'lapis_ore', 'redstone_ore',
    'iron_block', 'gold_block', 'diamond_block', 'glowstone', 'melon',
    'grass', 'sapling', 'leaves', 'dandelion', 'rose', 'brown_mushroom', 'red_mushroom',
    'tall_grass', 'dead_bush', 'cactus', 'sugar_cane', 'pumpkin', 'jack_o_lantern',
    ...WOOL_COLORS.map((c) => `wool_${c}`),
    'bookshelf', 'crafting_table', 'furnace', 'chest', 'jukebox', 'torch', 'ladder', 'rail',
    'tnt', 'bricks', 'farmland', 'portal', 'cake',
  ];
  const ids = [];
  const add = (id) => { if (id != null && !ids.includes(id)) ids.push(id); };
  for (const key of order) {
    const b = BLOCK_BY_NAME[key];
    if (b && b.creative && b.id !== 0) add(b.id);
  }
  for (const b of BLOCKS) {
    if (b && b.creative && b.id !== 0 && !ids.includes(b.id)) add(b.id);
  }
  const itemOrder = [
    'wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'golden_pickaxe', 'diamond_pickaxe',
    'wooden_axe', 'stone_axe', 'iron_axe', 'golden_axe', 'diamond_axe',
    'wooden_shovel', 'stone_shovel', 'iron_shovel', 'golden_shovel', 'diamond_shovel',
    'wooden_sword', 'stone_sword', 'iron_sword', 'golden_sword', 'diamond_sword',
    'bow', 'arrow',
    'leather_helmet', 'leather_chestplate', 'leather_leggings', 'leather_boots',
    'iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots',
    'golden_helmet', 'golden_chestplate', 'golden_leggings', 'golden_boots',
    'diamond_helmet', 'diamond_chestplate', 'diamond_leggings', 'diamond_boots',
    'apple', 'bread', 'porkchop', 'cooked_porkchop', 'rotten_flesh', 'melon_slice', 'wheat',
    'stick', 'coal', 'charcoal', 'iron_ingot', 'gold_ingot', 'diamond', 'lapis_lazuli',
    'redstone', 'flint', 'flint_and_steel', 'bucket', 'water_bucket', 'lava_bucket',
    'string', 'feather', 'gunpowder', 'leather', 'bone', 'clay_ball', 'brick', 'paper',
    'book', 'sugar', 'egg', 'seeds',
  ];
  for (const key of itemOrder) {
    const it = Object.values(ITEMS).find((i) => i.key === key);
    if (it) add(it.id);
  }
  return ids;
})();

export const CREATIVE_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'building', label: 'Building' },
  { id: 'nature', label: 'Nature' },
  { id: 'decor', label: 'Decor' },
  { id: 'tools', label: 'Tools' },
  { id: 'combat', label: 'Combat' },
  { id: 'food', label: 'Food' },
  { id: 'materials', label: 'Materials' },
  { id: 'misc', label: 'Misc' },
];

// ---------------------------------------------------------------------------
// Crafting & smelting
// ---------------------------------------------------------------------------

export const RECIPES = [];
let recipeSeq = 0;
function recipe(resultId, count, ingredients, opts = {}) {
  RECIPES.push({
    key: `r${recipeSeq++}`,
    result: { id: resultId, count },
    ingredients: ingredients.map(([id, n]) => ({ id, count: n })),
    station: opts.station || 'any',
  });
}

const P = BLOCK_BY_NAME.planks.id;
const C = BLOCK_BY_NAME.cobblestone.id;
const S = 256; // stick

recipe(P, 4, [[BLOCK_BY_NAME.log.id, 1]]);
recipe(S, 4, [[P, 2]]);
recipe(BLOCK_BY_NAME.crafting_table.id, 1, [[P, 4]]);
recipe(BLOCK_BY_NAME.chest.id, 1, [[P, 8]], { station: 'table' });
recipe(BLOCK_BY_NAME.furnace.id, 1, [[C, 8]], { station: 'table' });
recipe(BLOCK_BY_NAME.torch.id, 4, [[257, 1], [S, 1]]);
recipe(BLOCK_BY_NAME.torch.id, 4, [[258, 1], [S, 1]]);

const toolMats = {
  wooden: { mat: P, tier: 'wooden' },
  stone: { mat: C, tier: 'stone' },
  iron: { mat: 260, tier: 'iron' },
  golden: { mat: 261, tier: 'golden' },
  diamond: { mat: 259, tier: 'diamond' },
};
for (const [prefix, { mat }] of Object.entries(toolMats)) {
  recipe(toolId(`${prefix}_pickaxe`), 1, [[mat, 3], [S, 2]], { station: 'table' });
  recipe(toolId(`${prefix}_axe`), 1, [[mat, 3], [S, 2]], { station: 'table' });
  recipe(toolId(`${prefix}_sword`), 1, [[mat, 2], [S, 1]], { station: 'table' });
  recipe(toolId(`${prefix}_shovel`), 1, [[mat, 1], [S, 2]], { station: 'table' });
}

const armorMats = {
  leather: { mat: 278 },
  iron: { mat: 260 },
  golden: { mat: 261 },
  diamond: { mat: 259 },
};
for (const [prefix, { mat }] of Object.entries(armorMats)) {
  recipe(toolId(`${prefix}_helmet`), 1, [[mat, 5]], { station: 'table' });
  recipe(toolId(`${prefix}_chestplate`), 1, [[mat, 8]], { station: 'table' });
  recipe(toolId(`${prefix}_leggings`), 1, [[mat, 7]], { station: 'table' });
  recipe(toolId(`${prefix}_boots`), 1, [[mat, 4]], { station: 'table' });
}

function toolId(key) {
  const found = Object.values(ITEMS).find((i) => i.key === key);
  if (!found) throw new Error(`Unknown item in recipe: ${key}`);
  return found.id;
}

recipe(BLOCK_BY_NAME.iron_block.id, 1, [[260, 9]], { station: 'table' });
recipe(BLOCK_BY_NAME.gold_block.id, 1, [[261, 9]], { station: 'table' });
recipe(BLOCK_BY_NAME.diamond_block.id, 1, [[259, 9]], { station: 'table' });
recipe(273, 1, [[S, 3], [275, 3]], { station: 'table' });
recipe(274, 4, [[271, 1], [S, 1], [276, 1]], { station: 'table' });
recipe(263, 1, [[266, 3]], { station: 'table' });
recipe(283, 3, [[BLOCK_BY_NAME.sugar_cane.id, 3]], { station: 'table' });
recipe(284, 1, [[283, 3], [278, 1]]);
recipe(BLOCK_BY_NAME.bookshelf.id, 1, [[P, 6], [284, 3]], { station: 'table' });
recipe(BLOCK_BY_NAME.tnt.id, 1, [[277, 5], [10, 4]], { station: 'table' });
recipe(BLOCK_BY_NAME.bricks.id, 1, [[282, 4]], { station: 'table' });
recipe(BLOCK_BY_NAME.stone_slab.id, 6, [[1, 3]], { station: 'table' });
recipe(268, 1, [[260, 3]], { station: 'table' });
recipe(272, 1, [[260, 1], [271, 1]]);
recipe(BLOCK_BY_NAME.jukebox.id, 1, [[P, 8], [259, 1]], { station: 'table' });
recipe(BLOCK_BY_NAME.sandstone.id, 1, [[10, 4]]);
recipe(285, 1, [[BLOCK_BY_NAME.sugar_cane.id, 1]]);
recipe(BLOCK_BY_NAME.wool_white.id, 1, [[275, 4]]);
recipe(BLOCK_BY_NAME.ladder.id, 3, [[S, 7]], { station: 'table' });
recipe(BLOCK_BY_NAME.rail.id, 16, [[260, 6], [S, 1]], { station: 'table' });
recipe(BLOCK_BY_NAME.jack_o_lantern.id, 1, [[BLOCK_BY_NAME.pumpkin.id, 1], [BLOCK_BY_NAME.torch.id, 1]]);

export const RECIPE_BY_KEY = Object.fromEntries(RECIPES.map((r) => [r.key, r]));

export const SMELTING = {
  [BLOCK_BY_NAME.iron_ore.id]: 260,
  [BLOCK_BY_NAME.gold_ore.id]: 261,
  [10]: BLOCK_BY_NAME.glass.id,
  [C]: 1,
  [264]: 265,
  [BLOCK_BY_NAME.log.id]: 258,
  [281]: 282,
  [BLOCK_BY_NAME.cobblestone.id]: 1,
  [BLOCK_BY_NAME.sandstone.id]: 1,
};

export const FUEL = {
  [257]: 80,
  [258]: 80,
  [BLOCK_BY_NAME.planks.id]: 15,
  [BLOCK_BY_NAME.log.id]: 15,
  [S]: 5,
  [BLOCK_BY_NAME.sapling.id]: 5,
  [BLOCK_BY_NAME.crafting_table.id]: 15,
  [BLOCK_BY_NAME.chest.id]: 15,
  [BLOCK_BY_NAME.bookshelf.id]: 15,
  [BLOCK_BY_NAME.jukebox.id]: 15,
  [BLOCK_BY_NAME.ladder.id]: 15,
  [BLOCK_BY_NAME.wool_white.id]: 5,
  [270]: 1000,
  [320]: 10,
  [321]: 10,
  [322]: 10,
  [323]: 10,
  [324]: 10,
  [330]: 10,
  [331]: 10,
  [332]: 10,
  [333]: 10,
  [334]: 10,
  [310]: 10,
  [311]: 10,
  [312]: 10,
  [313]: 10,
  [314]: 10,
  [300]: 10,
  [301]: 10,
  [302]: 10,
  [303]: 10,
  [304]: 10,
};

export const MOB_DEFS = {
  pig: {
    name: 'Pig', hostile: false, health: 10, speed: 1.5, width: 0.9, height: 0.9,
    drops: [{ id: 264, min: 1, max: 3 }], xp: 1,
  },
  cow: {
    name: 'Cow', hostile: false, health: 10, speed: 1.4, width: 0.9, height: 1.4,
    drops: [{ id: 278, min: 0, max: 2 }], xp: 1,
  },
  sheep: {
    name: 'Sheep', hostile: false, health: 8, speed: 1.5, width: 0.9, height: 1.3,
    drops: [{ id: BLOCK_BY_NAME.wool_white.id, min: 1, max: 1 }], xp: 1,
  },
  chicken: {
    name: 'Chicken', hostile: false, health: 4, speed: 1.6, width: 0.5, height: 0.7,
    drops: [{ id: 276, min: 0, max: 2 }], xp: 1,
  },
  zombie: {
    name: 'Zombie', hostile: true, health: 20, speed: 2.3, width: 0.6, height: 1.95,
    damage: 3, attackRate: 1.0, burnsInDay: true,
    drops: [{ id: 280, min: 0, max: 1 }], xp: 2,
  },
  skeleton: {
    name: 'Skeleton', hostile: true, health: 20, speed: 2.2, width: 0.6, height: 1.95,
    ranged: true, damage: 3, attackRate: 2.0, burnsInDay: true,
    drops: [{ id: 279, min: 0, max: 2 }, { id: 274, min: 0, max: 2 }], xp: 2,
  },
  creeper: {
    name: 'Creeper', hostile: true, health: 20, speed: 2.4, width: 0.65, height: 1.7,
    explodes: true, damage: 14,
    drops: [{ id: 277, min: 0, max: 2 }], xp: 2,
  },
  spider: {
    name: 'Spider', hostile: true, health: 16, speed: 2.9, width: 1.3, height: 0.9,
    damage: 2, attackRate: 0.8,
    drops: [{ id: 275, min: 0, max: 2 }], xp: 2,
  },
};

export const BIOME_NAMES = {
  ocean: 'Ocean', beach: 'Beach', plains: 'Plains', forest: 'Forest',
  desert: 'Desert', snowy: 'Snowy Tundra', mountains: 'Mountains',
};

export function isBlockId(id) {
  return Number.isInteger(id) && id >= 0 && id < 256 && !!BLOCK_BY_ID[id];
}

export function isValidItemId(id) {
  return (Number.isInteger(id) && id >= 0 && id < 256 && !!BLOCK_BY_ID[id]) || !!ITEM_BY_ID[id];
}
