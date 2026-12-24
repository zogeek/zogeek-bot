import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ButtonInteraction,
  type EmbedBuilder,
} from 'discord.js';

import { customId } from '../core/custom-id';
import { UserError } from '../core/errors';
import type { Component } from '../core/module';

export interface Pages {
  /** Page affichée, à partir de 0. */
  page: number;
  pages: number;
  /** Nombre d'éléments à passer avant ceux de la page. */
  skip: number;
}

/** Ramène `page` dans les limites : la liste a pu raccourcir depuis l'envoi du message. */
export function paginate(total: number, size: number, page: number): Pages {
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(0, Number.isSafeInteger(page) ? page : 0), pages - 1);
  return { page: current, pages, skip: current * size };
}

export interface PagedList {
  module: string;
  /** Identifiant du bouton, déclaré dans le module avec `pageButton`. */
  id: string;
  /** Membre qui a lancé la commande, seul à pouvoir tourner les pages. */
  viewerId: string;
  /** Ce qu'il faut pour relire la liste, par exemple le membre affiché. */
  args?: string[];
}

/**
 * Message d'une liste : pied de page et boutons, absents s'il n'y a qu'une page.
 * `summary` décrit le total, par exemple « 42 objets ».
 */
export function pagedMessage(
  embed: EmbedBuilder,
  { page, pages }: Pages,
  { module, id, viewerId, args = [] }: PagedList,
  summary?: string,
) {
  const footer = [pages > 1 && `Page ${page + 1}/${pages}`, summary].filter(Boolean).join(' · ');
  if (footer) embed.setFooter({ text: footer });
  const button = (target: number, label: string, emoji: string) =>
    new ButtonBuilder()
      .setCustomId(customId(module, id, viewerId, target, ...args))
      .setLabel(label)
      .setEmoji(emoji)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(target < 0 || target >= pages);
  return {
    embeds: [embed],
    components:
      pages > 1
        ? [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              button(page - 1, 'Précédent', '◀️'),
              button(page + 1, 'Suivant', '▶️'),
            ),
          ]
        : [],
  };
}

/** Bouton qui tourne les pages. Il marche encore après un redémarrage du bot. */
export function pageButton(
  id: string,
  render: (
    interaction: ButtonInteraction<'cached'>,
    page: number,
    args: string[],
  ) => Promise<ReturnType<typeof pagedMessage>>,
): Component {
  return {
    kind: 'button',
    id,
    async execute(interaction, [viewerId, page, ...args]) {
      if (interaction.user.id !== viewerId) {
        throw new UserError(
          'Seule la personne qui a lancé la commande peut tourner les pages. Lance-la à ton tour pour avoir ta propre liste.',
        );
      }
      // Une page peut demander à Discord le nom des membres affichés : cela dépasse parfois 3 s.
      await interaction.deferUpdate();
      await interaction.editReply(await render(interaction, Number(page), args));
    },
  };
}
