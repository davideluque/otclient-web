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
/** The upper right corner of what hangs under the right end of the health bar: beside the bar it would be as near to that of a creature on the next tile. */
export const UNDER_BAR = { right: BAR_WIDTH / 2, y: BAR_HEIGHT + 1 };

function colorForPercent(percent: number): number {
  if (percent > 92) return healthBand.brightGreen;
  if (percent > 60) return healthBand.darkGreen;
  if (percent > 30) return healthBand.yellow;
  if (percent > 8) return healthBand.red;
  if (percent > 3) return healthBand.darkRed;
  return healthBand.darkerRed;
}

const ICON_SIZE = 7;
const ICON_GAP = 1;

// 'X' = icon colour, 'o' = dark detail, '.' = transparent. Procedural, so no sprite assets.
const SKULL_BITMAP = [
  '.XXXXX.',
  'XXXXXXX',
  'XooXooX',
  'XXXXXXX',
  '.XXXXX.',
  '..XoX..',
  '..XXX..',
];
const SHIELD_BITMAP = [
  'XXXXXXX',
  'XoooooX',
  'XoXXXoX',
  'XoXXXoX',
  'XoXXXoX',
  '.XoooX.',
  '..XoX..',
];

// 8.x shared-experience shields: the same shield with its centre in the
// state colour ('*'), so role (yellow/blue rim) and sharing read together.
const SHARED_SHIELD_BITMAP = [
  'XXXXXXX',
  'XoooooX',
  'Xo***oX',
  'Xo***oX',
  'Xo***oX',
  '.XoooX.',
  '..XoX..',
];

const SKULL_COLORS: Record<NonNullable<CreatureMarkers['skull']>, number> = {
  Yellow: 0xffe600,
  Green: 0x20d020,
  White: 0xffffff,
  Red: 0xff2020,
  // 8.x only (TFS Skulls_t SKULL_BLACK); its detail pixels are drawn light.
  Black: 0x202020,
};
// Jamera const76.h: 1 white-yellow (inviting you), 2 white-blue (invited), 3 blue (member), 4 yellow (leader).
const SHIELD_COLORS: Record<NonNullable<CreatureMarkers['shield']>, number> = {
  'Inviting you': 0xffe680,
  Invited: 0xc8d8ff,
  Member: 0x3a7bff,
  Leader: 0xffd800,
};
// Green while experience is shared; red when on but not working.
const SHARED_EXP_COLORS: Record<NonNullable<CreatureMarkers['sharedExp']>, number> = {
  Active: 0x30e030,
  Inactive: 0xe03030,
  Ineligible: 0xe03030,
};
/** The real client blinks the shield of a member who keeps sharing off. */
const SHIELD_BLINK_MS = 500;

function drawIcon(label: string, bitmap: readonly string[], color: number, x: number, accent = color): Graphics {
  const icon = new Graphics();
  // Dark detail would vanish on a near-black icon (the black skull).
  const detail = color === SKULL_COLORS.Black ? 0xffffff : 0x000000;
  icon.label = label;
  bitmap.forEach((row, py) => {
    for (let px = 0; px < row.length; px++) {
      const cell = row[px];
      if (cell === '.') continue;
      icon.rect(px, py, 1, 1).fill(cell === 'X' ? color : cell === '*' ? accent : detail);
    }
  });
  icon.x = x;
  icon.y = BAR_HEIGHT / 2 - ICON_SIZE / 2;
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

  /** Skull sits left of the bar, party shield right of it, like the classic client. */
  function syncIcons({ skull, shield, sharedExp }: CreatureMarkers): void {
    if (skull !== lastSkull) {
      skullIcon?.destroy();
      skullIcon = skull ? drawIcon('skull-icon', SKULL_BITMAP, SKULL_COLORS[skull], -BAR_WIDTH / 2 - ICON_GAP - ICON_SIZE) : null;
      if (skullIcon) container.addChild(skullIcon);
      lastSkull = skull;
    }
    if (shield !== lastShield || sharedExp !== lastSharedExp) {
      stopBlink();
      shieldIcon?.destroy();
      shieldIcon = null;
      if (shield) {
        const x = BAR_WIDTH / 2 + ICON_GAP;
        const icon = sharedExp
          ? drawIcon('shield-icon', SHARED_SHIELD_BITMAP, SHIELD_COLORS[shield], x, SHARED_EXP_COLORS[sharedExp])
          : drawIcon('shield-icon', SHIELD_BITMAP, SHIELD_COLORS[shield], x);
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
      : Math.max(nameText.width / 2, BAR_WIDTH / 2 + (skullIcon || shieldIcon ? ICON_GAP + ICON_SIZE : 0)),
    destroy: () => {
      stopBlink();
      container.destroy({ children: true });
    },
  };
}
