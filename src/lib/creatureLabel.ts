import type { CreatureMarkers } from './net/common/types';

const SHARED_EXP_LABELS: Record<NonNullable<CreatureMarkers['sharedExp']>, string> = {
  Active: ' (shared exp)',
  Inactive: ' (shared exp inactive)',
  Ineligible: ' (shared exp inactive)',
};

export function creatureMarkerLabel({skull, shield, sharedExp}: CreatureMarkers): string {
  const skullLabel = skull ? '☠ ' + skull : '';
  const shieldLabel = shield ? '⛨ ' + shield + (sharedExp ? SHARED_EXP_LABELS[sharedExp] : '') : '';
  return skullLabel && shieldLabel ? skullLabel + ' ' + shieldLabel : skullLabel || shieldLabel;
}
