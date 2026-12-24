import { MessageFlags } from 'discord.js';

import type { BotModule, Component } from '../../core/module';
import { suggest } from './commands/suggest';
import { suggestionPages, suggestions } from './commands/suggestions';
import { SUGGESTIONS_MODULE, refreshMessage } from './suggestion.message';
import { vote } from './suggestion.service';

const voteButton = (id: string, up: boolean): Component => ({
  kind: 'button',
  id,
  async execute(interaction, [suggestionId = '']) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await vote(interaction.guildId, suggestionId, interaction.user.id, up);
    await interaction.editReply(
      result === null
        ? '👋 Ton vote est retiré. Clique encore pour voter de nouveau.'
        : `${result ? '👍' : '👎'} Ton vote est compté. Clique encore pour le retirer.`,
    );
    await refreshMessage(interaction.guild, suggestionId);
  },
});

export const suggestionsModule: BotModule = {
  name: SUGGESTIONS_MODULE,
  label: 'Suggestions',
  emoji: '💡',
  description: 'Propose tes idées et vote pour celles des autres',
  commands: [suggest, suggestions],
  components: [voteButton('up', true), voteButton('down', false), suggestionPages],
};
