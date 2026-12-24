import {
  EmbedBuilder,
  PermissionFlagsBits,
  TimestampStyles,
  time,
  type GuildMember,
} from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { BurstLimiter } from '../../core/rate-limiter';
import { Colors } from '../../lib/colors';
import { isForbidden } from '../../lib/discord-errors';
import { DAY_MS, MINUTE_MS } from '../../lib/duration';
import { formatDuration, plural } from '../../lib/format';
import { missingPermissions } from '../../lib/permissions';
import { sendPrivate, takeBack } from '../../lib/private-message';
import { clearBlocked, reportBlocked } from '../logs/blocked';
import { sendLog } from '../logs/log.service';
import { RaidDetector } from './raid-detector';

export const raidDetector = new RaidDetector();

/** Par serveur : écrire à toute une vague de faux comptes ferait passer le bot pour un spammeur. */
const explanations = new BurstLimiter(5, MINUTE_MS);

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
    // Avant l'expulsion : le bot ne peut plus écrire à quelqu'un qui a quitté le serveur.
    const message =
      explanations.hit(guild.id) === 0
        ? await sendPrivate(member, tooRecentMessage(member, config.minAccountAgeDays))
        : null;
    const expelled = await expel(
      member,
      member.id,
      `Compte créé il y a moins de ${plural(config.minAccountAgeDays, 'jour')}`,
    );
    if (!expelled) await takeBack(message);
  }
}

/** Sans explication, un vrai nouveau venu croirait que son invitation ne marche pas. */
function tooRecentMessage({ guild, user }: GuildMember, days: number) {
  const date = new Date(user.createdTimestamp + days * DAY_MS);
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(Colors.danger)
        .setTitle('🔐 Ton compte Discord est trop récent')
        .setDescription(
          `**Serveur :** ${guild.name}\n\n` +
            `Pour se protéger des faux comptes, ce serveur demande un compte créé il y a au moins ${plural(days, 'jour')}. ` +
            `Reviens avec une invitation à partir du ${time(date, TimestampStyles.ShortDateTime)}.`,
        ),
    ],
  };
}

async function expel({ guild }: GuildMember, userId: string, reason: string): Promise<boolean> {
  const blocked = `expel:${guild.id}`;
  try {
    await guild.members.kick(userId, reason);
    clearBlocked(blocked);
    return true;
  } catch (error) {
    // Déjà parti, permission manquante ou panne : continuer avec le reste de la vague.
    logger.warn({ err: error, guildId: guild.id, userId }, 'Expulsion impossible');
    if (isForbidden(error)) {
      // Sans attendre : pendant un raid, le journal retarderait les expulsions suivantes.
      const why = guild.members.me?.permissions.has(PermissionFlagsBits.KickMembers)
        ? 'Discord me le refuse. Vérifie la place de mon rôle dans Paramètres du serveur > Rôles.'
        : missingPermissions(['KickMembers'], 'serveur');
      void reportBlocked(guild, blocked, {
        title: 'Protection en panne',
        reason: `Je ne peux pas expulser les nouveaux comptes suspects : ils restent sur le serveur. ${why}\nVérifie les dernières arrivées à la main.`,
      });
    }
    return false;
  }
}
