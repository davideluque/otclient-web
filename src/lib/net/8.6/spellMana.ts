/** Mana each spell costs, from the TFS 8.60 server's data/scripts/spells. Spells it lacks or whose cost varies are left out. */
export const spellMana: Readonly<Record<string, number>> = {
  'exura': 20, 'exura gran': 70, 'exura vita': 160, 'exura sio': 120, 'exura gran mas res': 150, 'exana pox': 30,
  'exana flam': 30, 'utevo lux': 20, 'utevo gran lux': 60, 'utevo vis lux': 140, 'utani hur': 60,
  'utani gran hur': 100, 'utamo vita': 50, 'utana vid': 440, 'exana ina': 200, 'exani hur': 50, 'exani tera': 20,
  'exiva': 20, 'exeta res': 30, 'utevo res ina': 100, 'exori': 125, 'exori mort': 20, 'exori vis': 20,
  'exori flam': 20, 'exevo flam hur': 25, 'exevo vis lux': 40, 'exevo gran vis lux': 110, 'exevo gran mas vis': 600,
  'exevo con': 100, 'exevo con pox': 130, 'exevo con flam': 290, 'exevo con mort': 140, 'exevo con vis': 700,
  'exevo pan': 120, 'exeta vis': 80, 'adori blank': 50, 'adura gran': 120, 'adura vita': 400, 'adana pox': 200,
  'adori min vis': 120, 'adori flam': 460, 'adevo mas hur': 570, 'adevo res flam': 420, 'adana mort': 600,
  'adana ani': 1400, 'adeta sio': 200, 'adevo ina': 600, 'adevo grav pox': 200, 'adevo grav flam': 240,
  'adevo grav vis': 320, 'adevo mas grav pox': 640, 'adevo mas grav flam': 780, 'adevo mas grav vis': 1000,
  'adevo grav tera': 750, 'adevo mas pox': 520, 'adevo mas flam': 600, 'adevo mas vis': 880, 'adito grav': 120,
  'adito tera': 200,
};
