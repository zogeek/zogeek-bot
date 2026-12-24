import { escapeMarkdown } from 'discord.js';

import { UserError } from '../../core/errors';
import { cut, noMaskedLinks } from '../../lib/format';
import { fillVariables } from '../../lib/template';
import type { Video } from './feed';

export const VARIABLES = ['chaine', 'titre', 'lien'];
const DEFAULT_TEMPLATE = '📺 **{chaine}** a publié une nouvelle vidéo : **{titre}**';
/** Limite de YouTube pour un titre comme pour un nom de chaîne. */
const MAX_TITLE = 100;
/** Laisse la place du rôle mentionné : un message est limité à 2000 caractères. */
const MAX_CONTENT = 1900;

const clean = (text: string) =>
  noMaskedLinks(escapeMarkdown(cut(text.replace(/\s+/g, ' '), MAX_TITLE)));

/** Texte publié. Le lien est ajouté à la fin s'il n'est pas déjà placé. */
export function videoText(
  template: string | null,
  account: string,
  video: Pick<Video, 'title' | 'url'>,
): string {
  const text = template ?? DEFAULT_TEMPLATE;
  return fillVariables(text.includes('{lien}') ? text : `${text}\n{lien}`, {
    chaine: clean(account),
    titre: clean(video.title),
    lien: video.url,
  });
}

/** Refuse un texte qui dépasserait la limite de Discord avec un long titre. */
export function readTemplate(text: string): string {
  // Chaque caractère peut être précédé d'une barre oblique.
  const longest = '_'.repeat(MAX_TITLE);
  const url = `https://www.youtube.com/shorts/${'x'.repeat(20)}`;
  if (videoText(text, longest, { title: longest, url }).length > MAX_CONTENT) {
    throw new UserError(
      'Ce texte serait trop long avec le titre de certaines vidéos. Répète moins souvent les variables.',
    );
  }
  return text.trim();
}
