import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';

import { getGuildSettings } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';

export const help: Command = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Affiche la liste des commandes disponibles'),

  async execute(interaction) {
    const { disabledModules } = await getGuildSettings(interaction.guildId);

    const fields = [...interaction.client.registry.modules.values()]
      .filter((module) => !disabledModules.has(module.name))
      .map((module) => ({
        module,
        // Masquer les commandes que le membre ne peut pas lancer.
        commands: (module.commands ?? []).filter(({ data }) => {
          const required = data.default_member_permissions;
          return !required || interaction.memberPermissions.has(BigInt(required));
        }),
      }))
      .filter(({ commands }) => commands.length > 0)
      .map(({ module, commands }) => ({
        name: `${module.emoji} ${module.label}`,
        value: commands
          .map(({ data }) => `\`/${data.name}\` · ${data.description}`)
          .join('\n')
          .slice(0, 1024),
      }));

    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle('📋 Commandes disponibles')
      .setThumbnail(interaction.client.user.displayAvatarURL({ size: 256 }))
      .addFields(fields.slice(0, 25));

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};
