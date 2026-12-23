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
    .setName('level')
    .setDescription('Niveau à atteindre')
    .setRequired(true)
    .setMinValue(1)
    .setMaxValue(1000);

export const rewards: Command = {
  data: new SlashCommandBuilder()
    .setName('rewards')
    .setDescription('Gère les rôles donnés selon le niveau')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Donne un rôle à partir de ce niveau')
        .addIntegerOption(levelOption)
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle à donner').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription("Supprime la récompense d'un niveau")
        .addIntegerOption(levelOption),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Affiche les récompenses')),
  botPermissions: [PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { guildId, options } = interaction;
    const subcommand = options.getSubcommand();
    if (subcommand === 'set') {
      const role = options.getRole('role', true);
      assertAssignableRole(interaction.member, role);
      await setReward(guildId, options.getInteger('level', true), role.id);
    } else if (subcommand === 'remove') {
      await removeReward(guildId, options.getInteger('level', true));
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
