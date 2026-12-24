import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  TimestampStyles,
  roleMention,
  time,
  userMention,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { prisma } from '../../database/client';
import type { Giveaway } from '../../generated/prisma/client';
import { Colors } from '../../lib/colors';
import { LatestRunner } from '../../lib/latest-runner';
import { countEntries } from './giveaway.service';

export const mentions = (userIds: string[]) => userIds.map((id) => userMention(id)).join(', ');

export function giveawayMessage(giveaway: Giveaway, count: number) {
  const ended = giveaway.drawnAt !== null;
  const lines = [
    ended
      ? `🏆 ${giveaway.winnerIds.length > 1 ? 'Gagnants' : 'Gagnant'} : ${mentions(giveaway.winnerIds) || 'personne'}`
      : `⏰ Fin ${time(giveaway.endsAt, TimestampStyles.RelativeTime)} (${time(giveaway.endsAt, TimestampStyles.ShortDateTime)})`,
    `👑 Organisé par ${userMention(giveaway.hostId)}`,
    `🎯 Nombre de gagnants : **${giveaway.winnerCount}**`,
    `👥 Participants : **${count}**`,
  ];
  if (giveaway.requiredRole) lines.push(`🎭 Rôle requis : ${roleMention(giveaway.requiredRole)}`);

  if (!ended) lines.push('', 'Clique sur le bouton pour participer. Un second clic te retire.');

  const embed = new EmbedBuilder()
    .setColor(ended ? Colors.neutral : Colors.gold)
    .setTitle(`🎉 ${giveaway.prize}`)
    .setDescription(lines.join('\n'));
  const button = new ButtonBuilder()
    .setCustomId(customId('giveaways', 'join', giveaway.id))
    .setLabel(ended ? 'Terminé' : 'Participer')
    .setEmoji('🎉')
    .setStyle(ButtonStyle.Primary)
    .setDisabled(ended);
  return {
    embeds: [embed],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
  };
}

const refreshes = new LatestRunner();

/**
 * Remet le message à jour depuis la base, une mise à jour à la fois : sinon, celle d'un clic
 * arrivée en retard afficherait un vieux total, ou rouvrirait un giveaway terminé.
 */
export function refreshGiveaway(
  id: string,
  edit: (message: ReturnType<typeof giveawayMessage>) => Promise<unknown>,
): Promise<void> {
  return refreshes.run(id, async () => {
    const giveaway = await prisma.giveaway.findUnique({ where: { id } });
    if (giveaway) await edit(giveawayMessage(giveaway, await countEntries(id)));
  });
}
