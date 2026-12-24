import { EmbedBuilder, type GuildMember } from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { Colors } from '../../lib/colors';
import { DAY_MS } from '../../lib/duration';
import { formatDuration, plural } from '../../lib/format';
import { sendLog } from '../logs/log.service';
import { RaidDetector } from './raid-detector';

export const raidDetector = new RaidDetector();

/** Expulse les comptes trop récents et les vagues d'arrivées, selon les réglages du serveur. */
export async function guardJoin(member: GuildMember): Promise<void> {
  // Un bot est toujours ajouté par un administrateur.
  if (member.user.bot) return;
  const { guild } = member;
  const { config } = await getGuildSettings(guild.id);

  if (config.raidJoins > 0) {
    const { started, kick } = raidDetector.join(guild.id, member.id, {
      joins: config.raidJoins,
      seconds: config.raidSeconds,
    });
    // Pendant un raid, le journal peut attendre une limite de débit : ne pas retarder l'expulsion.
    const alert =
      started &&
      sendLog(
        guild,
        new EmbedBuilder()
          .setColor(Colors.danger)
          .setTitle('🚨 Raid détecté')
          .setDescription(
            `${kick.length} arrivées en moins de ${formatDuration(config.raidSeconds * 1000)}. ` +
              'Les nouveaux membres sont expulsés tant que la vague continue. ' +
              'Fausse alerte : `/security calm`.',
          ),
      );
    for (const userId of kick) await expel(member, userId, 'Protection anti-raid');
    await alert;
    if (kick.length > 0) return;
  }

  const ageDays = (Date.now() - member.user.createdTimestamp) / DAY_MS;
  if (ageDays < config.minAccountAgeDays) {
    await expel(
      member,
      member.id,
      `Compte créé il y a moins de ${plural(config.minAccountAgeDays, 'jour')}`,
    );
  }
}

async function expel({ guild }: GuildMember, userId: string, reason: string): Promise<void> {
  try {
    await guild.members.kick(userId, reason);
  } catch (error) {
    // Déjà parti, permission manquante ou panne : continuer avec le reste de la vague.
    logger.warn({ err: error, guildId: guild.id, userId }, 'Expulsion impossible');
  }
}
