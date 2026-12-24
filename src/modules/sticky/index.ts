import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { sticky } from './commands/sticky';
import { stickyFormSubmit } from './form';
import { REFRESH_MS, STICKY_MODULE, forgetChannel, noteMessage, refreshBuried } from './publish';

export const stickyModule: BotModule = {
  name: STICKY_MODULE,
  label: 'Messages collants',
  emoji: '📍',
  description: "Garde un rappel toujours visible en bas d'un salon",
  disabledNote:
    'Les messages collants restent où ils sont, mais ne redescendent plus. Supprime-les à la main, ou avec `/sticky remove` avant de désactiver le module.',
  intents: [GatewayIntentBits.GuildMessages],
  commands: [sticky],
  components: [stickyFormSubmit],
  events: [
    defineEvent({ event: 'messageCreate', execute: noteMessage }),
    defineEvent({
      event: 'channelDelete',
      evenIfDisabled: true,
      async execute(channel) {
        if (!channel.isDMBased()) await forgetChannel(channel.guildId, channel.id);
      },
    }),
  ],
  jobs: [{ name: 'messages collants', everyMs: REFRESH_MS, run: refreshBuried }],
};
