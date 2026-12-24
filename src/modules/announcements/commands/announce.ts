import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  TimestampStyles,
  time,
  type Guild,
  type SlashCommandChannelOption,
  type SlashCommandStringOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { type AnnouncementRepeat, type Announcement } from '../../../generated/prisma/client';
import { sendProblem } from '../../../lib/channels';
import { Colors } from '../../../lib/colors';
import { formatDelay, noMaskedLinks, truncate } from '../../../lib/format';
import { memberLabels } from '../../../lib/members';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { matches } from '../../../lib/search';
import { channelSetting, problemFields } from '../../../lib/settings';
import {
  MAX_ANNOUNCEMENTS,
  deleteAnnouncement,
  getAnnouncement,
  getAnnouncements,
  listAnnouncements,
  reschedule,
} from '../announcement.service';
import {
  ANNOUNCER,
  assertAnnouncer,
  assertMayPublish,
  createForm,
  editForm,
  summary,
} from '../form';
import { assertCanAnnounce, mentionProblem, mentionText } from '../mention';
import { ANNOUNCEMENTS_MODULE } from '../publish';
import { REPEATS, firstRun, readDate, readTime } from '../schedule';

const PAGE_SIZE = 5;
const CHANNEL_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement] as const;

const announcementOption = (option: SlashCommandStringOption) =>
  option
    .setName('announcement')
    .setDescription("L'annonce, à choisir dans la liste")
    .setRequired(true)
    .setAutocomplete(true);
const channelOption = (option: SlashCommandChannelOption) =>
  option
    .setName('channel')
    .setDescription("Où publier l'annonce")
    .addChannelTypes(...CHANNEL_TYPES);
const timeOption = (option: SlashCommandStringOption) =>
  option.setName('time').setDescription('Heure de Paris. Exemples : 18:30, 18h').setMaxLength(10);
const dateOption = (option: SlashCommandStringOption) =>
  option
    .setName('date')
    .setDescription('Jour de la prochaine publication. Exemples : 25/12, 25/12/2027')
    .setMaxLength(14);
const repeatOption = (option: SlashCommandStringOption) =>
  option
    .setName('repeat')
    .setDescription('Répétition, à partir de ce jour')
    .addChoices(Object.entries(REPEATS).map(([value, name]) => ({ name, value })));

function describe(guild: Guild, row: Announcement, label: (userId: string) => string): string {
  const { channelId, roleId, nextRunAt, repeat, problem, createdBy, content } = row;
  const channel = guild.channels.cache.get(channelId);
  const closed = channel ? sendProblem(channel) : null;
  const silent = channel && mentionProblem(channel, roleId);
  const when = nextRunAt
    ? `🗓️ ${time(nextRunAt, TimestampStyles.LongDateTime)} (${time(nextRunAt, TimestampStyles.RelativeTime)})`
    : '⏸️ **Arrêtée.** Redonne-lui une date avec `/announce schedule`.';
  return [
    when,
    `🔁 ${REPEATS[repeat]}`,
    `📍 ${channelSetting(guild, channelId, '', () => closed && 'Je ne peux pas y écrire.')}`,
    roleId && `🔔 ${mentionText(guild.id, roleId)}`,
    silent && `⚠️ ${silent}`,
    // Un salon fermé est expliqué une seule fois, sous la liste.
    problem &&
      `⚠️ Dernière publication manquée${problem === closed ? '.' : ` : ${truncate(problem, 300)}`}`,
    `👤 ${label(createdBy)}`,
    `> ${noMaskedLinks(truncate(content.replace(/\s+/g, ' '), 150))}`,
  ]
    .filter(Boolean)
    .join('\n');
}

async function listPage(guild: Guild, viewerId: string, page: number) {
  const { total, pages, rows } = await listAnnouncements(guild.id, PAGE_SIZE, page);
  const label = await memberLabels(
    guild,
    rows.map(({ createdBy }) => createdBy),
  );
  const channels = new Set(rows.map(({ channelId }) => guild.channels.cache.get(channelId)));
  const problems = [...channels].flatMap((channel) => (channel && sendProblem(channel)) ?? []);
  const embed = new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle('📣 Annonces programmées')
    .setDescription(
      rows.map((row) => describe(guild, row, label)).join('\n\n') ||
        'Aucune pour le moment. Prépares-en une avec `/announce create`.',
    )
    .addFields(problemFields('⚠️ Salons fermés', problems));
  return pagedMessage(
    embed,
    pages,
    { module: ANNOUNCEMENTS_MODULE, id: 'list', viewerId },
    total > 0 ? `${total} sur ${MAX_ANNOUNCEMENTS}` : undefined,
  );
}

