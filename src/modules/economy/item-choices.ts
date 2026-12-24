import type { AutocompleteInteraction } from 'discord.js';

import type { Item } from '../../generated/prisma/client';
import { formatCoins } from '../../lib/format';

/**
 * Propose les objets dont le nom contient la recherche, avec leur prix s'il est utile au choix.
 * La valeur est l'ID de l'objet.
 */
export async function respondWithItems(
  interaction: AutocompleteInteraction<'cached'>,
  items: Item[],
  price?: (item: Item) => number,
): Promise<void> {
  const search = interaction.options.getFocused().toLowerCase();
  await interaction.respond(
    items
      .filter((item) => item.name.toLowerCase().includes(search))
      .slice(0, 25)
      .map((item) => ({
        name: price ? `${item.name} · ${formatCoins(price(item))}` : item.name,
        value: item.id,
      })),
  );
}

export const itemLabel = (item: Item) => `${item.emoji ?? '📦'} **${item.name}**`;
