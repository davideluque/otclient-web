# Multi-floor rendering + roof culling

The game renderer draws exactly one floor (`world.playerZ`) while GameWorld
already stores every floor the server sends. This plan adds classic Tibia
floor visibility. Sources: the Jamera server source (aware-range rules,
[VERIFIED] below), OTClient's mapview algorithm ([RECONSTRUCTED]), the
merged offline-viewer work (PR #82 — floors-below with FullGround
occlusion, live in `src/main.ts:369-448`), and the closed roof-culling PoC
(PR #111, salvaged as pure modules).

## The rules

### Aware vs draw range

- Server sends ([VERIFIED] protocol76.cpp:819-850): above ground (z ≤ 7)
  all 8 surface floors 7..0; underground floors z−2..min(15, z+2) — note
  z=8 receives floors 6..10, including two surface floors.
- Client draws: `last = (z ≤ 7) ? 7 : min(z+2, 15)`;
  `first = roofProbe(base)` where `base = 0` above ground,
  `max(z−2, 8)` underground (the surface floors received at z=8 are
  stored but never drawn underground). Draw `last → first`, deepest
  first. Holes above ground never show underground floors (canSee gates
  them server-side anyway).

### Roof probe (indoors detection) — from the PoC + OTClient

Probe the player tile plus the 4 orthogonal neighbors (only those that
are look-possible: no BlockProjectile thing; diagonals never probed).
For each, walk two chains upward in lockstep — physically above (0,0,−1)
and perspective-above (+1,+1,−1) — until a tile "covers":
`limitsFloorsView(freeView)` = first stack thing exists, lacks
`DontHide`, and has `Ground` (or `OnBottom`, gated by freeView/
BlockProjectile). Roof found at z=R → draw only z ≥ R+1. The freeView
polarity at the two call sites is [UNCERTAIN]; the degraded-safe form is
`freeView = true` (slightly aggressive hiding — early-OTClient behavior).
Anti-flicker during glides: compute the probe for BOTH walk endpoints and
take `max(firstVisible)` (PoC commit fabe172).

### Screen placement — the classic perspective (NDIT-204, [VERIFIED])

- **Every floor container carries a diagonal offset of `(z − playerZ)`
  tiles on both axes** (`floorStack.floorLayerOffset`): floors below
  lean south-east, floors above north-west, one tile per level, and
  each floor renders its world window shifted the opposite way so the
  screen stays covered. `screen = (world − cam) + (z − camZ)`.
- Three independent authorities agree ([VERIFIED] 2026-07-14):
  the wire format (`GetFloorDescription` reads floor `nz` at offset
  `camZ − nz`; the 0xBE/0xBF floor-change frames resync west+north /
  east+south — "moving up a floor makes us out of sync",
  protocol76.cpp:2683); upstream OTClient (`mapview.h
  transformPositionTo2D` subtracts `(camZ − z)` on both axes;
  `position.h coveredUp` is `(x+n, y+n, z−n)` — NOT (x−n, y−n));
  and the map art itself.
- **The map does NOT pre-shift floors.** A world.otbm survey found
  4,925 of 4,936 resolvable holes with their FloorChangeUp item at the
  SAME (x, y) one floor down (11 diagonal). The visual connection comes
  from sprite geometry: up-stairs are 64×64 (2×2-tile) sprites anchored
  bottom-right, leaning up-left — with the SE floor shift their bulk
  lands exactly on the stairwell hole. Rendering floors raw is what put
  stairs one tile north-west of the hole (the long-lived z-shift bug).
- Two earlier lessons are hereby retired as misdiagnoses: 988f86d
  ("no per-z offset") — the offline viewer's occlusion mask stayed
  keyed on world (x,y) while the draw shifted, deleting the stair
  sprite (fix: screen-space, sprite-extent-aware occlusion, below);
  and #287's "OTClient draws untranslated" (sign-inverted coveredUp).

### Occlusion + perf policy

Above ground, draw all the way down to z=7, even from z=0 (#1220).
Underground, stop at `min(playerZ + 2, 15)`. The roof probe limits
floors above the player. For each floor, subtract `z − playerZ` from
both ends of the x and y ranges when culling tiles and creatures.

The padded region is 24×20. Scanning every slot on eight floors would
take 3,840 ground lookups per repaint, before converting the item stacks.

1. **Open cells.** Walk down from the player's floor. Keep the open
   columns of each screen row and remove a column when a tile there has
   `FullGround`. Plain ground and borders can have holes. Empty rows
   need one lookup. A closed row needs no further ground lookups.
2. **Overhangs.** Before closing cells on each floor, check the separate
   index of tiles whose pictures can reach outside their own cell. A
   64×64 stair under solid ground can show through a hole to its northwest.
   Use each item's frame size, displacement and height in paint order.
   Keep anything that reaches beyond the region where cover is known.
3. **Reuse.** Recheck changed floors and all deeper floors. A change of
   floor or a two-tile pan checks the whole stack. Retain sprites and
   animation frames on the overlap. GameWorld replaces the items array
   on stack edits, so unchanged arrays need no conversion on a pan.
4. **Light and creatures.** Index tiles carrying lights separately so the
   merged overlay still includes covered lamps. Creatures keep their own
   floor layers even where there are no visible tile sprites.

### Layer order per frame

For z = deepest → shallowest: tiles(z), then creatures(z). Above all
floors: light overlay (gathering light sources from every drawn z — one
merged pass, not per-floor), then effects/combat-text/bubbles (playerZ
semantics unchanged in v1). No per-floor darkening — classic 7.6 draws a
floor at full brightness or not at all; darkness comes from the light
system.

## PR map (stacked)

1. `feat/multifloor-plan` — this document.
2. `feat/multifloor-visibility` — pure `floorVisibility.ts`: draw-range +
   roof probe over `getTile`+`datIndex` (salvage PR #111's module and
   tests; upgrade the covering predicate to limitsFloorsView).
3. `feat/multifloor-world` — GameWorld support: per-z tile revisions,
   `hasFullGround` probe, pure cascade occlusion-set builder + tests.
4. `feat/multifloor-below` — per-floor containers from playerZ through
   the last drawn floor, occlusion, per-floor dirty rebuilds.
   Creatures stay playerZ-only here.
5. `feat/multifloor-above` — floors above + roof probe wiring + walk-
   endpoint max + iso offset. The headline: roofs appear, and vanish when
   you step indoors.
6. `feat/multifloor-creatures` — creatures/nameplates on all drawn floors
   (per-floor passes), rAF keep-alive across floors.
7. `feat/multifloor-light` — light overlay gathers all drawn floors
   (`zs` param through buildIlluminationOverlay/gatherLights), creature
   lights across floors, changelog.

## Non-goals (v1)

Per-floor alpha fading (modern OTClient addition), effects/bubbles on
non-player floors, tile-level partial rebuilds (#85 — separate track),
offline-viewer changes (it already has its own floors-below).
