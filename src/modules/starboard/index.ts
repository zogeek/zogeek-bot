import {
  GatewayIntentBits,
  Partials,
  type GuildTextBasedChannel,
  type Message,
  type MessageReaction,
  type PartialMessage,
  type PartialMessageReaction,
} from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { starboard } from './commands/starboard';
import { getStarred } from './starboard.service';
import { STAR, handleDeleted, syncStars } from './sync';

async function onMessage(message: Message | PartialMessage): Promise<void> {
  if (message.inGuild()) await syncStars(message.channel, message.id);
}

async function onReaction(reaction: MessageReaction | PartialMessageReaction): Promise<void> {
  if (reaction.emoji.name === STAR) await onMessage(reaction.message);
}

export const starboardModule: BotModule = {
  name: 'starboard',
  label: "Tableau d'honneur",
  emoji: '⭐',
  description: 'Mets une étoile aux meilleurs messages pour les afficher dans un salon',
  // MessageContent : texte à recopier.
  intents: [
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.MessageContent,
  ],
  // Sinon discord.js tait ce qui concerne un message envoyé avant le démarrage du bot.
  partials: [Partials.Message, Partials.Reaction, Partials.User],
  commands: [starboard],
  events: [
    defineEvent({ event: 'messageReactionAdd', execute: onReaction }),
    defineEvent({ event: 'messageReactionRemove', execute: onReaction }),
    defineEvent({ event: 'messageReactionRemoveEmoji', execute: onReaction }),
    defineEvent({ event: 'messageReactionRemoveAll', execute: onMessage }),
    defineEvent({
      event: 'messageUpdate',
      async execute(_old, message) {
        // Chaque lien envoyé provoque aussi cet événement : ne rien demander à Discord pour rien.
        if (await getStarred(message.id)) await onMessage(message);
      },
    }),
    defineEvent({
      event: 'messageDelete',
      // Un message supprimé ne doit pas rester visible ailleurs, même si le module est désactivé.
      evenIfDisabled: true,
      async execute(message) {
        if (message.inGuild()) await handleDeleted(message.channel, [message.id]);
      },
    }),
    defineEvent({
      event: 'messageDeleteBulk',
      evenIfDisabled: true,
      async execute(messages, channel: GuildTextBasedChannel) {
        await handleDeleted(channel, [...messages.keys()]);
      },
    }),
  ],
};
