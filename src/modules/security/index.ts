import { GatewayIntentBits, MessageFlags } from 'discord.js';

import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { defineEvent, type BotModule } from '../../core/module';
import { assertDistributable } from '../../lib/roles';
import { securite } from './commands/securite';
import { guardJoin } from './join-guard';

export const securityModule: BotModule = {
  name: 'security',
  label: 'Sécurité',
  emoji: '🔐',
  description: 'Filtres, anti-raid et vérification',
  // GuildMembers : pour surveiller les arrivées.
  intents: [GatewayIntentBits.GuildMembers],
  commands: [securite],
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
        if (!role) throw new UserError("La vérification n'est plus configurée.");
        assertDistributable(role);
        if (interaction.member.roles.cache.has(role.id)) {
          throw new UserError('Tu es déjà vérifié !', '✅');
        }
        await interaction.member.roles.add(role, 'Vérification');
        await interaction.reply({
          content: '✅ Tu es vérifié, bienvenue !',
          flags: MessageFlags.Ephemeral,
        });
      },
    },
  ],
};