/** Une annonce à venir est encore secrète : la permission a pu être retirée depuis. */
export const announcementPages = pageButton('list', ({ guild, member, user }, page) => {
  assertAnnouncer(member);
  return listPage(guild, user.id, page);
});

export const announce: Command = {
  data: new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Programme des annonces, une fois ou répétées')
    .setDefaultMemberPermissions(ANNOUNCER)
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Choisit le moment, puis ouvre un formulaire pour le texte')
        .addChannelOption((option) => channelOption(option).setRequired(true))
        .addStringOption((option) => timeOption(option).setRequired(true))
        .addStringOption(dateOption)
        .addStringOption(repeatOption)
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle à notifier (aucun par défaut)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('edit')
        .setDescription("Modifie le texte d'une annonce")
        .addStringOption(announcementOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('schedule')
        .setDescription("Change la date, l'heure, la répétition ou le salon d'une annonce")
        .addStringOption(announcementOption)
        .addStringOption(timeOption)
        .addStringOption(dateOption)
        .addStringOption(repeatOption)
        .addChannelOption(channelOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Supprime une annonce et ses répétitions')
        .addStringOption(announcementOption),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Affiche les annonces prévues et celles arrêtées'),
    ),

  async execute(interaction) {
    const { guild, guildId, member, options, user } = interaction;
    const subcommand = options.getSubcommand();
    const timeText = options.getString('time');
    const dateText = options.getString('date');
    const repeat = options.getString('repeat') as AnnouncementRepeat | null;
    const channel = options.getChannel('channel', subcommand === 'create', [...CHANNEL_TYPES]);

    if (subcommand === 'create' && channel) {
      const roleId = options.getRole('role')?.id ?? null;
      assertCanAnnounce(member, channel, roleId);
      const minute = readTime(timeText ?? '');
      const runAt = firstRun(minute, dateText ? readDate(dateText) : null);
      await interaction.showModal(
        createForm({ channelId: channel.id, roleId, repeat: repeat ?? 'ONCE', runAt, minute }),
      );
      return;
    }
    if (subcommand === 'list') {
      await interaction.reply({
        ...(await listPage(guild, user.id, 0)),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const row = await getAnnouncement(guildId, options.getString('announcement', true));
    let content: string;
    if (subcommand === 'edit') {
      await assertMayPublish(member, row);
      await interaction.showModal(editForm(row));
      return;
    } else if (subcommand === 'schedule') {
      if (!timeText && !dateText && !repeat && !channel) {
        throw new UserError(
          'Il manque ce que tu veux changer. Ajoute `time`, `date`, `repeat` ou `channel`.',
        );
      }
      await assertMayPublish(member, { ...row, channelId: channel?.id ?? row.channelId });
      const updated = await reschedule(guildId, row.id, {
        minute: timeText ? readTime(timeText) : undefined,
        date: dateText ? readDate(dateText) : undefined,
        repeat: repeat ?? undefined,
        channelId: channel?.id,
        changedBy: user.id,
      });
      content = `✅ Annonce prévue ${summary(updated)}`;
    } else {
      await deleteAnnouncement(guildId, row.id);
      content = '🗑️ Annonce supprimée. Elle ne sera plus publiée.';
    }
    await interaction.reply({
      content,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  },

  async autocomplete(interaction) {
    const search = interaction.options.getFocused();
    const rows = await getAnnouncements(interaction.guildId);
    await interaction.respond(
      rows
        .filter(({ content }) => matches(content, search))
        .map(({ id, nextRunAt, content }) => ({
          // La date distingue deux annonces au même texte.
          name: truncate(
            `${nextRunAt ? formatDelay(nextRunAt) : 'arrêtée'} · ${content.replace(/\s+/g, ' ')}`,
            100,
          ),
          value: id,
        }))
        .slice(0, 25),
    );
  },
};
