import {
  EmbedBuilder,
  SlashCommandBuilder,
  escapeMarkdown,
  userMention,
  type ChatInputCommandInteraction,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatNumber, plural, rankLabel } from '../../../lib/format';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { RECENT_DAYS, countInvited, getTopInviters } from '../arrival.service';
import { INVITES_MODULE, isTracking } from '../tracker';

const PAGE_SIZE = 10;

async function topPage(guildId: string, viewerId: string, page: number) {
  const { total, pages, inviters } = await getTopInviters(guildId, PAGE_SIZE, page);
  if (total === 0) {
    throw new UserError(
      "Personne n'a encore fait venir de membre depuis le début du suivi. Crée une invitation et partage-la pour ouvrir le classement.",
      '💤',
    );
  }
  const embed = new EmbedBuilder()
    .setColor(Colors.gold)
    .setTitle('🔗 Classement des invitations')
    .setDescription(
      inviters
        .map(
          ({ inviterId, count }, index) =>
            `${rankLabel(pages.skip + index)} ${userMention(inviterId)} · **${formatNumber(count)}** ${count < 2 ? 'invité' : 'invités'}`,
        )
        .join('\n'),
    );
  return pagedMessage(
    embed,
    pages,
    { module: INVITES_MODULE, id: 'top', viewerId },
    plural(total, 'membre classé', 'membres classés'),
  );
}

export const topPages = pageButton('top', ({ guildId, user }, page) =>
  topPage(guildId, user.id, page),
);

async function viewMessage({ guildId, options, user }: ChatInputCommandInteraction<'cached'>) {
  const target = options.getUser('user') ?? user;
  const { present, recent, left } = await countInvited(guildId, target.id);
  const lines = [`✅ **${formatNumber(present)}** ${present < 2 ? 'présent' : 'présents'}`];
  if (recent > 0) {
    lines.push(
      `🐣 ${plural(recent, 'compte trop récent', 'comptes trop récents')}, créés moins de ${RECENT_DAYS} jours avant d'arriver : non comptés`,
    );
  }
  if (left > 0) lines.push(`🚪 ${plural(left, 'reparti', 'repartis')}`);
  if (present + recent + left === 0) {
    lines.push('', "Clique sur « Inviter » en haut du serveur pour partager un lien d'invitation.");
  }
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle(`🔗 Membres invités par ${escapeMarkdown(target.username)}`)
        .setDescription(lines.join('\n')),
    ],
  };
}

export const invites: Command = {
  data: new SlashCommandBuilder()
    .setName('invites')
    .setDescription('Montre qui fait venir des membres sur le serveur')
    .addSubcommand((sub) =>
      sub
        .setName('view')
        .setDescription('Compte les membres venus par tes invitations')
        .addUserOption((option) =>
          option.setName('user').setDescription('Le membre à regarder (toi par défaut)'),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('top').setDescription('Classe les membres qui en ont fait venir le plus'),
    ),

  async execute(interaction) {
    const { guildId, options, user } = interaction;
    if (!(await isTracking(guildId))) {
      throw new UserError(
        "Le suivi des invitations n'est pas activé ici. Demande à l'équipe de lancer `/invitetracker enable`.",
      );
    }
    await interaction.reply(
      options.getSubcommand() === 'top'
        ? await topPage(guildId, user.id, 0)
        : await viewMessage(interaction),
    );
  },
};
