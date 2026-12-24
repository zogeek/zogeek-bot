import { PermissionFlagsBits, type ButtonInteraction } from 'discord.js';

import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import type { BotModule } from '../../core/module';
import { plural, truncate } from '../../lib/format';
import { sendPrivate } from '../../lib/private-message';
import { BACKUPS_MODULE, getSnapshot, runAutomaticBackups } from './backup.service';
import { backup } from './commands/backup';
import { restoreSnapshot } from './snapshot';

/** Serveurs en cours de restauration : un double clic créerait tout en double. */
const restoring = new Set<string>();

/** Remplace le message d'attente. Discord le refuse après 15 minutes : écrire alors en privé. */
async function report(interaction: ButtonInteraction<'cached'>, text: string): Promise<void> {
  try {
    await interaction.editReply(text);
  } catch (error) {
    logger.warn({ err: error, guildId: interaction.guildId }, 'Bilan de restauration non affiché');
    await sendPrivate(interaction.member, `${text}\n**Serveur :** ${interaction.guild.name}`);
  }
}

export const backupsModule: BotModule = {
  name: BACKUPS_MODULE,
  label: 'Sauvegardes',
  emoji: '💾',
  description: 'Copie chaque jour les rôles et les salons, pour les recréer au besoin',
  commands: [backup],
  jobs: [{ name: 'sauvegardes automatiques', everyMs: 60 * 60 * 1000, run: runAutomaticBackups }],
  components: [
    {
      kind: 'button',
      id: 'restore',
      async execute(interaction, [id = '']) {
        const { guild } = interaction;
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
          throw new UserError('Seul un administrateur peut restaurer une sauvegarde.');
        }
        if (restoring.has(guild.id))
          throw new UserError("Une restauration est déjà en cours. Attends qu'elle se termine.");
        restoring.add(guild.id);
        try {
          await interaction.update({
            content: '⏳ Restauration en cours. Cela peut prendre quelques minutes.',
            components: [],
          });
          const result = await getSnapshot(guild.id, id)
            .then((snapshot) => restoreSnapshot(guild, snapshot))
            .catch(async (error: unknown) => {
              // Sinon « en cours » resterait affiché pour toujours au-dessus de l'erreur.
              await report(
                interaction,
                '❌ Restauration arrêtée avant la fin. Relance `/backup restore` : seul ce qui manque encore sera recréé.',
              );
              throw error;
            });
          await report(
            interaction,
            `✅ Recréé : ${plural(result.roles, 'rôle')} et ${plural(result.channels, 'salon')}.` +
              (result.failed > 0
                ? `\n⚠️ ${plural(result.failed, 'élément manque', 'éléments manquent')} encore. Vérifie mes permissions, puis relance \`/backup restore\`.`
                : '') +
              (result.limited.length > 0
                ? `\n⚠️ Rôles placés plus bas que dans la sauvegarde, donc sans accès aux salons recréés, et sans permissions sensibles si je viens de les recréer : ${truncate(result.limited.map((name) => `@${name}`).join(', '), 1000)}. Dans Paramètres du serveur > Rôles, remonte-les d'abord, puis rends-leur leurs permissions et leurs salons.`
                : ''),
          );
        } finally {
          restoring.delete(guild.id);
        }
      },
    },
  ],
};
