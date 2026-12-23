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
import type { Giveaway } from '../../generated/prisma/client';
import { Colors } from '../../lib/colors';

export const mentions = (userIds: string[]) => userIds.map((id) => userMention(id)).join(', ');

export function giveawayMessage(giveaway: Giveaway, count: number) {
  const ended = giveaway.drawnAt !== null;
  const lines = [
    ended
      ? `🏆 Gagnants : ${mentions(giveaway.winnerIds) || 'personne'}`
      : `⏰ Fin ${time(giveaway.endsAt, TimestampStyles.RelativeTime)}`,
    `👑 Organisé par ${userMention(giveaway.hostId)}`,
    `🎯 Nombre de gagnants : **${giveaway.winnerCount}**`,
    `👥 Participants : **${count}**`,
  ];
  if (giveaway.requiredRole) lines.push(`🎭 Rôle requis : ${roleMention(giveaway.requiredRole)}`);

  const embed = new EmbedBuilder()
    .setColor(ended ? Colors.warning : Colors.gold)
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
