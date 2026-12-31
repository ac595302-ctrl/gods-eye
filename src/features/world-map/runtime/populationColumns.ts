/** One scale across views. Contrast alone changes with the visible maximum. */
export const populationColumnScale =
  'Height in metres = 300 + 2.5 × people^0.75. Shading uses the square root of the population share relative to the largest cell in view.';

export function populationColumn(people: number, top: number) {
  return { heightMetres: 300 + 2.5 * Math.pow(people, .75), footprintMetres: 16_000, shade: Math.sqrt(people / top) };
}
