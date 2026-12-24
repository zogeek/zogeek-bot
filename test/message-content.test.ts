import type { Message } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { describeDeletedMessage } from '../src/modules/logs/deleted-message';
import { quoteMessage } from '../src/modules/reports/report.message';
import { starMessage } from '../src/modules/starboard/starboard.message';
import { formatMessage } from '../src/modules/tickets/transcript';
import { realGuild } from './discord';
import { snowflake } from './helpers';

/** Message reçu par le vrai discord.js, sans texte à lui. */
function received(data: Record<string, unknown>): Message<true> {
  const { guild, channel, receive } = realGuild();
  const id = snowflake();
  receive('MessageCreate', {
    id,
    channel_id: channel.id,
    guild_id: guild.id,
    author: { id: snowflake(), username: 'zoe', discriminator: '0', avatar: null },
    type: 0,
    content: '',
    timestamp: new Date().toISOString(),
    attachments: [],
    embeds: [],
    mentions: [],
    ...data,
  });
  const message = channel.messages.cache.get(id);
  if (!message) throw new Error('Message non reçu');
  return message;
}

const forwarded = (snapshot: Record<string, unknown>) =>
  received({
    message_reference: { type: 1, channel_id: snowflake(), message_id: snowflake() },
    message_snapshots: [
      { message: { type: 0, content: '', attachments: [], embeds: [], mentions: [], ...snapshot } },
    ],
  });

/** Ce que l'équipe ou les membres lisent dans chacune des quatre copies d'un message. */
const copies = (message: Message<true>) => ({
  signalement: JSON.stringify(quoteMessage(message)),
  journal: JSON.stringify(describeDeletedMessage(message).toJSON()),
  archive: formatMessage(message),
  tableau: JSON.stringify(starMessage(message, 3).embeds[0]?.toJSON()),
});

describe('copie d’un message sans texte à lui', () => {
  it('garde le texte et les fichiers d’un message transféré', () => {
    const file = {
      id: snowflake(),
      filename: 'capture.png',
      content_type: 'image/png',
      size: 1,
      url: 'https://cdn.example/capture.png',
      proxy_url: 'https://cdn.example/capture.png',
    };
    const message = forwarded({ content: 'Une insulte', attachments: [file] });
    for (const [name, copy] of Object.entries(copies(message))) {
      expect(copy, name).toContain('Une insulte');
      expect(copy, name).toContain('Message transféré');
      expect(copy, name).toContain('capture.png');
    }
    expect(starMessage(message, 3).embeds[0]?.toJSON().image?.url).toBe(file.url);
  });

  it('garde le texte d’un embed transféré', () => {
    const message = forwarded({ embeds: [{ type: 'rich', title: 'Titre', description: 'Corps' }] });
    for (const [name, copy] of Object.entries(copies(message))) {
      expect(copy, name).toContain('Titre');
      expect(copy, name).toContain('Corps');
    }
  });

  it('garde la question et les réponses d’un sondage', () => {
    const message = received({
      poll: {
        question: { text: 'Qui est nul ?' },
        answers: [
          { answer_id: 1, poll_media: { text: 'Max' } },
          { answer_id: 2, poll_media: { text: 'Léa' } },
        ],
        expiry: null,
        allow_multiselect: false,
        layout_type: 1,
      },
    });
    for (const [name, copy] of Object.entries(copies(message))) {
      for (const text of ['Qui est nul ?', 'Max', 'Léa']) expect(copy, name).toContain(text);
    }
  });

  it('nomme un sticker', () => {
    const message = received({
      sticker_items: [{ id: snowflake(), name: 'Doigt', format_type: 1 }],
    });
    for (const [name, copy] of Object.entries(copies(message))) {
      expect(copy, name).toContain('Doigt');
    }
  });
});
