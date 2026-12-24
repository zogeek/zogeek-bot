import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  time,
  type SlashCommandStringOption,
} from 'discord.js';

import { customId } from '../../../core/custom-id';
import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatDateTime, plural, truncate } from '../../../lib/format';
import { memberLabels } from '../../../lib/members';
import { matches } from '../../../lib/search';
import { createBackup, deleteBackup, getBackups, getSnapshot } from '../backup.service';
import { assertCanRestoreAccess, findMissing } from '../snapshot';

const backupOption = (option: SlashCommandStringOption) =>
  option
    .setName('backup')
    .setDescription('La sauvegarde, à choisir dans la liste')
    .setRequired(true)
    .setAutocomplete(true);

export const backup: Command = {
  data: new SlashCommandBuilder()
    .setName('backup')
    .setDescription('Sauvegarde les rôles et les salons du serveur, et recrée ceux qui manquent')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub.setName('create').setDescription('Sauvegarde les rôles et les salons maintenant'),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Affiche les sauvegardes manuelles et automatiques'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('restore')
        .setDescription('Recrée les rôles et les salons manquants, sans rien supprimer')
        .addStringOption(backupOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Supprime une sauvegarde, sans toucher au serveur')
        .addStringOption(backupOption),
    ),
  botPermissions: [PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels],

  async execute(interaction) {
    const { guild, guildId, options, user } = interaction;
    const subcommand = options.getSubcommand();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (subcommand === 'create') {
      const { roles, channels } = await createBackup(guild, user.id);
      await interaction.editReply(
        `✅ Sauvegardé : ${plural(roles, 'rôle')} et ${plural(channels, 'salon')}. Pour recréer ce qui manque un jour : \`/backup restore\`.`,
      );
      return;
    }
    if (subcommand === 'list') {
      const backups = await getBackups(guildId);
      const label = await memberLabels(
        guild,
        backups.flatMap(({ createdBy }) => createdBy ?? []),
      );
      const lines = backups.map(
        ({ createdAt, automatic, createdBy }) =>
          `${time(createdAt, TimestampStyles.ShortDateTime)} · ${automatic || !createdBy ? '🤖 automatique' : `👤 ${label(createdBy)}`}`,
      );
      const embed = new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle('💾 Sauvegardes')
        .setDescription(
          lines.join('\n') || 'Aucune pour le moment. Crée la première avec `/backup create`.',
        );
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    const id = options.getString('backup', true);
    if (subcommand === 'delete') {
      await deleteBackup(guildId, id);
      await interaction.editReply('✅ Sauvegarde supprimée.');
      return;
    }

    const { roles, channels } = findMissing(guild, await getSnapshot(guildId, id));
    if (roles.length + channels.length === 0) {
      throw new UserError('Rien à restaurer : tous les rôles et salons sont là.', '✅');
    }
    assertCanRestoreAccess(guild, channels);
    const names = [...roles.map((role) => `@${role.name}`), ...channels.map((c) => `#${c.name}`)];
    const confirm = new ButtonBuilder()
      .setCustomId(customId('backups', 'restore', id))
      .setLabel('Restaurer')
      .setEmoji('♻️')
      .setStyle(ButtonStyle.Danger);
    await interaction.editReply({
      content:
        `♻️ À recréer : **${plural(roles.length, 'rôle')}** et **${plural(channels.length, 'salon')}**.\n` +
        `${truncate(names.join(', '), 1500)}\n\n` +
        'Rien ne sera supprimé. Les anciens messages ne reviendront pas.\nClique sur le bouton pour confirmer.',
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(confirm)],
      allowedMentions: { parse: [] },
    });
  },

  async autocomplete(interaction) {
    const backups = await getBackups(interaction.guildId);
    const search = interaction.options.getFocused();
    await interaction.respond(
      backups
        .map(({ id, createdAt, automatic }) => ({
          name: `${formatDateTime(createdAt)}${automatic ? ' (automatique)' : ''}`,
          value: id,
        }))
        .filter(({ name }) => matches(name, search))
        .slice(0, 25),
    );
  },
};
