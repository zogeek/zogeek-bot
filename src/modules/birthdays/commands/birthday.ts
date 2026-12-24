import { EmbedBuilder, MessageFlags, SlashCommandBuilder, type Guild } from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { plural } from '../../../lib/format';
import { memberLabels } from '../../../lib/members';
import { pageButton, pagedMessage, paginate } from '../../../lib/pagination';
import { forgetBirthday, getUpcoming, saveBirthday } from '../birthday.service';
import { MONTHS, formatDate, isRealDate } from '../calendar';
import { BIRTHDAYS_MODULE } from '../celebrate';

const PAGE_SIZE = 15;

const countdown = (days: number) =>
  days === 0 ? "**aujourd'hui** 🎉" : days === 1 ? 'demain' : `dans ${plural(days, 'jour')}`;

async function upcomingPage(guild: Guild, viewerId: string, page: number) {
  const all = await getUpcoming(guild.id);
  const pages = paginate(all.length, PAGE_SIZE, page);
  const shown = all.slice(pages.skip, pages.skip + PAGE_SIZE);
  const label = await memberLabels(
    guild,
    shown.map(({ userId }) => userId),
  );
  const lines = shown.map(
    ({ userId, days, ...date }) => `🎂 ${label(userId)} · ${formatDate(date)} · ${countdown(days)}`,
  );
  const embed = new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle('🎂 Prochains anniversaires')
    .setDescription(
      lines.join('\n') || 'Aucun pour le moment. Ajoute le tien avec `/birthday set`.',
    );
  return pagedMessage(
    embed,
    pages,
    { module: BIRTHDAYS_MODULE, id: 'next', viewerId },
    all.length > 0 ? plural(all.length, 'anniversaire') : undefined,
  );
}

export const birthdayPages = pageButton('next', ({ guild, user }, page) =>
  upcomingPage(guild, user.id, page),
);

async function setDate(guildId: string, userId: string, day: number, month: number) {
  const { config } = await getGuildSettings(guildId);
  if (!config.birthdayChannel) {
    throw new UserError(
      "Les anniversaires ne sont pas encore fêtés sur ce serveur. L'équipe peut choisir leur salon avec `/birthdays settings`.",
    );
  }
  const date = { day, month };
  if (!isRealDate(date)) {
    throw new UserError(`Le ${formatDate(date)} n'existe pas. Vérifie le jour et le mois.`);
  }
  const { skipped } = await saveBirthday(guildId, userId, date);
  return (
    `🎂 C'est noté : ton anniversaire est le **${formatDate(date)}**. Tout le serveur peut voir cette date.` +
    (skipped
      ? "\nℹ️ Tu as déjà été fêté il y a moins d'un an : la prochaine fête attendra l'année suivante."
      : '')
  );
}

export const birthday: Command = {
  data: new SlashCommandBuilder()
    .setName('birthday')
    .setDescription('Fais fêter ton anniversaire et regarde les prochains')
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription("Donne la date de ton anniversaire, sans l'année")
        .addIntegerOption((option) =>
          option
            .setName('day')
            .setDescription('Jour du mois')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(31),
        )
        .addIntegerOption((option) =>
          option
            .setName('month')
            .setDescription('Mois, à choisir dans la liste')
            .setRequired(true)
            .addChoices(MONTHS.map((name, index) => ({ name, value: index + 1 }))),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('remove').setDescription('Efface la date de ton anniversaire'),
    )
    .addSubcommand((sub) =>
      sub.setName('next').setDescription('Affiche les prochains anniversaires du serveur'),
    ),

  async execute(interaction) {
    const { guild, guildId, options, user } = interaction;
    const subcommand = options.getSubcommand();
    if (subcommand === 'next') {
      await interaction.reply(await upcomingPage(guild, user.id, 0));
      return;
    }
    let content: string;
    if (subcommand === 'set') {
      const [day, month] = [options.getInteger('day', true), options.getInteger('month', true)];
      content = await setDate(guildId, user.id, day, month);
    } else {
      if (!(await forgetBirthday(guildId, user.id))) {
        throw new UserError("Tu n'as pas donné de date. Ajoute-la avec `/birthday set`.");
      }
      content = '🗑️ Ta date est effacée. Ton anniversaire ne sera plus annoncé.';
    }
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  },
};
