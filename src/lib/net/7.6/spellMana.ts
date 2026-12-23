/** Mana each spell costs, from the Jamera 7.6 server's data/spells/spells.xml. Spells whose cost varies are left out. */
export const spellMana: Readonly<Record<string, number>> = {
  'exura': 25, 'exura gran': 40, 'exura vita': 80, 'exura sio': 70, 'exura gran mas res': 150, 'exana pox': 30,
  'exana flam': 30, 'utevo lux': 20, 'utevo gran lux': 60, 'utevo vis lux': 140, 'utani hur': 60,
  'utani gran hur': 100, 'utamo vita': 50, 'utana vid': 210, 'exana ina': 200, 'exani hur': 50, 'exani tera': 20,
  'exiva': 20, 'exeta res': 30, 'utevo res ina': 100, 'exori mort': 20, 'exori vis': 20, 'exori flam': 20,
  'exevo flam hur': 80, 'exevo mort hur': 250, 'exevo vis lux': 100, 'exevo gran vis lux': 200,
  'exevo gran mas vis': 800, 'exevo gran mas pox': 600, 'exevo grav vita': 220, 'exana mas mort': 500,
  'exevo con': 40, 'exevo con pox': 130, 'exevo con flam': 120, 'exevo con mort': 70, 'exevo con vis': 200,
  'exevo pan': 30, 'exeta vis': 80, 'adori blank': 60, 'adura gran': 60, 'adura vita': 100, 'adana pox': 200,
  'adori min vis': 40, 'adori gran': 70, 'adori flam': 60, 'adori gran flam': 120, 'adevo mas hur': 180,
  'adori vita vis': 220, 'adevo res flam': 150, 'adana mort': 300, 'adana ani': 900, 'adeta sio': 200,
  'adevo ina': 150, 'adevo grav pox': 200, 'adevo grav flam': 240, 'adevo grav vis': 320, 'adevo mas grav pox': 160,
  'adevo mas grav flam': 780, 'adevo mas grav vis': 250, 'adevo grav tera': 250, 'adevo mas pox': 130,
  'adevo mas flam': 150, 'adevo mas vis': 220, 'adito grav': 60, 'adito tera': 100,
};
