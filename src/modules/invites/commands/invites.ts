import {
  EmbedBuilder,
  SlashCommandBuilder,
  escapeMarkdown,
  type ChatInputCommandInteraction,
  type Guild,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatNumber, plural, rankLabel } from '../../../lib/format';
import { memberLabels } from '../../../lib/members';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { RECENT_DAYS, countInvited, getInviterRank, getTopInviters } from '../arrival.service';
import { INVITES_MODULE, isTracking } from '../tracker';

const PAGE_SIZE = 10;

async function topPage(guild: Guild, viewerId: string, page: number) {
  const guildId = guild.id;
  const { total, pages, inviters } = await getTopInviters(guildId, PAGE_SIZE, page);
  if (total === 0) {
    throw new UserError(
      "Personne n'a encore fait venir de membre depuis le début du suivi. Crée une invitation et partage-la pour ouvrir le classement.",
      '💤',
    );
  }
  const label = await memberLabels(
    guild,
    inviters.map(({ inviterId }) => inviterId),
  );
  const guests = (count: number) =>
    `**${formatNumber(count)}** ${count < 2 ? 'invité' : 'invités'}`;
  const lines = inviters.map(
    ({ inviterId, count }, index) =>
      `${rankLabel(pages.skip + index)} ${label(inviterId)} · ${guests(count)}`,
  );
  if (!inviters.some(({ inviterId }) => inviterId === viewerId)) {
    const own = await getInviterRank(guildId, viewerId);
    if (own) {
      lines.push('', `📍 Ta place : **${formatNumber(own.rank)}** · ${guests(own.count)}`);
    }
  }
  const embed = new EmbedBuilder()
    .setColor(Colors.gold)
    .setTitle('🔗 Classement des invitations')
    .setDescription(lines.join('\n'));
  return pagedMessage(
    embed,
    pages,
    { module: INVITES_MODULE, id: 'top', viewerId },
    plural(total, 'membre classé', 'membres classés'),
  );
}

export const topPages = pageButton('top', ({ guild, user }, page) => topPage(guild, user.id, page));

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
    lines.push(
      '',
      target.id === user.id
        ? "Clique sur « Inviter » en haut du serveur pour partager un lien d'invitation."
        : "Personne n'est encore venu par ses invitations. Vois qui en fait venir avec `/invites top`.",
    );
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
      sub.setName('top').setDescription('Classe les membres qui ont fait venir le plus de monde'),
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
        ? await topPage(interaction.guild, user.id, 0)
        : await viewMessage(interaction),
    );
  },
};
