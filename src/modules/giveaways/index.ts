import { MessageFlags, roleMention } from 'discord.js';

import { UserError } from '../../core/errors';
import type { BotModule } from '../../core/module';
import { giveaway } from './commands/giveaway';
import { endTask } from './end.task';
import { giveawayMessage } from './giveaway.message';
import { getGiveaway, isRunning, toggleEntry } from './giveaway.service';

export const giveawaysModule: BotModule = {
  name: 'giveaways',
  label: 'Giveaways',
  emoji: '🎉',
  description: 'Participe à des tirages au sort en un clic',
  commands: [giveaway],
  tasks: [endTask],
  components: [
    {
      kind: 'button',
      id: 'join',
      async execute(interaction, [id = '']) {
        const current = await getGiveaway(interaction.guildId, id);
        if (!isRunning(current))
          throw new UserError('Ce giveaway est terminé. Guette le prochain !');
        const { requiredRole } = current;
        if (requiredRole && !interaction.member.roles.cache.has(requiredRole)) {
          throw new UserError(
            `Il te faut le rôle ${roleMention(requiredRole)} pour participer. Demande à l'équipe comment l'obtenir.`,
          );
        }
        const { joined, count } = await toggleEntry(id, interaction.user.id);
        await interaction.update(giveawayMessage(current, count));
        await interaction.followUp({
          content: joined
            ? '🎉 Tu participes, bonne chance ! Clique encore pour te retirer.'
            : '👋 Tu ne participes plus. Clique encore pour revenir.',
          flags: MessageFlags.Ephemeral,
        });
      },
    },
  ],
};
