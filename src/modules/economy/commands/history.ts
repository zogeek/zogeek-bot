import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  TimestampStyles,
  time,
  type Guild,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { type TransactionType } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { formatCoins, plural } from '../../../lib/format';
import { memberLabels } from '../../../lib/members';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { getTransactionHistory } from '../economy.service';
import { itemLabel } from '../item-choices';

const LABELS: Record<TransactionType, string> = {
  EARN_MESSAGE: '💬 Message',
  EARN_DAILY: '🎁 Récompense du jour',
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

/** Jeu enregistré avec le pari (voir `settleBet`). */
const GAMES: Record<string, string> = { slots: 'machine à sous', coinflip: 'pile ou face' };

async function historyPage(guild: Guild, userId: string, page: number) {
  const { rows, pages, total } = await getTransactionHistory(userId, guild.id, { page });
  const label = await memberLabels(
    guild,
    rows.flatMap(({ recipientId }) => recipientId ?? []),
  );
  const lines = rows.map(({ type, amount, createdAt, recipientId, item, description }) => {
    const other = recipientId ? ` · ${label(recipientId)}` : '';
    const detail = item ? itemLabel(item) : GAMES[description ?? ''];
    const what = detail ? ` · ${detail}` : '';
    const sign = amount > 0 ? '+' : '';
    return `**${sign}${formatCoins(amount)}** · ${LABELS[type]}${what}${other} · ${time(createdAt, TimestampStyles.RelativeTime)}`;
  });
  const embed = new EmbedBuilder()
    .setColor(Colors.gold)
    .setTitle('📜 Tes mouvements de coins')
    .setDescription(
      lines.join('\n') || 'Aucun mouvement pour le moment. Gagne tes premiers coins avec `/daily`.',
    );
  const summary = total > 0 ? plural(total, 'mouvement') : undefined;
  return pagedMessage(
    embed,
    pages,
    { module: 'economy', id: 'history', viewerId: userId },
    summary,
  );
}

export const historyPages = pageButton('history', ({ guild, user }, page) =>
  historyPage(guild, user.id, page),
);

export const history: Command = {
  data: new SlashCommandBuilder()
    .setName('history')
    .setDescription('Affiche tes gains et tes dépenses de coins, du plus récent au plus ancien'),

  async execute(interaction) {
    await interaction.reply({
      ...(await historyPage(interaction.guild, interaction.user.id, 0)),
      flags: MessageFlags.Ephemeral,
    });
  },
};
