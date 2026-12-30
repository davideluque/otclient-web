import { Container, Graphics, TextStyle } from 'pixi.js';
import { createWorldText, WORLD_TEXT } from './worldText';
import { healthBand, font } from '../ui/tokens';
import type { CreatureMarkers } from '../net/common/types';

/**
 * Classic-Tibia nameplate above a creature: a 27×4 health bar (1px black
 * border, 25×2 fill) with the creature's stroked name above it, both
 * tinted by the same six-band health color. Dimensions and bands ported
 * from upstream OTClient (src/client/creature.cpp) — design originally
 * contributed in PR #103, reborn here against live wire data.
 */

const BAR_WIDTH = 27;
const BAR_HEIGHT = 4;
const BAR_BORDER = 1;
const NAME_GAP = 2;
export const BAR_TOP = -14;
/** Bottom of the name relative to the bar's top. NPCs use the space of the bar and gap. */
export const nameBottom = (npc: boolean): number => npc ? BAR_HEIGHT : -NAME_GAP;
/** Where a controller's button hangs under the health bar: left of its middle. The right half belongs to the marks. */
export const UNDER_BAR = { right: -1, y: BAR_HEIGHT + 1 };

function colorForPercent(percent: number): number {
  if (percent > 92) return healthBand.brightGreen;
  if (percent > 60) return healthBand.darkGreen;
  if (percent > 30) return healthBand.yellow;
  if (percent > 8) return healthBand.red;
  if (percent > 3) return healthBand.darkRed;
  return healthBand.darkerRed;
}

/**
 * The original draws its marks 11 pixels wide beside a bar of 31. The party shield starts under the middle
 * of the bar, the skull 12 pixels further right, both one pixel below the bar.
 */
const ICON_CELL = BAR_WIDTH / 31;
const ICON_SIZE = 11;
const SHIELD_X = 0, SKULL_X = 12 * ICON_CELL, ICON_Y = BAR_HEIGHT + ICON_CELL;

// 'X' = icon colour, 'w' = second colour, 'o' = edge, 'e' = dark detail, '.' = transparent. Procedural, so no sprite assets.
const SKULL_BITMAP = [
  '..ooooooo..',
  '.oXXXXXXXo.',
  'oXXXXXXXXXo',
  'oXXXXXXXXXo',
  'oXeeXXXeeXo',
  'oXeeXXXeeXo',
  'oXXXXeXXXXo',
  '.oXXXXXXXo.',
  '..oXeXeXo..',
  '..oXXXXXo..',
  '...ooooo...',
];
const SHIELD_BITMAP = [
  'ooooooooooo',
  'oXXXXXXXXXo',
  'oXXXXXXXXXo',
  'oXXXXXXXXXo',
  'oXXXXXXXXXo',
  'oXXXXXXXXXo',
  'oXXXXXXXXXo',
  '.oXXXXXXXo.',
  '..oXXXXXo..',
  '...oXXXo...',
  '....ooo....',
];
// An invitation: half white.
const INVITED_BITMAP = SHIELD_BITMAP.map((row, y) => [...row].map((cell, x) => cell === 'X' && x < y + 1 ? 'w' : cell).join(''));
// Shared experience: a tick, or a cross while it does not work.
const TICK = [[2, 5], [3, 6], [4, 7], [5, 6], [6, 5], [7, 4], [8, 3], [2, 4], [3, 5], [4, 6], [5, 5], [6, 4], [7, 3], [8, 2], [2, 3], [3, 4], [4, 5], [5, 4], [6, 3], [7, 2]];
const CROSS = [2, 3, 4, 5, 6, 7, 8].flatMap(y => [[y, y], [y + (y < 5 ? 1 : -1), y], [10 - y, y], [10 - y + (y < 5 ? -1 : 1), y]]);
const withSign = (cells: number[][]) => SHIELD_BITMAP.map((row, y) => [...row].map((cell, x) => cells.some(([cx, cy]) => cx === x && cy === y) ? '*' : cell).join(''));
const SHARED_BITMAPS = { Active: withSign(TICK), Inactive: withSign(CROSS), Ineligible: withSign(CROSS) };

const SKULL_COLORS: Record<NonNullable<CreatureMarkers['skull']>, number> = {
  Yellow: 0xffe600,
  Green: 0x20d020,
  White: 0xffffff,
  Red: 0xff2020,
  // 8.x only (TFS Skulls_t SKULL_BLACK), with a red edge.
  Black: 0x686868,
};
// Jamera const76.h: 1 white-yellow (inviting you), 2 white-blue (invited), 3 blue (member), 4 yellow (leader).
const SHIELD_COLORS: Record<NonNullable<CreatureMarkers['shield']>, number> = {
  'Inviting you': 0xffd800,
  Invited: 0x5a7bff,
  Member: 0x5a7bff,
  Leader: 0xffd800,
  'Another party': 0xa0a0a0,
};
/** With shared experience the whole shield changes, as in the original: light while it works, dark while it does not. */
const SHARED_COLORS = { Member: [0xb4c8ff, 0x46548c], Leader: [0xffe650, 0xa86414] };
// Green while experience is shared; red when on but not working.
const SHARED_EXP_COLORS: Record<NonNullable<CreatureMarkers['sharedExp']>, number> = {
  Active: 0x008c00,
  Inactive: 0xff2020,
  Ineligible: 0xff2020,
};
/** The real client blinks the shield of a member who keeps sharing off. */
const SHIELD_BLINK_MS = 500;

