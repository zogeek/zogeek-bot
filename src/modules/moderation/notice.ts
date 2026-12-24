import { EmbedBuilder, TimestampStyles, time, type GuildMember } from 'discord.js';

import { SanctionType } from '../../generated/prisma/client';
import { Colors } from '../../lib/colors';
import { sendPrivate, takeBack } from '../../lib/private-message';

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

/** À ajouter à la réponse du modérateur, qui croirait sinon que le membre a lu la raison. */
const UNREACHABLE =
  "\nℹ️ Je n'ai pas pu prévenir ce membre en message privé : il les a sans doute fermés.";

/**
 * Prévient le membre en message privé, puis lance la sanction. Dans cet ordre, car le bot
 * ne peut plus écrire à quelqu'un qui a quitté le serveur. Si la sanction échoue, le message
 * est retiré. Des messages privés fermés n'empêchent jamais la sanction : `note` le signale
 * alors au modérateur, et reste vide sinon.
 */
export async function sanctionWithNotice<T>(
  member: GuildMember | null,
  notice: Notice,
  sanction: () => Promise<T>,
): Promise<{ result: T; note: string }> {
  const human = member && !member.user.bot ? member : null;
  const message = human && (await sendNotice(human, notice));
  try {
    return { result: await sanction(), note: human && !message ? UNREACHABLE : '' };
  } catch (error) {
    await takeBack(message);
    throw error;
  }
}

function sendNotice(member: GuildMember, { type, reason, expiresAt }: Notice) {
  const lines = [`**Serveur :** ${member.guild.name}`];
  if (reason) lines.push(`**Raison :** ${reason}`);
  if (expiresAt) lines.push(`**Fin :** ${time(expiresAt, TimestampStyles.ShortDateTime)}`);
  const next =
    type === SanctionType.BAN && expiresAt
      ? 'Tu pourras revenir à la fin, avec une nouvelle invitation.'
      : NEXT[type];
  if (next) lines.push('', next);
  return sendPrivate(member, {
    embeds: [
      new EmbedBuilder()
        .setColor(HEAVY.has(type) ? Colors.danger : Colors.warning)
        .setTitle(TITLES[type] ?? '🛡️ Sanction')
        .setDescription(lines.join('\n')),
    ],
  });
}

/** Le membre avait été prévenu en privé de la sanction : lui dire aussi qu'elle ne tient plus. */
export async function noticeLifted(member: GuildMember, text: string): Promise<void> {
  if (member.user.bot) return;
  await sendPrivate(member, `${text}\n**Serveur :** ${member.guild.name}`);
}
