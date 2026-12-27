# Asset set for the 8.60 client

The 8.60 client loads a set of files made once by a script. The original game
files are private. Neither they nor anything converted from them may enter a
git repository, a build output or a public server folder.

```bash
npm run assets:convert -- <official dir> <server data dir> <out dir>
```

- `<official dir>` holds `catalog-content.json`, the appearances file and the compressed sprite sheets. It is only read.
- `<server data dir>` is the server's `data` folder (`items/items.otb`, `items/items.xml`, the Lua scripts and `world/world.otbm`).
- `<out dir>` must be outside every git work tree; the script refuses anything else. It is created with mode 700.

The run ends with a report that compares the pictures and flags with the
server's `items.otb`, and one verdict line. Exit codes: 0 match, 1 no match, 2 inconclusive
or a usage error. `--force` replaces an earlier set in the same folder.

For tests and for trying a server without its game files,
`npm run assets:placeholder -- [<items.otb or server data dir>] <out dir>` writes flat-colour
drawings in the same format.

## The whole map

```bash
npm run assets:whole-map -- <converted set> <map .otbm> [items.otb]
```

This lets players see the whole map in the game, also where they have not been. It reads the map of
the server and writes one file per floor into the converted set. They hold only the colour of each
tile: no creatures, no things, no names. Without this step everything works as before, only without that.

- Run it once when you set up the game, and again after every change of the map.
- Give `items.otb` when the map uses the server's own item numbers. The command says so when it finds almost no ground.
- The result is private like the graphics. The command refuses a folder that git watches, and `npm run check:public` refuses the files under any name.

`whole-map.json` has a fixed name, so fetch it without long caching:
`{"format": "otc-web-map-1", "floors": [{"z": 7, "file": "whole-map-7-<hash>.bin"}]}`. A floor file
begins with `OTCWEBMAP1` and a u16 number of parts. Each part has u8 column, u8 row and u32 size in
bytes; the PNG files follow in the same order. A PNG shows 256 by 256 tiles, one pixel each,
see-through where the map has nothing. `src/lib/wholeMap.ts` reads and writes this.

## Serving the files in development

Set `OTCLIENT_ASSETS_860=<out dir>` in `.env.local`, which git ignores. `npm run dev`
and `vite preview` then answer `/assets/860/` from that folder, for the desktop and the TV
configuration. Builds never contain the files. Anyone who can reach such a server can
download them, so do not expose one beyond your own network.

## File format `otc-web-1`

`manifest.json` is the only file with a fixed name. Fetch it without caching;
every other name contains a hash of the content, so those can be cached forever.

```json
{
  "format": "otc-web-1",
  "things": "things-<hash>.dat",
  "items": "items-<hash>.json",
  "sheets": { "cell": 32, "columns": 16, "rows": 16, "count": 2, "spriteCount": 300,
              "files": ["sheet-<hash>.png", "sheet-<hash>.png"] }
}
```

### Things

The classic `.dat` layout with the 8.60 attribute numbers, little endian. The
format name fixes the options a `.dat` cannot declare: 4-byte sprite ids, frame
groups for creatures, and timing data for animations. `parseThings()` in `src/lib/dat.ts` reads it.

- Header: u32 signature, then u16 highest item id, creature count, effect count, missile count. Items start at id 100, the rest at 1. No id is left out.
- A thing: attribute bytes with their data, `0xff`, then one sprite group. A creature has a u8 group count (1 or 2) instead, and each group starts with a type byte: 0 standing, 1 walking.
- A sprite group: u8 width, u8 height, u8 exact size (only if width or height is above 1), u8 layers, pattern x, pattern y, pattern z, phases. With more than one phase: u8 (0 = every instance on its own clock), i32 loop count (0 = forever, -1 = back and forth), i8 first phase (-1 = random), then u32 shortest and u32 longest duration in ms per phase. Then the u32 sprite ids.
- Sprite order, outermost first: phase, pattern z, pattern y, pattern x, layer, cell row, cell column. Cell 0 is the bottom right one. This is the usual `.dat` order.

Whether an item is stackable, a fluid container, a splash, ground or a container, and its place in
the tile stack, always follow the server's `items.otb`, because the server
builds its packets from that file. Ids the game files do not have get a grey
placeholder. Items that are invisible in the server's set stay invisible.

### Items

What the server does with its items, keyed by client id: stairs, doors, food,
readable and usable objects, rope spots and ropes, and names. `parseItemKnowledge()` in
`src/lib/jamera/itemKnowledge.ts` reads it. The client needs no `items.otb`.

A new version of this file alone, without the pictures:

1. Where the server's data is: `npm run assets:roles -- <server data dir> /var/tmp/otclient-items/items.json`. The folder must exist. Only you can read the new file. When the other computers log in as another user, give that user the right to read it and to enter its folder.
2. On each computer that serves a set: `npm run assets:fetch-items`. It finds the set by `OTCLIENT_ASSETS_860` and the other machine by `TV_SSH_HOST` ([Quick start](tv/QUICK_START.md#servers-on-another-machine)), fetches the file over ssh and names it in `manifest.json`. The old file stays, and a second run changes nothing. Without `TV_SSH_HOST`, name the machine: `npm run assets:fetch-items -- user@machine`.

A server that is online gets it together with the whole set: [New graphics](hosting.md#new-graphics).

A set with an older file keeps working. It only lacks what the file did not know yet; before 27 December 2026 that is climbing with a rope.

### Sprite sheets

RGBA PNG files of 512x512 pixels, 16 by 16 cells of 32 pixels. Sprite `n` (from 1; 0 is
empty) is cell `(n - 1) % 256`, counted row by row, of sheet `floor((n - 1) / 256)`.
Identical cells are stored once.

The order keeps the number of sheets in memory low: items on the server's
map first, with neighbours on the same sheets, then missiles and effects, the
other items, and creatures by look type.
