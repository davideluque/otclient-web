# Handoff — 2026-12-22

State of otclient-web after the December 2026 push, and what I think should
happen next. For the earlier (29 November) merge queue and source-recovery
notes, see issue #505; this file supersedes its "what next" list.

## What was done

### Merged to main (2026-12-10, 41 PRs)

**Gameplay closer to real Tibia**

- Battle list: taps hit the touched row even while the list re-renders; long
  press opens creature actions; using an armed rune on a battle entry (0x84).
- New actions: party invite / join / revoke / pass leadership / leave
  (0xA3–0xA7), Follow (0xA2), Rotate item (0x85), Stop / cancel-all (0xBE,
  Esc or the controller Stop button).
- Skull and party-shield markers next to health bars; creatures that look
  like an item (lookTypeEx, e.g. mimics) are drawn as that item, with the
  nameplate centred on the item's dat displacement (#649).
- Diagonal walking (#654): numpad 7/9/1/3 (Num Lock on or off) and, on the
  controller, L2 + right stick (#778) or two D-pad directions together. Diagonal
  steps cost 2× (1.5× of the remaining step when queued), matching both
  Jamera 7.6 and TFS 8.60. Also fixed the world counting one diagonal step
  as two.
- Settings redesigned to fill TV / desktop / phone screens; spell cooldowns
  start when the cast is actually sent.
- Startup reloads once if a module request fails (network blip on mobile).

**Multi-version protocol — the 8.6 readiness plan is complete (all 10 steps)**

1. `src/lib/net/createProtocol.ts` — version profiles (`760`, `761` = Jamera,
   `860`) chosen by `VITE_CLIENT_VERSION` (and `?version=` on dev servers).
   ESLint blocks importing `net/7.6/**` from outside `src/lib/net`.
2. Raw binding reads (text messages, icons, VIP, text windows, inventory,
   trade) moved behind protocol parsers.
3. World-map and self reads moved behind `protocol.map`.
4. Version-agnostic chat: `SpeakKind` / `TextMessageKind` in
   `net/common/types.ts`; 7.6 and 8.60 each map their own wire numbers (#652).
5. Jamera overlay (shop, id ranges, client version 761) separated from
   canonical 7.6.
6. Accounts are strings (8.x uses account names).
7. Common frame codec: Adler-32, RSA (no BigInt literals — the TV build
   targets Chromium 79 / ES2019, enforced by ESLint since #653), XTEA key
   created before the login packet.
8. Version-aware `.dat` parsing; `public/assets/860/` slot.
9. `src/lib/net/8.6/` — full 8.60 protocol (profile `860`).
10. Mock server 8.60 mode (`MOCK_PROTOCOL=860`, key generated per run, never
    committed) plus a browser test, `scripts/e2e-login-860.mjs`.

Also for 8.60: shared party experience (0xA8) with shield states, leader-only
toggle in the battle list and controller sheet, and mock support (#651).

**Target 8.x server:** TFS 1.8 Downgrade 8.60
(github.com/Mateuzkl/forgottenserver-downgrade-1.8-8.60). It deviates from
CIP 8.60 in ways the 8.6 parser already handles: u16 effect ids, u32
health/mana, capacity in hundredths, u16 outfit count, 0xA3 carries a u32,
0x6D sent for own steps, 0x6E sends the full item. The client must announce
OS 2 without the OTCv8 marker.

**CI / tooling**

- Fixed root causes of flakes #619, #618, #580; fixed the TV `tv:build`
  ES2019 break (#653).

### Merged since by others (2026-12-10 → 12-22)

#655 (Object.hasOwn polyfill for Chromium 79), #661 (quiet a diagonal held
into a wall), #662 (tvImport rejects on failed lazy module), #663 (Escape
closing a pane no longer stops attacking).

## What I think needs to be done next

### 1. Unblock the open PR queue (highest priority)

Every non-draft feature PR is currently **DIRTY** (conflicts with main):

| PR | What | Notes |
|----|------|-------|
| #665 | TV: replace flex `gap` for Chromium 79 (fixes #658) | Rebase first; it is a TV layout bug fix. |
| #650 | TV: hold off the screensaver during controller play (#457) | Uses a hidden muted looping video, the only route LG documents. **Needs an LG TV check** before merge (steps in the PR). |
| #571 | Bindable Quick chat controller action | Rebase. |
| #570 | Remember metrics and tap-to-walk on this device | Rebase. |
| #579 | Location-based music | Rebase; see #589 (audio fixture flake). |
| #573 | Persist the explored minimap | Rebase **and** CI is failing; #625 has the suspected cause. |
| #572, #483 | Drafts | #483 stays parked until the #441 hardware trace. |

Dependabot PRs #667, #669, #671, #672, #674, #675, #676 should be merged one
by one after the queue above (main requires up-to-date branches, so merges
are serial).

### 2. Fix version selection (#660) before anyone builds for 8.60

`760` now selects the canonical 7.6 profile, which Jamera rejects (Jamera is
`761`), and the asset folder / `.dat` version are chosen by different rules
than the protocol profile. Derive `assetsDir` and the `.dat` version from
the selected profile so one value decides all three, and document 760 vs 761
in `.env.example` and the README.

### 3. First live 8.60 login

Code is ready; what's missing is outside the repo:

- The owner supplies the 8.60 `Tibia.dat` / `Tibia.spr` (and items.otb +
  manifest) in `public/assets/860/`. Do not download assets from random
  sites.
- Run the TFS 8.60 server on a machine with disk space (not the current
  Oracle box), point the proxy at it (`OT_LOGIN_PORT=7171`,
  `OT_GAME_PORT=7172`), build with `VITE_CLIENT_VERSION=860`.
- Expect gaps to show up; the known ones are below.

### 4. Remaining 8.60 gaps

- **Channel list / open channel:** 8.60 still pre-opens the 7.6 tab ids
  (Game Chat 7, Trade 5, Help 8). TFS defines channels in
  `data/scripts/chatchannels` (e.g. World Chat 3, Help 9) and opens them
  on request. Needs the channel-list request/response and open/close
  channel packets, plus private-chat tabs. This is also a real-Tibia
  feature gap on 7.6.
- **Outfit window:** models a lookType range; 8.60 sends an explicit list
  (with addons).
- Shield colours for shared-exp states are an approximation — compare with
  the real 8.60 client.
- Server-log message routing (which message kinds go to which tab) now that
  kinds are semantic.

### 5. TV hardware checks (needs the LG TV)

- #535 own name centred — fixed by #538; close after the `selfname`
  playtest check.
- #549 follow/chase pace — fixed by #550; close after the `follow` playtest
  check (`gapMeanMs` ≈ 0). If gaps remain, measure how often two server
  steps arrive in the same frame before changing code.
- #650 screensaver, #654 diagonal steering, and the open #447 checklist.

### 6. Reliability

- CI flakes still open: #600, #595, #565, #589, #615. They are mostly
  timing under load; the host has 4 cores and Playwright runs must be
  serialized (`--workers=1`).

### 7. Feature backlog (from issues, roughly by value)

Gamepad: #466 battle-list attack, #464 / #465 inventory and item slots,
#467 use-with without a pointer, #500 map cursor, #514 minimal HUD, #508
quick chat layout. Render: #454 black map regions, #472 night lighting.
Walk: #449, #450, #451. Login/protocol: #606, #605. Proxy: #597.
Settings/persistence: #507, #509 (overlap with #570 / #573).

## Conventions to keep

- Read `CLAUDE.md`: 7.6 wire specifics in `src/lib/net/7.6/`, 8.60 in
  `src/lib/net/8.6/`, shared code in `src/lib/net/common/` via
  `GameProtocol`. Ask "would 8.x reuse this unchanged?".
- Every player-visible change adds one new file in
  `src/lib/changelog/entries/` named `<YYYY-MM-DD>-<short-slug>.ts` with the
  merge date; never edit other entries (no more changelog rebase conflicts).
- No BigInt literals in `src/lib` (TV is Chromium 79 / ES2019).
- Never commit keys, `.env` or credentials; the mock RSA key is generated
  at runtime.
- Merge one PR at a time (squash), each rebased on the latest main with the
  required `check` green.
