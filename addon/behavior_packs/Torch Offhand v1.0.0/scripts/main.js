import { world, system, EquipmentSlot, GameMode } from "@minecraft/server";

// =====================================================================
//  Torch Offhand + Dynamic Light
//
//  EQUIP:   sneak + swing/break at a block while holding a light item
//           -> moves to offhand. Never replaces existing offhand items.
//  UNEQUIP: drag it out of the offhand/shield slot in your inventory.
//  Light:   items glow in either hand (brighter one wins).
// =====================================================================

// ------------------------------ settings ------------------------------
const POLL_INTERVAL = 2;          // ticks between main-loop passes
const REFRESH_LOOPS = 20;         // re-assert light every ~2s
const LIGHT_STEP = 1;             // move light every N block-crosses

// Light level every item gets while held. Add / edit anything.
const LIGHT_LEVELS = {
  "minecraft:torch": 14,
  "minecraft:soul_torch": 10,
  "minecraft:redstone_torch": 7,
  "minecraft:copper_torch": 14,
  "minecraft:lantern": 15,
  "minecraft:soul_lantern": 10,
  "minecraft:jack_o_lantern": 15,
  "minecraft:glowstone": 15,
  "minecraft:sea_lantern": 15,
  "minecraft:shroomlight": 15,
  "minecraft:ochre_froglight": 15,
  "minecraft:pear_froglight": 15,
  "minecraft:verdant_froglight": 15,
  "minecraft:campfire": 15,
  "minecraft:beacon": 15,
  "minecraft:conduit": 15,
  "minecraft:soul_campfire": 10,
  "minecraft:crying_obsidian": 10,
  "minecraft:end_rod": 14,
  "minecraft:glow_lichen": 7,
  "minecraft:magma": 3,
  "minecraft:sea_pickle": 6,
  "minecraft:small_amethyst_bud": 1,
  "minecraft:medium_amethyst_bud": 2,
  "minecraft:large_amethyst_bud": 4,
  "minecraft:amethyst_cluster": 5,
  "minecraft:ender_chest": 7,
  "minecraft:sculk_catalyst": 6,
  "minecraft:torchflower": 6,
  "minecraft:lava_bucket": 15,
  "minecraft:glow_berries": 10,
};

// Build heights so fills never target coordinates outside the world.
const BUILD_HEIGHTS = {
  "minecraft:overworld": [-64, 319],
  "minecraft:nether": [0, 127],
  "minecraft:the_end": [0, 255],
};

// ------------------------------ helpers ------------------------------
const states = new Map();

function stateFor(p) {
  let s = states.get(p.name);
  if (s === undefined) {
    s = { lit: null };
    states.set(p.name, s);
  }
  return s;
}

let warns = 0;
function warn(e) {
  if (warns++ < 20) console.warn("[TorchOffhand] " + e);
}

function cmd(runner, command) {
  try { runner.runCommandAsync(command); } catch (e) { warn(e); }
}

function lightOf(item) {
  if (item === undefined) return 0;
  const lv = LIGHT_LEVELS[item.typeId];
  return lv === undefined ? 0 : lv;
}

// --------------------------- offhand equip ---------------------------
// The offhand check lives HERE so every call path is protected.
// This is what was missing — replaceitem destroys whatever is in
// the slot if we don't check first.
function equipOffhand(p, item) {
  const equip = p.getComponent("minecraft:equippable");
  if (equip === undefined) return;
  if (equip.getEquipment(EquipmentSlot.Offhand) !== undefined) return; // NEVER overwrite

  const command = `replaceitem entity @s slot.weapon.offhand 0 ${item.typeId} ${item.amount}`;
  try {
    p.runCommand(command);
  } catch (e) {
    try { p.runCommandAsync(command); } catch (e2) { warn(e2); return; }
  }
  try {
    equip.setEquipment(EquipmentSlot.Mainhand, undefined);
  } catch (e) { warn(e); }
}

// ------------------------------ lighting ------------------------------
function placeLight(p, x, y, z, level) {
  const lim = BUILD_HEIGHTS[p.dimension.id] || [-64, 319];
  if (y >= lim[0] && y <= lim[1]) {
    cmd(p, `fill ${x} ${y} ${z} ${x} ${y} ${z} light_block ["block_light_level"=${level}] replace air`);
  }
  if (y + 1 <= lim[1]) {
    cmd(p, `fill ${x} ${y + 1} ${z} ${x} ${y + 1} ${z} light_block ["block_light_level"=${level}] replace air`);
  }
}

