# Reduced Visuals BP

Companion behavior pack to **Reduced Visuals RP**. Author: Ishikawa.

Bedrock add-ons can't touch the renderer, so this pack does the part that *is*
possible: keeps entity/item counts and world-simulation cost from piling up, tunes
itself automatically, and measures what's going on. Works on a dedicated server and
in single-player (where the integrated server shares the device's CPU with rendering).

It doesn't replace or copy any vanilla file, doesn't change gamerules other than
`randomTickSpeed` (and only while a tier above `lite` is active - restored the moment
you drop back down), and leaves nothing behind if you remove it beyond two saved
settings (`rvperf:preset`) and one clock in each player's inventory.

## Install and use - no cheats required

Enable the pack on a world (RP + BP together if you like). **No "Activate Cheats"
setting, no experimental toggles.** On first join you're given a renamed clock,
**"Reduced Visuals - Control Panel"**. Right-click/use it any time to open a button
menu: see the report, or switch modes. That's the entire interface for a survival
world with cheats off.

If you lose the clock, ask an operator to run
`/scriptevent rvperf:preset <mode>` once - it's re-given automatically the next time
you join, and won't duplicate if you already have one.

### Why not a chat-prefixed command (`*report`, `:report`, etc.)?

That's genuinely possible on Bedrock - `world.beforeEvents.chatSend` lets a pack read
and cancel chat before it's sent, no cheats needed. But that event only exists in the
**beta** `@minecraft/server` module, which requires the "Beta APIs" experiment - and
that can only be turned on when a world is first created, not retrofitted onto an
existing one. The control-panel item needs none of that (both `@minecraft/server` and
`@minecraft/server-ui` are used at their stable versions here) and is fewer keystrokes
than typing a prefixed command besides. If you still want chat commands instead
(e.g. for a server where typing is easier than opening a menu), that's a real, separate
option - ask and it can be added alongside the panel.

## Modes

| Mode | What it does |
| --- | --- |
| **`auto`** (default) | Watches TPS and local entity counts and steps between `lite` -> `balanced` -> `aggressive` on its own. Escalates immediately when things get bad; only steps back down after ~45 s of sustained calm, so it doesn't flicker. This is the "plug and play" mode - most people never need to touch anything else. |
| `off` | Everything disabled (report/panel still work). |
| `lite` | Item-drop merging only. Never deletes anything. `randomTickSpeed` stays at vanilla's default (3). |
| `balanced` | Lite, plus per-type population caps on crowded passive mobs/fish, `randomTickSpeed` → 2. |
| `aggressive` | Tighter caps, expires unattended item drops (2.5 min) and stuck arrows/tridents (1 min), `randomTickSpeed` → 1. |

Pick a fixed mode from the panel, or via `/scriptevent rvperf:preset <mode>` (operators
only - see above for why that's optional, not required). Selecting anything other than
`auto` disables auto-adjustment until you switch back.

- **Item merging**: combines same-kind drops lying close together into fuller stacks.
  Nothing is deleted - the total item count is preserved, and stacks that can't
  actually stack together (different enchantments, names, ...) are never combined.
  Drops within 4 blocks of a player are left alone (about to be picked up).
- **Mob guard**: removes the surplus of a crowded type, farthest from the player
  first. Named, tagged, leashed, tamed and saddled mobs are never touched. Tag a mob
  `rvperf_keep` to exclude it entirely.
- **Stuck-projectile cleanup** (`aggressive` only): removes arrows/tridents that have
  *stopped moving* (checked by velocity, so nothing still in flight is ever touched)
  and sat unattended for a while. Vanilla already despawns loose arrows eventually;
  this just shortens that for large unattended piles (dispenser clocks, skeleton farms).
- **`randomTickSpeed`**: vanilla's own lever for crop growth, leaf decay, fire spread,
  ice/snow melt - world-simulation cost, a different lever from entity population.

`lite` never deletes anything. `balanced` and `aggressive` do - try `auto` first and
watch the report before committing to a fixed aggressive setting.

## Auto-mode thresholds

Configured in `scripts/config.js` under `AUTO`: a TPS floor and a "worst nearby entity
count" ceiling per tier boundary, checked every 15 s, plus how many consecutive calm
checks (default 3, ~45 s) are needed before stepping back down. These are starting
points, not measured constants - tune them against your own `report` numbers.

## Tuning

Everything is plain data in `scripts/config.js` - tiers, caps, radii, intervals,
thresholds, auto-mode boundaries. `TIERS` is a plain object; add an entry to add a
mode (and to `TIER_ORDER` if auto-mode should be able to reach it).

## How it stays cheap

- All work is polled on intervals (seconds apart, or ~15 s for the auto-mode check),
  never on a per-tick or per-spawn event.
- Every pass runs as a `system.runJob` generator, yielding every ~24 entity
  operations, so no single tick does much of it and the script watchdog is never a
  concern. Only one pass of each kind runs at once.
- Queries are filtered (type, radius around players) and skipped entirely when
  nobody is online.
- Entity accesses are guarded throughout: entities can vanish or change mid-pass, and
  item stacks are re-read right before a merge so one that changed in the meantime is
  never lost.

## Limits

- Won't raise FPS in an empty world. It helps once entity/simulation load builds up
  (farms, oceans, mining sprees, redstone) - the report shows whether that's actually
  your bottleneck.
- Merging replaces item entities, so a merged stack's pickup delay restarts.
- Auto-mode's thresholds are reasonable starting points, not values measured against
  real hardware - watch the report and retune `config.js` if it over- or
  under-reacts for your world.
- Biggest levers still outside any pack: simulation distance and render distance in
  settings, Vibrant Visuals off on weak devices, `tick-distance`/`view-distance` in
  `server.properties`.

## Development

```
npm install
npm run typecheck   # checks the scripts against the official @minecraft/server(-ui) typings
npm test            # logic tests against a small mock of the game API
```

Logic modules take the API modules as parameters (`createItemManager(mc)`,
`createControlPanel(mc, ui)`, ...), which is what lets the tests substitute a mock.
Only `scripts/main.js` imports the real modules. `controller.js` also exports
`decideAutoTier`, the pure function behind auto-mode's escalate/de-escalate logic,
tested in isolation from everything else.
