import { GatewayIntentBits, MessageFlags } from 'discord.js';

import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { defineEvent, type BotModule } from '../../core/module';
import { assertDistributable } from '../../lib/roles';
import { security } from './commands/security';
import { guardJoin } from './join-guard';

export const securityModule: BotModule = {
  name: 'security',
  label: 'Sécurité',
  emoji: '🔐',
  description: 'Bloque le spam, les raids et les comptes trop récents',
  disabledNote:
    'Le bouton de vérification ne répond plus : les nouveaux membres pourraient rester bloqués. Les filtres déjà activés continuent, car Discord les applique lui-même : coupe-les dans Paramètres du serveur > AutoMod.',
  // GuildMembers : pour surveiller les arrivées.
  intents: [GatewayIntentBits.GuildMembers],
  commands: [security],
  events: [defineEvent({ event: 'guildMemberAdd', execute: guardJoin })],
  components: [
    {
      kind: 'button',
      id: 'verify',
      async execute(interaction) {
        const { config } = await getGuildSettings(interaction.guildId);
        const role = config.verifiedRole
          ? interaction.guild.roles.cache.get(config.verifiedRole)
          : undefined;
        if (!role)
          throw new UserError(
            "La vérification n'est plus configurée. Préviens l'équipe du serveur.",
          );
        assertDistributable(role);
        if (interaction.member.roles.cache.has(role.id)) {
          throw new UserError('Tu es déjà vérifié : tu as accès au serveur.', '✅');
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await interaction.member.roles.add(role, 'Vérification');
        await interaction.editReply(
          '✅ Tu es vérifié, bienvenue ! Découvre ce que je sais faire avec `/help`.',
        );
      },
    },
  ],
};
