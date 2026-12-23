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
export async function sanctionWithNotice(
  member: GuildMember | null,
  notice: Notice,
  sanction: () => Promise<unknown>,
): Promise<void> {
  const message = member && !member.user.bot ? await sendNotice(member, notice) : null;
  try {
    await sanction();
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
  try {
    return await member.send({
      embeds: [
        new EmbedBuilder()
          .setColor(Colors.warning)
          .setTitle(TITLES[type] ?? '🛡️ Sanction')
          .setDescription(lines.join('\n')),
      ],
    });
  } catch (error) {
    logger.debug({ err: error }, 'Message privé de sanction refusé');
    return null;
  }
}
