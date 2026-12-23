# CLAUDE.md

## Project

Mobile-friendly Open Tibia 7.6 browser client. TypeScript + PixiJS + Vite.

## Conventions

- Never apply the `good first issue` or `help wanted` labels. Remove either label wherever it is found.
- Read README.md
- Familiarize with typescript rules and style.
- PRs go through CI (lint + build + test + review gate)
- Gemini and CodeRabbit review PRs automatically — don't trigger manually

## Multi-version protocol architecture

The client is meant to support multiple Tibia protocol versions over time.
Place code accordingly:

- `src/lib/net/7.6/` — anything specific to the 7.6 wire format (opcode
  values, packet layouts, parsers for 7.6 quirks).
- `src/lib/net/common/` — version-agnostic infrastructure (Connection,
  PacketDispatcher, InputPacket/OutputPacket, GameClient, shared types)
  and anything that holds across versions.

When touching protocol code, ask "would an 8.x implementation reuse this
unchanged?" — if not, it belongs under the version folder, reached through
the `GameProtocol` interface rather than imported directly.

## Player-facing changes

For each change a player can see, add one new file in `src/lib/changelog/entries/` in the same pull request, named `<YYYY-MM-DD>-<short-slug>.ts` with the merge date. It default-exports `{ date, text } satisfies ChangelogEntry` (copy any existing entry); describe what the player can do or see. Never edit or reorder other entries — one file per change is what keeps parallel PRs from conflicting. The list is sorted by the `date` field (newest first), so if a PR merges on a later day, moving it to the new date is optional; if you do, change the `date` field and the file name together (a test checks they match). Leave out `order`; it only pins the order of older same-day entries. Internal tooling and test-only changes do not need entries.
