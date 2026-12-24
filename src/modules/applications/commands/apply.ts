import { SlashCommandBuilder } from 'discord.js';

import type { Command } from '../../../core/module';
import { getForm, searchForms } from '../form.service';
import { openApplication } from '../submit';

export const apply: Command = {
  data: new SlashCommandBuilder()
    .setName('apply')
    .setDescription("Candidate à un poste proposé par l'équipe")
    .addStringOption((option) =>
      option
        .setName('position')
        .setDescription('Le poste, à choisir dans la liste')
        .setRequired(true)
        .setMaxLength(100)
        .setAutocomplete(true),
    ),

  async execute(interaction) {
    const name = interaction.options.getString('position', true);
    await openApplication(
      interaction,
      await getForm(interaction.guildId, name, { onlyOpen: true }),
    );
  },

  async autocomplete(interaction) {
    const names = await searchForms(interaction.guildId, interaction.options.getFocused(), true);
    await interaction.respond(names.map((name) => ({ name, value: name })));
  },
};
