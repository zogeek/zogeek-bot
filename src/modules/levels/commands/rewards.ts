import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  roleMention,
  type SlashCommandIntegerOption,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { assertMayDistribute, roleProblem } from '../../../lib/roles';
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
    .setDescription('Règle les rôles donnés aux membres qui atteignent un niveau')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Donne un rôle aux membres qui atteignent un niveau')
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
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Affiche les niveaux qui donnent un rôle'),
    ),
  botPermissions: [PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { guild, guildId, options } = interaction;
    const subcommand = options.getSubcommand();
    let content: string | undefined;
    if (subcommand === 'set') {
      const level = options.getInteger('level', true);
      const role = options.getRole('role', true);
      assertMayDistribute(interaction.member, role);
      await setReward(guildId, level, role.id);
      content = `✅ ${role} sera donné à partir du niveau **${level}**.\nℹ️ Les membres qui ont déjà ce niveau le recevront à leur prochain passage de niveau.`;
    } else if (subcommand === 'remove') {
      const level = options.getInteger('level', true);
      await removeReward(guildId, level);
      content = `✅ Récompense du niveau **${level}** supprimée. Les membres gardent leur rôle.`;
    }

    const problems: string[] = [];
    const lines = (await getRewards(guildId)).map(({ level, roleId }) => {
      const role = guild.roles.cache.get(roleId);
      if (!role) return `Niveau **${level}** · ⚠️ rôle supprimé, choisis-en un autre`;
      const problem = roleProblem(role);
      if (problem) problems.push(problem);
      return `Niveau **${level}** · ${roleMention(roleId)}${problem ? ' ⚠️' : ''}`;
    });
    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle('🎁 Récompenses de niveau')
      .setDescription(
        lines.join('\n') || 'Aucune pour le moment. Ajoute la première avec `/rewards set`.',
      );
    // Trois suffisent pour commencer, et tiennent dans un champ.
    if (problems.length > 0) {
      embed.addFields({ name: '⚠️ Rôles non donnés', value: problems.slice(0, 3).join('\n') });
    }

    await interaction.reply({
      content,
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  },
};