function drawIcon(label: string, bitmap: readonly string[], color: number, x: number, sign = color): Graphics {
  const icon = new Graphics();
  const colors: Record<string, number> = { X: color, w: 0xffffff, '*': sign, e: 0x000000, o: color === SKULL_COLORS.Black ? 0xd01010 : 0x000000 };
  icon.label = label;
  bitmap.forEach((row, py) => {
    // One piece for each run of a colour: single cells would show seams between them.
    for (const { 0: run, index } of row.matchAll(/X+|w+|o+|e+|\*+/g)) icon.rect(index, py, run.length, 1).fill(colors[run[0]]);
  });
  icon.scale.set(ICON_CELL);
  icon.position.set(x, ICON_Y);
  return icon;
}

export interface NameplateHandle {
  readonly container: Container;
  /** A null percentage shows only the NPC name. */
  update(name: string, healthPercent: number | null, markers?: CreatureMarkers): void;
  /** How far the name, bar and icons reach to either side of the centre, in world pixels. */
  halfWidth(): number;
  destroy(): void;
}

/**
 * The container's local origin is the bar's top-center: position it with
 * `container.x = tileCenterX; container.y = aboveHeadY`.
 */
export function createNameplate(
  name: string, healthPercent: number | null, markers: CreatureMarkers = {},
): NameplateHandle {
  const container = new Container();

  const bar = new Graphics();
  const nameText = createWorldText({
    text: name,
    style: new TextStyle({
      fontFamily: font.game,
      fontSize: WORLD_TEXT.name,
      fontWeight: 'bold',
      fill: healthBand.brightGreen,
      // Pointed corners would put spikes on letters like M and W.
      stroke: { color: 0x000000, width: 3.5, join: 'round' },
    }),
  }, true);
  nameText.anchor.set(0.5, 1);
  container.addChild(nameText, bar);

  let lastName = '';
  let lastPercent: number | null = -1;
  let skullIcon: Graphics | null = null;
  let shieldIcon: Graphics | null = null;
  let lastSkull: CreatureMarkers['skull'];
  let lastShield: CreatureMarkers['shield'];
  let lastSharedExp: CreatureMarkers['sharedExp'];
  let blinkTimer: ReturnType<typeof setInterval> | undefined;

  function stopBlink(): void {
    if (blinkTimer !== undefined) clearInterval(blinkTimer);
    blinkTimer = undefined;
  }

  /** Under the right half of the bar, as in the original: they stay there when one of them is missing. */
  function syncIcons({ skull, shield, sharedExp }: CreatureMarkers): void {
    if (skull !== lastSkull) {
      skullIcon?.destroy();
      skullIcon = skull ? drawIcon('skull-icon', SKULL_BITMAP, SKULL_COLORS[skull], SKULL_X) : null;
      if (skullIcon) container.addChild(skullIcon);
      lastSkull = skull;
    }
    if (shield !== lastShield || sharedExp !== lastSharedExp) {
      stopBlink();
      shieldIcon?.destroy();
      shieldIcon = null;
      if (shield) {
        const icon = drawIcon('shield-icon',
          sharedExp ? SHARED_BITMAPS[sharedExp] : shield === 'Invited' || shield === 'Inviting you' ? INVITED_BITMAP : SHIELD_BITMAP,
          sharedExp && (shield === 'Member' || shield === 'Leader') ? SHARED_COLORS[shield][sharedExp === 'Active' ? 0 : 1] : SHIELD_COLORS[shield], SHIELD_X, sharedExp && SHARED_EXP_COLORS[sharedExp]);
        container.addChild(icon);
        shieldIcon = icon;
        if (sharedExp === 'Ineligible') blinkTimer = setInterval(() => { icon.visible = !icon.visible; }, SHIELD_BLINK_MS);
      }
      lastShield = shield;
      lastSharedExp = sharedExp;
    }
  }

  function update(nextName: string, percent: number | null, nextMarkers: CreatureMarkers = {}): void {
    syncIcons(percent === null ? {} : nextMarkers);
    const clamped = percent === null ? null : Math.max(0, Math.min(100, percent));

    if (nextName !== lastName) {
      nameText.text = nextName;
      lastName = nextName;
    }

    if (clamped !== lastPercent) {
      lastPercent = clamped;
      nameText.y = nameBottom(clamped === null);
      bar.visible = clamped !== null;
      if (clamped === null) {
        nameText.style.fill = healthBand.brightGreen;
        return;
      }
      const color = colorForPercent(clamped);
      nameText.style.fill = color;

      bar.clear();
      bar.rect(-BAR_WIDTH / 2, 0, BAR_WIDTH, BAR_HEIGHT).fill(0x000000);
      // Floor at 1px while alive: 1-2% health must not render an empty
      // bar — an empty bar reads as dead.
      const fillWidth = clamped > 0
        ? Math.max(1, Math.round((BAR_WIDTH - BAR_BORDER * 2) * (clamped / 100)))
        : 0;
      if (fillWidth > 0) {
        bar.rect(-BAR_WIDTH / 2 + BAR_BORDER, BAR_BORDER, fillWidth, BAR_HEIGHT - BAR_BORDER * 2).fill(color);
      }
    }
  }

  update(name, healthPercent, markers);

  return {
    container,
    update,
    halfWidth: () => !bar.visible ? nameText.width / 2
      : Math.max(nameText.width / 2, skullIcon ? SKULL_X + ICON_SIZE * ICON_CELL : BAR_WIDTH / 2),
    destroy: () => {
      stopBlink();
      container.destroy({ children: true });
    },
  };
}
