import { DiscordAPIError, EmbedBuilder, RESTJSONErrorCodes, type Guild } from 'discord.js';
import { z } from 'zod';

import { defineTask } from '../../core/module';
import { Colors } from '../../lib/colors';
import { isForbidden } from '../../lib/discord-errors';
import { describeMember } from '../../lib/members';
import { sendLog } from '../logs/log.service';

export const unbanKey = (guildId: string, userId: string) => `${guildId}:${userId}`;

/** Fins refusées par Discord et déjà signalées : l'équipe n'a pas besoin d'un message par essai. */
const reported = new Set<string>();

/** Personne n'a lancé de commande : sans ce message, le membre resterait banni en silence. */
async function reportStuck(guild: Guild, userId: string): Promise<void> {
  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(Colors.danger)
      .setTitle('⚠️ Bannissement temporaire non levé')
      .setDescription(
        `**Cible :** ${await describeMember(guild.client, userId)} (\`${userId}\`)\n` +
          "Le bannissement est terminé, mais Discord refuse que je le lève. Vérifie que j'ai la permission **Bannir des membres**. Je réessaie pendant 4 heures au plus ; ensuite, utilise `/unban`.",
      ),
  );
}

/** Fin d'un bannissement temporaire. */
export const unbanTask = defineTask({
  type: 'moderation.unban',
  schema: z.object({ userId: z.string() }),
  async run({ userId }, { client, guildId, attempt }) {
    if (!guildId) throw new Error('Débannissement sans serveur');
    const guild = await client.guilds.fetch(guildId);
    const key = unbanKey(guildId, userId);
    try {
      await guild.bans.remove(userId, 'Fin du bannissement temporaire');
    } catch (error) {
      // Déjà débanni, à la main ou par une exécution précédente.
      if (!isUnknownBan(error)) {
        // Pas seulement au premier essai : il a pu tomber pendant une panne de Discord.
        if (isForbidden(error) && (attempt === 1 || !reported.has(key))) {
          reported.add(key);
          await reportStuck(guild, userId);
        }
        throw error;
      }
    }
    reported.delete(key);
  },
});

export function isUnknownBan(error: unknown): boolean {
  return error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownBan;
}
