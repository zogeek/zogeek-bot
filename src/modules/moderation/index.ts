import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { cancelTask } from '../../core/scheduler';
import { ban } from './commands/ban';
import { kick } from './commands/kick';
import { sanctions } from './commands/sanctions';
import { timeout } from './commands/timeout';
import { unban } from './commands/unban';
import { warn } from './commands/warn';
import { unbanKey, unbanTask } from './unban.task';

export const moderationModule: BotModule = {
  name: 'moderation',
  label: 'Modération',
  emoji: '🛡️',
  description: 'Sanctions et historique',
  // GuildModeration : pour voir les débannissements faits à la main.
  intents: [GatewayIntentBits.GuildModeration],
  commands: [warn, timeout, kick, ban, unban, sanctions],
  tasks: [unbanTask],
  events: [
    defineEvent({
      event: 'guildBanRemove',
      // Sinon la tâche restante lèverait un nouveau bannissement fait à la main.
      async execute({ guild, user }) {
        await cancelTask(unbanTask, unbanKey(guild.id, user.id));
      },
    }),
  ],
};
