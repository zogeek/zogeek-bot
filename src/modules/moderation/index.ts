import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { cancelTask } from '../../core/scheduler';
import { ban } from './commands/ban';
import { clear } from './commands/clear';
import { kick } from './commands/kick';
import { lock, unlock } from './commands/lock';
import { sanctions } from './commands/sanctions';
import { slowmode } from './commands/slowmode';
import { timeout } from './commands/timeout';
import { unban } from './commands/unban';
import { untimeout } from './commands/untimeout';
import { warn } from './commands/warn';
import { unbanKey, unbanTask } from './unban.task';

export const moderationModule: BotModule = {
  name: 'moderation',
  label: 'Modération',
  emoji: '🛡️',
  description: 'Sanctions, historique et gestion des salons',
  // GuildModeration : pour voir les débannissements faits à la main.
  intents: [GatewayIntentBits.GuildModeration],
  commands: [warn, timeout, untimeout, kick, ban, unban, sanctions, clear, slowmode, lock, unlock],
  tasks: [unbanTask],
  events: [
    defineEvent({
      event: 'guildBanRemove',
      evenIfDisabled: true,
      // Sinon la tâche restante lèverait un nouveau bannissement fait à la main.
      async execute({ guild, user }) {
        await cancelTask(unbanTask, unbanKey(guild.id, user.id));
      },
    }),
  ],
};
