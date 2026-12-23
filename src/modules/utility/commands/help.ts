import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';

/** Modules actifs, avec les seules commandes que le membre peut lancer. */
async function visibleModules(
  interaction: ChatInputCommandInteraction<'cached'> | AutocompleteInteraction<'cached'>,
) {
  const { disabledModules } = await getGuildSettings(interaction.guildId);
  return [...interaction.client.registry.modules.values()]
    .filter((module) => module.core || !disabledModules.has(module.name))
    .map((module) => ({
      module,
      commands: (module.commands ?? []).filter(({ data }) => {
        const required = data.default_member_permissions;
        return !required || interaction.memberPermissions.has(BigInt(required));
      }),
    }))
    .filter(({ commands }) => commands.length > 0);
}

export const help: Command = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Affiche la liste des commandes disponibles')
    .addStringOption((option) =>
      option
        .setName('module')
        .setDescription("Voir le détail des commandes d'un module")
        .setAutocomplete(true),
    ),

  async execute(interaction) {
    const visible = await visibleModules(interaction);
    const name = interaction.options.getString('module');
    const embed = new EmbedBuilder().setColor(Colors.primary);

    if (name) {
      const found = visible.find(({ module }) => module.name === name);
      if (!found) throw new UserError('Ce module est inconnu ou désactivé.');
      embed
        .setTitle(`${found.module.emoji} ${found.module.label}`)
        .setDescription(
          found.commands.map(({ data }) => `\`/${data.name}\` · ${data.description}`).join('\n'),
        );
    } else {
      embed
        .setTitle('📋 Commandes disponibles')
        .setThumbnail(interaction.client.user.displayAvatarURL({ size: 256 }))
        .addFields(
          visible.slice(0, 25).map(({ module, commands }) => ({
            name: `${module.emoji} ${module.label}`,
            value: commands.map(({ data }) => `\`/${data.name}\``).join(' '),
          })),
        )
        .setFooter({ text: "Détail d'un module : /help module" });
    }
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async autocomplete(interaction) {
    const search = interaction.options.getFocused().toLowerCase();
    await interaction.respond(
      (await visibleModules(interaction))
        .filter(({ module }) => module.label.toLowerCase().includes(search))
        .slice(0, 25)
        .map(({ module }) => ({ name: module.label, value: module.name })),
    );
  },
};
