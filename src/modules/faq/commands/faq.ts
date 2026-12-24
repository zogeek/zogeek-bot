import {
  SlashCommandBuilder,
  escapeMarkdown,
  type AutocompleteInteraction,
  type SlashCommandStringOption,
} from 'discord.js';

import type { Command } from '../../../core/module';
import { getEntry, searchNames } from '../faq.service';

export const topicOption = (option: SlashCommandStringOption) =>
  option
    .setName('topic')
    .setDescription('La réponse, à choisir dans la liste')
    .setRequired(true)
    .setMaxLength(100)
    .setAutocomplete(true);

export async function proposeTopics(interaction: AutocompleteInteraction<'cached'>): Promise<void> {
  const names = await searchNames(interaction.guildId, interaction.options.getFocused(), 25);
  await interaction.respond(names.map((name) => ({ name, value: name })));
}

export const faq: Command = {
  data: new SlashCommandBuilder()
    .setName('faq')
    .setDescription("Affiche une réponse préparée par l'équipe")
    .addStringOption(topicOption)
    .addUserOption((option) =>
      option.setName('member').setDescription('Membre à qui répondre, il sera mentionné'),
    ),
  cooldownSeconds: 5,

  async execute(interaction) {
    const { guildId, options } = interaction;
    const { name, content } = await getEntry(guildId, options.getString('topic', true));
    const user = options.getUser('member');
    await interaction.reply({
      content: `${user ? `${user} ` : ''}📌 **${escapeMarkdown(name)}**\n${content}`,
      allowedMentions: { users: user ? [user.id] : [] },
    });
  },

  autocomplete: proposeTopics,
};
