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
