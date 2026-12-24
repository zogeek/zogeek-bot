import { escapeMarkdown, type AutocompleteInteraction } from 'discord.js';

import type { Item } from '../../generated/prisma/client';
import { matches } from '../../lib/search';

interface Choice {
  item: Item;
  /** Ce qui aide à choisir : prix, quantité possédée. */
  detail?: string;
}

/** Propose les objets dont le nom contient la recherche. La valeur est l'ID de l'objet. */
export async function respondWithItems(
  interaction: AutocompleteInteraction<'cached'>,
  choices: Choice[],
): Promise<void> {
  const search = interaction.options.getFocused();
  await interaction.respond(
    choices
      .filter(({ item }) => matches(item.name, search))
      .slice(0, 25)
      .map(({ item, detail }) => ({
        name: detail ? `${item.name} · ${detail}` : item.name,
        value: item.id,
      })),
  );
}

export const itemLabel = (item: Item) => `${item.emoji ?? '📦'} **${escapeMarkdown(item.name)}**`;
