import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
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
import { createBackup, deleteBackup, getBackups, getSnapshot } from '../backup.service';
import { assertCanRestoreAccess, findMissing } from '../snapshot';

const backupOption = (option: SlashCommandStringOption) =>
  option
    .setName('backup')
    .setDescription('La sauvegarde concernée')
    .setRequired(true)
    .setAutocomplete(true);

export const backup: Command = {
  data: new SlashCommandBuilder()
    .setName('backup')
    .setDescription('Sauvegarde et restaure les rôles et les salons')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      sub.setName('create').setDescription('Sauvegarde les rôles et les salons maintenant'),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Affiche les sauvegardes'))
    .addSubcommand((sub) =>
      sub
        .setName('restore')
        .setDescription('Recrée les rôles et les salons manquants, sans rien supprimer')
        .addStringOption(backupOption),
    )
    .addSubcommand((sub) =>
      sub.setName('delete').setDescription('Supprime une sauvegarde').addStringOption(backupOption),
    ),
  botPermissions: [PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels],

  async execute(interaction) {
    const { guild, guildId, options, user } = interaction;
    const subcommand = options.getSubcommand();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (subcommand === 'create') {
      const { roles, channels } = await createBackup(guild, user.id);
      await interaction.editReply(`✅ Sauvegardé : ${roles} rôles et ${channels} salons.`);
      return;
    }
    if (subcommand === 'list') {
      const lines = (await getBackups(guildId)).map(
        ({ createdAt, automatic, createdBy }) =>
          `${time(createdAt, TimestampStyles.ShortDateTime)} · ${automatic ? '🤖 automatique' : `👤 <@${createdBy}>`}`,
      );
      await interaction.editReply(
        `💾 **Sauvegardes**\n${lines.join('\n') || 'Aucune pour le moment.'}`,
      );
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
      .setStyle(ButtonStyle.Danger);
    await interaction.editReply({
      content:
        `♻️ À recréer : **${roles.length}** rôles et **${channels.length}** salons.\n` +
        `${names.join(', ').slice(0, 1500)}\n\n` +
        'Rien ne sera supprimé. Les anciens messages ne reviendront pas.',
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(confirm)],
      allowedMentions: { parse: [] },
    });
  },

  async autocomplete(interaction) {
    const backups = await getBackups(interaction.guildId);
    const format = new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Europe/Paris',
    });
    const search = interaction.options.getFocused().toLowerCase();
    await interaction.respond(
      backups
        .map(({ id, createdAt, automatic }) => ({
          name: `${format.format(createdAt)}${automatic ? ' (automatique)' : ''}`,
          value: id,
        }))
        .filter(({ name }) => name.toLowerCase().includes(search))
        .slice(0, 25),
    );
  },
};
