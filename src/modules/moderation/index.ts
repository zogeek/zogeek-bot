import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { cancelTask } from '../../core/scheduler';
import { autosanction } from './commands/autosanction';
import { ban } from './commands/ban';
import { clear } from './commands/clear';
import { kick } from './commands/kick';
import { lock, unlock } from './commands/lock';
import { note, notePages } from './commands/note';
import { sanctions, sanctionsPages } from './commands/sanctions';
import { slowmode } from './commands/slowmode';
import { timeout } from './commands/timeout';
import { unban } from './commands/unban';
import { untimeout } from './commands/untimeout';
import { unwarn } from './commands/unwarn';
import { warn } from './commands/warn';
import { forgetLock } from './lock.service';
import { unbanKey, unbanTask } from './unban.task';

export const moderationModule: BotModule = {
  name: 'moderation',
  label: 'Modération',
  emoji: '🛡️',
  description: 'Sanctionne, relis les historiques et garde les salons propres',
  disabledNote: 'Les bannissements temporaires se terminent quand même à la date prévue.',
  // GuildModeration : pour voir les débannissements faits à la main.
  intents: [GatewayIntentBits.GuildModeration],
  commands: [
    warn,
    unwarn,
    autosanction,
    timeout,
    untimeout,
    kick,
    ban,
    unban,
    sanctions,
    note,
    clear,
    slowmode,
    lock,
    unlock,
  ],
  components: [sanctionsPages, notePages],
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
    defineEvent({
      event: 'channelDelete',
      evenIfDisabled: true,
      execute: (channel) => forgetLock(channel.id),
    }),
  ],
};