function clearLight(lit) {
  let dim;
  try { dim = world.getDimension(lit.dim); } catch (e) { warn(e); return; }
  const lim = BUILD_HEIGHTS[lit.dim] || [-64, 319];
  if (lit.y >= lim[0] && lit.y <= lim[1]) {
    cmd(dim, `fill ${lit.x} ${lit.y} ${lit.z} ${lit.x} ${lit.y} ${lit.z} air [] replace light_block ["block_light_level"=${lit.level}]`);
  }
  if (lit.y + 1 <= lim[1]) {
    cmd(dim, `fill ${lit.x} ${lit.y + 1} ${lit.z} ${lit.x} ${lit.y + 1} ${lit.z} air [] replace light_block ["block_light_level"=${lit.level}]`);
  }
}

// ------------------------------ main loop ------------------------------
let loop = 0;

system.runInterval(() => {
  loop++;
  for (const p of world.getAllPlayers()) {
    if (p === undefined || !p.isValid) continue;
    try { tickPlayer(p, loop); } catch (e) { warn(e); }
  }
}, POLL_INTERVAL);

function tickPlayer(p, loop) {
  const st = stateFor(p);
  const equip = p.getComponent("minecraft:equippable");
  if (equip === undefined) return;

  let spectator = false;
  try { spectator = p.getGameMode() === GameMode.spectator; } catch (e) { warn(e); }

  const off = equip.getEquipment(EquipmentSlot.Offhand);
  const main = equip.getEquipment(EquipmentSlot.Mainhand);
  const level = spectator ? 0 : Math.max(lightOf(off), lightOf(main));

  const x = Math.floor(p.location.x);
  const y = Math.floor(p.location.y) + 1;
  const z = Math.floor(p.location.z);
  const dim = p.dimension.id;

  if (level > 0) {
    let dist = 0;
    if (st.lit !== null) {
      dist = Math.max(
        Math.abs(x - st.lit.x),
        Math.abs(y - st.lit.y),
        Math.abs(z - st.lit.z)
      );
    }
    const moved = st.lit === null || dist >= LIGHT_STEP || st.lit.dim !== dim;
    const changed = st.lit !== null && st.lit.level !== level;

    if (moved || changed) {
      if (st.lit !== null) clearLight(st.lit);
      placeLight(p, x, y, z, level);
      st.lit = { x: x, y: y, z: z, dim: dim, level: level };
    } else if (loop % REFRESH_LOOPS === 0) {
      placeLight(p, st.lit.x, st.lit.y, st.lit.z, level);
    }
  } else if (st.lit !== null) {
    clearLight(st.lit);
    st.lit = null;
  }
}

// ---------- SNEAK + swing at a block = equip ----------
// Fires on the first hit when you start mining. Same trigger as the
// original SystemTv code, but requires sneaking.
world.afterEvents.entityHitBlock.subscribe((ev) => {
  const p = ev.damagingEntity;
  if (p === undefined || p.typeId !== "minecraft:player" || !p.isValid) return;

  let sneaking = false;
  try { sneaking = p.isSneaking === true; } catch (e) {}
  if (!sneaking) return;

  const equip = p.getComponent("minecraft:equippable");
  if (equip === undefined) return;
  if (equip.getEquipment(EquipmentSlot.Offhand) !== undefined) return;

  const hand = equip.getEquipment(EquipmentSlot.Mainhand);
  if (hand === undefined || lightOf(hand) === 0) return;

  system.run(() => { if (p.isValid) equipOffhand(p, hand); });
});

// ---------- SNEAK + break a block = equip (fallback for instant-break) ----------
world.afterEvents.playerBreakBlock.subscribe((ev) => {
  const p = ev.player;
  if (p === undefined || !p.isValid) return;

  let sneaking = false;
  try { sneaking = p.isSneaking === true; } catch (e) {}
  if (!sneaking) return;

  const equip = p.getComponent("minecraft:equippable");
  if (equip === undefined) return;
  if (equip.getEquipment(EquipmentSlot.Offhand) !== undefined) return;

  const hand = equip.getEquipment(EquipmentSlot.Mainhand);
  if (hand === undefined || lightOf(hand) === 0) return;

  system.run(() => { if (p.isValid) equipOffhand(p, hand); });
});

// --------------------- cleanup when a player leaves ---------------------
world.afterEvents.playerLeave.subscribe((ev) => {
  const st = states.get(ev.playerName);
  if (st !== undefined) {
    if (st.lit !== null) clearLight(st.lit);
    states.delete(ev.playerName);
  }
});