import { GatewayIntentBits } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { MINUTE_MS } from '../../lib/duration';
import { voice } from './commands/voice';
import { voicehub } from './commands/voicehub';
import { VOICE_MODULE, cleanVoices, handleVoiceState } from './voice.channel';
import { forgetVoice } from './voice.service';

export const voiceModule: BotModule = {
  name: VOICE_MODULE,
  label: 'Salons vocaux',
  emoji: '🔊',
  description: 'Crée ton salon vocal en rejoignant un salon, puis règle-le',
  intents: [GatewayIntentBits.GuildVoiceStates],
  commands: [voice, voicehub],
  events: [
    // Module désactivé : plus de création, mais les salons déjà ouverts doivent disparaître.
    defineEvent({ event: 'voiceStateUpdate', evenIfDisabled: true, execute: handleVoiceState }),
    defineEvent({
      event: 'channelDelete',
      evenIfDisabled: true,
      execute: (channel) => forgetVoice(channel.id),
    }),
  ],
  jobs: [{ name: 'salons vocaux vides', everyMs: 5 * MINUTE_MS, run: cleanVoices }],
};
