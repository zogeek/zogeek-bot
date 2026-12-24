import { EmbedBuilder, type Guild } from 'discord.js';

import { logger } from '../../core/logger';
import { Colors } from '../../lib/colors';
import { getLogChannel, sendLog } from './log.service';

/** Blocages déjà signalés : l'équipe n'a pas besoin d'un message à chaque essai. */
const reported = new Set<string>();

/**
 * Dit une fois dans le journal qu'une action automatique est bloquée. Personne n'a lancé de
 * commande : sans ce message, elle s'arrêterait en silence. `key` identifie le blocage, à effacer
 * avec `clearBlocked` quand l'action marche de nouveau. Ne lève jamais d'erreur.
 */
export async function reportBlocked(
  guild: Guild,
  key: string,
  { title, reason }: { title: string; reason: string },
): Promise<void> {
  if (reported.has(key)) return;
  // Avant tout `await` : plusieurs membres peuvent arriver en même temps.
  reported.add(key);
  try {
    if (await getLogChannel(guild)) {
      await sendLog(
        guild,
        new EmbedBuilder().setColor(Colors.danger).setTitle(`⚠️ ${title}`).setDescription(reason),
      );
      return;
    }
  } catch (error) {
    logger.warn({ err: error, guildId: guild.id, key }, 'Blocage non signalé');
  }
  // Personne ne l'a lu : le redire une fois le journal réglé.
  reported.delete(key);
}

export function clearBlocked(key: string): void {
  reported.delete(key);
}
