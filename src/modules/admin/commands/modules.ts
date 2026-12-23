import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type SlashCommandStringOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings, setModuleEnabled } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';

const moduleOption = (option: SlashCommandStringOption) =>
  option
    .setName('module')
    .setDescription('Le module concerné')
    .setRequired(true)
    .setAutocomplete(true);

export const modulesCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('modules')
    .setDescription('Active ou désactive les modules du bot sur ce serveur')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub.setName('liste').setDescription("Affiche l'état des modules"))
    .addSubcommand((sub) =>
      sub.setName('activer').setDescription('Active un module').addStringOption(moduleOption),
    )
    .addSubcommand((sub) =>
      sub.setName('desactiver').setDescription('Désactive un module').addStringOption(moduleOption),
    ),

  async execute(interaction) {
    const { modules } = interaction.client.registry;
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'liste') {
      const { disabledModules } = await getGuildSettings(interaction.guildId);
      const lines = [...modules.values()].map((module) => {
        const state = module.core ? '🔒' : disabledModules.has(module.name) ? '🔴' : '🟢';
        return `${state} ${module.emoji} **${module.label}** · ${module.description}`;
      });
      const embed = new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle('⚙️ Modules du bot')
        .setDescription(lines.join('\n'))
        .setFooter({ text: '🟢 actif · 🔴 désactivé · 🔒 toujours actif' });
      await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      return;
    }

    const module = modules.get(interaction.options.getString('module', true));
    if (!module) throw new UserError('Ce module est inconnu. Choisis-en un dans la liste.');
    if (module.core) throw new UserError(`Le module **${module.label}** est toujours actif.`);

    const enabled = subcommand === 'activer';
    await setModuleEnabled(interaction.guildId, module.name, enabled);
    await interaction.reply({
      content: `✅ Module **${module.label}** ${enabled ? 'activé' : 'désactivé'}.`,
      flags: MessageFlags.Ephemeral,
    });
  },

  async autocomplete(interaction) {
    const search = interaction.options.getFocused().toLowerCase();
    const choices = [...interaction.client.registry.modules.values()]
      .filter((module) => !module.core && module.label.toLowerCase().includes(search))
      .slice(0, 25)
      .map((module) => ({ name: module.label, value: module.name }));
    await interaction.respond(choices);
  },
};
