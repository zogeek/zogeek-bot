import { inlineCode } from 'discord.js';

import { plural } from './format';

/** Remplace `{nom}` par sa valeur, en une seule passe. Une variable inconnue reste telle quelle. */
export function fillVariables(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

/** « {membre}, {serveur} », pour une description ou un pied de page. */
export const variableList = (names: readonly string[]) =>
  names.map((name) => `{${name}}`).join(', ');

/**
 * Prévient d'une variable mal écrite, comme `{member}` : les membres la verraient telle quelle.
 * Vide si tout va bien.
 */
export function variableWarning(template: string | null, names: readonly string[]): string {
  const found = [...(template ?? '').matchAll(/\{([^{}\s]{1,30})\}/g)].map(([, name = '']) => name);
  const unknown = [...new Set(found)].filter((name) => !names.includes(name));
  if (unknown.length === 0) return '';
  const shown = unknown.slice(0, 5).map((name) => inlineCode(`{${name}}`));
  return (
    `\n⚠️ ${plural(unknown.length, 'variable inconnue', 'variables inconnues')} : ${shown.join(', ')}. ` +
    `Les membres verront ce texte tel quel. Tu peux utiliser ${variableList(names)}.`
  );
}
