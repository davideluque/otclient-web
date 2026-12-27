/**
 * Where the picture of a pool or a vial has the colour of each fluid. The place in this list is the number the server
 * sends since 7.80. Servers of today swap a few (2 wine, 4 mud, 7 oil, 8 urine, 10 mana, 12 lemonade), always for a
 * fluid of the same colour.
 *
 * In the picture: 0 none, 1 blue, 2 red, 3 brown, 4 green, 5 yellow, 6 white, 7 purple, and in newer sets 8 black,
 * 9 dark brown, 10 candy red.
 */
export const fluidPatterns: readonly number[] = [
  0, 1, 7, 3, 3, 2, 4, 3,  // empty, water, mana, beer, oil, blood, slime, mud
  5, 6, 7, 2, 5, 3, 5, 6,  // lemonade, milk, wine, life, urine, rum, fruit juice, coconut milk
  3, 3, 8, 10, 9,          // tea, mead, ink, candy, chocolate
];
