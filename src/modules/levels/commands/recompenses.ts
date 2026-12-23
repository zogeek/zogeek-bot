import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  roleMention,
  type SlashCommandIntegerOption,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { assertAssignableRole } from '../../../lib/roles';
import { getRewards, removeReward, setReward } from '../reward.service';

const levelOption = (option: SlashCommandIntegerOption) =>
  option
    .setName('niveau')
    .setDescription('Niveau à atteindre')
    .setRequired(true)
    .setMinValue(1)
    .setMaxValue(1000);

export const recompenses: Command = {
  data: new SlashCommandBuilder()
    .setName('recompenses')
    .setDescription('Gère les rôles donnés selon le niveau')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('definir')
        .setDescription('Donne un rôle à partir de ce niveau')
        .addIntegerOption(levelOption)
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle à donner').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('retirer')
        .setDescription("Supprime la récompense d'un niveau")
        .addIntegerOption(levelOption),
    )
    .addSubcommand((sub) => sub.setName('liste').setDescription('Affiche les récompenses')),
  botPermissions: [PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { guildId, options } = interaction;
    const subcommand = options.getSubcommand();
    if (subcommand === 'definir') {
      const role = options.getRole('role', true);
      assertAssignableRole(interaction.member, role);
      await setReward(guildId, options.getInteger('niveau', true), role.id);
    } else if (subcommand === 'retirer') {
      await removeReward(guildId, options.getInteger('niveau', true));
    }

    const rewards = await getRewards(guildId);
    const lines = rewards.map(
      ({ level, roleId }) => `Niveau **${level}** · ${roleMention(roleId)}`,
    );
    await interaction.reply({
      content: `🎁 **Récompenses de niveau**\n${lines.join('\n') || 'Aucune pour le moment.'}`,
      flags: MessageFlags.Ephemeral,
    });
  },
};
