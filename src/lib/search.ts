import { truncate } from './format';

/** « Épée » devient « epee » : sur un téléphone, on cherche rarement avec les accents. */
export const simplify = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replaceAll('œ', 'oe')
    .replaceAll('æ', 'ae')
    .trim();

/** Le texte contient-il la recherche d'une liste proposée, sans tenir compte des accents ? */
export function matches(text: string, search: string): boolean {
  return simplify(text).includes(simplify(search));
}

/**
 * Choix d'une option « numéro » : « n°12 · Un salon musique ». Trouve par numéro ou par texte.
 * Un numéro absent de la liste peut toujours être tapé en entier.
 */
export function numberChoices(
  rows: { number: number; text: string }[],
  search: string,
): { name: string; value: number }[] {
  return rows
    .filter(({ number, text }) => String(number).startsWith(search.trim()) || matches(text, search))
    .slice(0, 25)
    .map(({ number, text }) => ({
      name: truncate(`n°${number} · ${text.replace(/\s+/g, ' ')}`, 100),
      value: number,
    }));
}
