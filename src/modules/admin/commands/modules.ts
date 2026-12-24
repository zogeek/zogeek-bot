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
import { matches } from '../../../lib/search';

const moduleOption = (option: SlashCommandStringOption) =>
  option
    .setName('module')
    .setDescription('Le module, à choisir dans la liste')
    .setRequired(true)
    .setAutocomplete(true);

export const modulesCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('modules')
    .setDescription('Active ou désactive des parties entières du bot sur ce serveur')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Affiche les modules actifs et désactivés'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('enable')
        .setDescription('Active un module et ses commandes')
        .addStringOption(moduleOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('disable')
        .setDescription('Désactive un module : ses commandes ne répondent plus')
        .addStringOption(moduleOption),
    ),

  async execute(interaction) {
    const { modules } = interaction.client.registry;
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'list') {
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
    if (module.core)
      throw new UserError(
        `Le module **${module.label}** est toujours actif : le bot en a besoin. Choisis-en un autre.`,
      );

    const enabled = subcommand === 'enable';
    await setModuleEnabled(interaction.guildId, module.name, enabled);
    await interaction.reply({
      content: enabled
        ? `✅ Module **${module.label}** activé. Découvre ses commandes avec \`/help\`.`
        : `✅ Module **${module.label}** désactivé. Ses réglages sont gardés : \`/modules enable\` le remet en route.${module.disabledNote ? `\nℹ️ ${module.disabledNote}` : ''}`,
      flags: MessageFlags.Ephemeral,
    });
  },

  async autocomplete(interaction) {
    const search = interaction.options.getFocused();
    const choices = [...interaction.client.registry.modules.values()]
      .filter((module) => !module.core && matches(module.label, search))
      .slice(0, 25)
      .map((module) => ({ name: module.label, value: module.name }));
    await interaction.respond(choices);
  },
};
