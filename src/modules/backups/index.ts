import { PermissionFlagsBits } from 'discord.js';

import { UserError } from '../../core/errors';
import type { BotModule } from '../../core/module';
import { BACKUPS_MODULE, getSnapshot, runAutomaticBackups } from './backup.service';
import { sauvegarde } from './commands/sauvegarde';
import { restoreSnapshot } from './snapshot';

/** Serveurs en cours de restauration : un double clic créerait tout en double. */
const restoring = new Set<string>();

export const backupsModule: BotModule = {
  name: BACKUPS_MODULE,
  label: 'Sauvegardes',
  emoji: '💾',
  description: 'Copie quotidienne des rôles et des salons',
  commands: [sauvegarde],
  jobs: [{ name: 'sauvegardes automatiques', everyMs: 60 * 60 * 1000, run: runAutomaticBackups }],
  components: [
    {
      kind: 'button',
      id: 'restore',
      async execute(interaction, [id = '']) {
        const { guild } = interaction;
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
          throw new UserError('Réservé aux administrateurs.');
        }
        if (restoring.has(guild.id)) throw new UserError('Une restauration est déjà en cours.');
        restoring.add(guild.id);
        try {
          await interaction.update({ content: '⏳ Restauration en cours...', components: [] });
          const result = await restoreSnapshot(guild, await getSnapshot(guild.id, id));
          await interaction.editReply(
            `✅ Recréé : ${result.roles} rôles et ${result.channels} salons.` +
              (result.failed > 0 ? `\n⚠️ ${result.failed} éléments ont échoué.` : ''),
          );
        } finally {
          restoring.delete(guild.id);
        }
      },
    },
  ],
};
