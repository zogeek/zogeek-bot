import { DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';
import { z } from 'zod';

import { defineTask } from '../../core/module';

export const unbanKey = (guildId: string, userId: string) => `${guildId}:${userId}`;

/** Fin d'un bannissement temporaire. */
export const unbanTask = defineTask({
  type: 'moderation.unban',
  schema: z.object({ userId: z.string() }),
  async run({ userId }, { client, guildId }) {
    if (!guildId) throw new Error('Débannissement sans serveur');
    const guild = await client.guilds.fetch(guildId);
    try {
      await guild.bans.remove(userId, 'Fin du bannissement temporaire');
    } catch (error) {
      // Déjà débanni, à la main ou par une exécution précédente.
      if (!isUnknownBan(error)) throw error;
    }
  },
});

export function isUnknownBan(error: unknown): boolean {
  return error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownBan;
}
