import type { CreatureMarkers } from './net/common/types';

export function creatureMarkerLabel({skull, shield}: CreatureMarkers): string {
  const skullLabel = skull ? '☠ ' + skull : '';
  const shieldLabel = shield ? '⛨ ' + shield : '';
  return skullLabel && shieldLabel ? skullLabel + ' ' + shieldLabel : skullLabel || shieldLabel;
}
