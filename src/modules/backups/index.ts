import { PermissionFlagsBits } from 'discord.js';

import { UserError } from '../../core/errors';
import type { BotModule } from '../../core/module';
import { plural, truncate } from '../../lib/format';
import { BACKUPS_MODULE, getSnapshot, runAutomaticBackups } from './backup.service';
import { backup } from './commands/backup';
import { restoreSnapshot } from './snapshot';

/** Serveurs en cours de restauration : un double clic créerait tout en double. */
const restoring = new Set<string>();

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
          const result = await restoreSnapshot(guild, await getSnapshot(guild.id, id));
          await interaction.editReply(
            `✅ Recréé : ${plural(result.roles, 'rôle')} et ${plural(result.channels, 'salon')}.` +
              (result.failed > 0
                ? `\n⚠️ ${plural(result.failed, 'élément manque', 'éléments manquent')} encore. Vérifie mes permissions, puis relance \`/backup restore\`.`
                : '') +
              (result.limited.length > 0
                ? `\n⚠️ Recréé sans permissions sensibles ni accès aux salons recréés, car je n'ai pas pu remettre à leur place : ${truncate(result.limited.map((name) => `@${name}`).join(', '), 1000)}. Dans Paramètres du serveur > Rôles, remonte-les d'abord, puis rends-leur leurs permissions et leurs salons.`
                : ''),
          );
        } finally {
          restoring.delete(guild.id);
        }
      },
    },
  ],
};
