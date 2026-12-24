import { MessageFlags, roleMention } from 'discord.js';

import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import type { BotModule } from '../../core/module';
import { giveaway } from './commands/giveaway';
import { endTask } from './end.task';
import { refreshGiveaway } from './giveaway.message';
import { getGiveaway, isRunning, toggleEntry } from './giveaway.service';

export const giveawaysModule: BotModule = {
  name: 'giveaways',
  label: 'Giveaways',
  emoji: '🎉',
  description: 'Participe à des tirages au sort en un clic',
  disabledNote:
    "Les giveaways en cours se terminent quand même à l'heure, mais on ne peut plus s'y inscrire ni s'en retirer.",
  commands: [giveaway],
  tasks: [endTask],
  components: [
    {
      kind: 'button',
      id: 'join',
      async execute(interaction, [id = '']) {
        const current = await getGiveaway(
          interaction.guildId,
          id,
          "Ce giveaway a été annulé par l'équipe. Guette le prochain !",
        );
        if (!isRunning(current))
          throw new UserError('Ce giveaway est terminé. Guette le prochain !');
        const { requiredRole } = current;
        if (requiredRole && !interaction.member.roles.cache.has(requiredRole)) {
          throw new UserError(
            `Il te faut le rôle ${roleMention(requiredRole)} pour participer. Demande à l'équipe comment l'obtenir.`,
          );
        }
        await interaction.deferUpdate();
        const joined = await toggleEntry(id, interaction.user.id);
        await interaction.followUp({
          content: joined
            ? '🎉 Tu participes, bonne chance ! Clique encore pour te retirer.'
            : '👋 Tu ne participes plus. Clique encore pour revenir.',
          flags: MessageFlags.Ephemeral,
        });
        await refreshGiveaway(id, (message) => interaction.editReply(message)).catch(
          (error: unknown) => {
            // La participation est enregistrée, seul l'affichage a du retard.
            logger.warn({ err: error, giveawayId: id }, 'Message de giveaway non mis à jour');
          },
        );
      },
    },
  ],
};
