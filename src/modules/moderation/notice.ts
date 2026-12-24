import { EmbedBuilder, TimestampStyles, time, type GuildMember } from 'discord.js';

import { logger } from '../../core/logger';
import { SanctionType } from '../../generated/prisma/client';
import { Colors } from '../../lib/colors';

const TITLES: Partial<Record<SanctionType, string>> = {
  [SanctionType.WARN]: '⚠️ Tu as reçu un avertissement',
  [SanctionType.TIMEOUT]: '🔇 Tu es exclu temporairement',
  [SanctionType.KICK]: '👢 Tu as été expulsé',
  [SanctionType.BAN]: '🔨 Tu as été banni',
};

/** Le membre doit savoir ce qui se passe ensuite, même s'il n'a plus accès au serveur. */
const NEXT: Partial<Record<SanctionType, string>> = {
  [SanctionType.WARN]: 'Relis les règles du serveur pour éviter une sanction plus lourde.',
  [SanctionType.TIMEOUT]: 'Tu pourras de nouveau écrire et parler à la fin.',
  [SanctionType.KICK]: 'Tu peux revenir avec une nouvelle invitation.',
};
const HEAVY = new Set<SanctionType>([SanctionType.KICK, SanctionType.BAN]);

interface Notice {
  type: SanctionType;
  reason: string | null;
  expiresAt?: Date;
}

/**
 * Prévient le membre en message privé, puis lance la sanction. Dans cet ordre, car le bot
 * ne peut plus écrire à quelqu'un qui a quitté le serveur. Si la sanction échoue, le message
 * est retiré. Des messages privés fermés n'empêchent jamais la sanction.
 */
export async function sanctionWithNotice<T>(
  member: GuildMember | null,
  notice: Notice,
  sanction: () => Promise<T>,
): Promise<T> {
  const message = member && !member.user.bot ? await sendNotice(member, notice) : null;
  try {
    return await sanction();
  } catch (error) {
    await message?.delete().catch((deleteError: unknown) => {
      logger.warn({ err: deleteError }, 'Message privé de sanction non retiré');
    });
    throw error;
  }
}

async function sendNotice(member: GuildMember, { type, reason, expiresAt }: Notice) {
  const lines = [`**Serveur :** ${member.guild.name}`];
  if (reason) lines.push(`**Raison :** ${reason}`);
  if (expiresAt) lines.push(`**Fin :** ${time(expiresAt, TimestampStyles.ShortDateTime)}`);
  const next =
    type === SanctionType.BAN && expiresAt
      ? 'Tu pourras revenir à la fin, avec une nouvelle invitation.'
      : NEXT[type];
  if (next) lines.push('', next);
  try {
    return await member.send({
      embeds: [
        new EmbedBuilder()
          .setColor(HEAVY.has(type) ? Colors.danger : Colors.warning)
          .setTitle(TITLES[type] ?? '🛡️ Sanction')
          .setDescription(lines.join('\n')),
      ],
    });
  } catch (error) {
    logger.debug({ err: error }, 'Message privé de sanction refusé');
    return null;
  }
}
