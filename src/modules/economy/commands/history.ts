import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  TimestampStyles,
  time,
  userMention,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { type TransactionType } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { formatCoins } from '../../../lib/format';
import { getTransactionHistory } from '../economy.service';

const LABELS: Record<TransactionType, string> = {
  EARN_MESSAGE: '💬 Message',
  EARN_DAILY: '🎁 Daily',
  EARN_WORK: '💼 Travail',
  SPEND_SHOP: '🛒 Achat',
  SELL_SHOP: '💸 Vente',
  TRANSFER_SEND: '📤 Envoi',
  TRANSFER_RECEIVE: '📥 Réception',
  GAMBLE_WIN: '🎰 Jeu gagné',
  GAMBLE_LOSE: '🎰 Jeu perdu',
  CRIME: '🕵️ Crime',
  ROB: '🦹 Vol',
  ADMIN: '⚙️ Administration',
};

export const history: Command = {
  data: new SlashCommandBuilder()
    .setName('history')
    .setDescription('Affiche tes 15 derniers mouvements de coins'),

  async execute(interaction) {
    const rows = await getTransactionHistory(interaction.user.id, interaction.guildId, 15);
    const lines = rows.map(({ type, amount, createdAt, recipientId }) => {
      const other = recipientId ? ` · ${userMention(recipientId)}` : '';
      const sign = amount > 0 ? '+' : '';
      return `${LABELS[type]} · **${sign}${formatCoins(amount)}**${other} · ${time(createdAt, TimestampStyles.RelativeTime)}`;
    });
    const embed = new EmbedBuilder()
      .setColor(Colors.gold)
      .setTitle('📜 Tes derniers mouvements')
      .setDescription(lines.join('\n') || 'Aucun mouvement.');
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};
