// The spells of the 7.6 server, from its data/spells/spells.xml, so the words are what that server
// accepts (its Energy Wave is "exevo mort hur", and "exori mort" is Force Strike there).
import type { SpellDef } from '../../spells';

export const spells: readonly SpellDef[] = [
  // Healing & cure
  { words: 'exura', name: 'Light Healing', group: 'healing', icon: '💚', cooldownMs: 1000 },
  { words: 'exura gran', name: 'Intense Healing', group: 'healing', icon: '💖', cooldownMs: 1000 },
  { words: 'exura vita', name: 'Ultimate Healing', group: 'healing', icon: '✨', cooldownMs: 2000 },
  { words: 'exura sio', parameter: 'player name', name: 'Heal Friend', group: 'healing', icon: '🤝', cooldownMs: 2000 },
  { words: 'exura gran mas res', name: 'Mass Healing', group: 'healing', icon: '💞', cooldownMs: 4000 },
  { words: 'exana pox', name: 'Antidote', group: 'healing', icon: '🧪', cooldownMs: 1000 },
  { words: 'exana flam', name: 'Antidote Fire', group: 'healing', icon: '🚒', cooldownMs: 1000 },

  // Support & utility
  { words: 'utevo lux', name: 'Light', group: 'support', icon: '🕯️', cooldownMs: 2000 },
  { words: 'utevo gran lux', name: 'Great Light', group: 'support', icon: '💡', cooldownMs: 2000 },
  { words: 'utevo vis lux', name: 'Ultimate Light', group: 'support', icon: '🔆', cooldownMs: 2000 },
  { words: 'utani hur', name: 'Haste', group: 'support', icon: '💨', cooldownMs: 2000 },
  { words: 'utani gran hur', name: 'Strong Haste', group: 'support', icon: '🌪️', cooldownMs: 2000 },
  { words: 'utamo vita', name: 'Magic Shield', group: 'support', icon: '🔮', cooldownMs: 2000 },
  { words: 'utana vid', name: 'Invisibility', group: 'support', icon: '👻', cooldownMs: 2000 },
  { words: 'exana ina', name: 'Cancel Invisibility', group: 'support', icon: '👁️', cooldownMs: 2000 },
  { words: 'exani hur', parameter: 'up or down', name: 'Levitate', group: 'support', icon: '🪶', cooldownMs: 2000 },
  { words: 'exani tera', name: 'Magic Rope', group: 'support', icon: '🪢', cooldownMs: 1000 },
  { words: 'exiva', parameter: 'player name', name: 'Find Person', group: 'support', icon: '🧭', cooldownMs: 2000 },
  { words: 'exeta res', name: 'Challenge', group: 'support', icon: '🗯️', cooldownMs: 2000 },
  { words: 'utevo res', parameter: 'creature name', name: 'Summon Creature', group: 'conjure', icon: '🐺', cooldownMs: 4000 },
  { words: 'utevo res ina', parameter: 'creature name', name: 'Creature Illusion', group: 'support', icon: '🎭', cooldownMs: 2000 },

  // Attack
  { words: 'exori', name: 'Berserk', group: 'attack', icon: '⚔️', cooldownMs: 4000 },
  { words: 'exori sonu', name: 'Berserk Paladin', group: 'attack', icon: '🏹', cooldownMs: 4000 },
  { words: 'exori mort', name: 'Force Strike', group: 'attack', icon: '💀', cooldownMs: 2000, facing: true, strike: true },
  { words: 'exori vis', name: 'Energy Strike', group: 'attack', icon: '⚡', cooldownMs: 2000, facing: true, strike: true },
  { words: 'exori flam', name: 'Flame Strike', group: 'attack', icon: '🔥', cooldownMs: 2000, facing: true, strike: true },
  { words: 'exevo flam hur', name: 'Fire Wave', group: 'attack', icon: '🌊', cooldownMs: 4000, facing: true },
  { words: 'exevo mort hur', name: 'Energy Wave', group: 'attack', icon: '🌩️', cooldownMs: 4000, facing: true },
  { words: 'exevo vis lux', name: 'Energy Beam', group: 'attack', icon: '📡', cooldownMs: 4000, facing: true },
  { words: 'exevo gran vis lux', name: 'Great Energy Beam', group: 'attack', icon: '🛰️', cooldownMs: 4000, facing: true },
  { words: 'exevo gran mas vis', name: 'Ultimate Explosion', group: 'attack', icon: '💥', cooldownMs: 4000 },
  { words: 'exevo gran mas pox', name: 'Poison Storm', group: 'attack', icon: '☠️', cooldownMs: 4000 },
  { words: 'exevo grav vita', name: 'Wild Growth', group: 'attack', icon: '🌱', cooldownMs: 4000, facing: true },
  { words: 'exana mas mort', name: 'Undead Legion', group: 'attack', icon: '🧟', cooldownMs: 4000 },

  // Conjure: ammo, food, enchantments
  { words: 'exevo con', name: 'Conjure Arrow', group: 'conjure', icon: '🏹', cooldownMs: 2000 },
  { words: 'exevo con pox', name: 'Conjure Poisoned Arrow', group: 'conjure', icon: '🟢', cooldownMs: 2000 },
  { words: 'exevo con flam', name: 'Conjure Explosive Arrow', group: 'conjure', icon: '🧨', cooldownMs: 2000 },
  { words: 'exevo con mort', name: 'Conjure Bolt', group: 'conjure', icon: '🎯', cooldownMs: 2000 },
  { words: 'exevo con vis', name: 'Conjure Power Bolt', group: 'conjure', icon: '🔩', cooldownMs: 2000 },
  { words: 'exevo pan', name: 'Food', group: 'conjure', icon: '🍞', cooldownMs: 2000 },
  { words: 'exeta vis', name: 'Enchant Staff', group: 'conjure', icon: '🪄', cooldownMs: 2000 },

  // Conjure: rune spells (need a blank rune)
  { words: 'adori blank', name: 'Blank Rune', group: 'conjure', icon: '⬜', cooldownMs: 2000 },
  { words: 'adura gran', name: 'Intense Healing Rune', group: 'conjure', icon: '🩹', cooldownMs: 2000 },
  { words: 'adura vita', name: 'Ultimate Healing Rune', group: 'conjure', icon: '🩷', cooldownMs: 2000 },
  { words: 'adana pox', name: 'Antidote Rune', group: 'conjure', icon: '💊', cooldownMs: 2000 },
  { words: 'adori min vis', name: 'Light Magic Missile', group: 'conjure', icon: '🔹', cooldownMs: 2000 },
  { words: 'adori gran', name: 'Heavy Magic Missile', group: 'conjure', icon: '🔷', cooldownMs: 2000 },
  { words: 'adori flam', name: 'Fireball', group: 'conjure', icon: '☄️', cooldownMs: 2000 },
  { words: 'adori gran flam', name: 'Great Fireball', group: 'conjure', icon: '🌋', cooldownMs: 2000 },
  { words: 'adevo mas hur', name: 'Explosion', group: 'conjure', icon: '💥', cooldownMs: 2000 },
  { words: 'adori vita vis', name: 'Sudden Death', group: 'conjure', icon: '🪦', cooldownMs: 2000 },
  { words: 'adevo res flam', name: 'Soulfire', group: 'conjure', icon: '🔥', cooldownMs: 2000 },
  { words: 'adana mort', name: 'Animate Dead', group: 'conjure', icon: '🧟', cooldownMs: 2000 },
  { words: 'adana ani', name: 'Paralyze', group: 'conjure', icon: '🥶', cooldownMs: 2000 },
  { words: 'adeta sio', name: 'Convince Creature', group: 'conjure', icon: '🧠', cooldownMs: 2000 },
  { words: 'adevo ina', name: 'Chameleon', group: 'conjure', icon: '🦎', cooldownMs: 2000 },
  { words: 'adevo grav pox', name: 'Poison Field', group: 'conjure', icon: '🟩', cooldownMs: 2000 },
  { words: 'adevo grav flam', name: 'Fire Field', group: 'conjure', icon: '🟥', cooldownMs: 2000 },
  { words: 'adevo grav vis', name: 'Energy Field', group: 'conjure', icon: '🟨', cooldownMs: 2000 },
  { words: 'adevo mas grav pox', name: 'Poison Wall', group: 'conjure', icon: '🧱', cooldownMs: 2000 },
  { words: 'adevo mas grav flam', name: 'Fire Wall', group: 'conjure', icon: '🧱', cooldownMs: 2000 },
  { words: 'adevo mas grav vis', name: 'Energy Wall', group: 'conjure', icon: '🧱', cooldownMs: 2000 },
  { words: 'adevo grav tera', name: 'Magic Wall', group: 'conjure', icon: '🪨', cooldownMs: 2000 },
  { words: 'adevo mas pox', name: 'Poison Bomb', group: 'conjure', icon: '💣', cooldownMs: 2000 },
  { words: 'adevo mas flam', name: 'Fire Bomb', group: 'conjure', icon: '💣', cooldownMs: 2000 },
  { words: 'adevo mas vis', name: 'Energy Bomb', group: 'conjure', icon: '💣', cooldownMs: 2000 },
  { words: 'adito grav', name: 'Destroy Field', group: 'conjure', icon: '🧹', cooldownMs: 2000 },
  { words: 'adito tera', name: 'Desintegrate', group: 'conjure', icon: '🫥', cooldownMs: 2000 },

  // House commands
  { words: 'aleta sio', name: 'House Guest List', group: 'support', icon: '🏠', cooldownMs: 1000 },
  { words: 'aleta som', name: 'House Subowner List', group: 'support', icon: '🏠', cooldownMs: 1000 },
  { words: 'aleta grav', name: 'House Door List', group: 'support', icon: '🚪', cooldownMs: 1000 },
  { words: 'alana sio', parameter: 'player name', name: 'House Kick', group: 'support', icon: '🥾', cooldownMs: 1000 },
];
