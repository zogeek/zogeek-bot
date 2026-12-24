import {
  AuditLogEvent,
  Collection,
  type GuildAuditLogsEntry,
  type GuildMember,
  type Message,
} from 'discord.js';
import { describe, expect, it } from 'vitest';

import { noMaskedLinks } from '../src/lib/format';
import { describeEntry } from '../src/modules/logs/audit-entry';
import { describeDeletedMessage } from '../src/modules/logs/deleted-message';
import { suggestionMessage } from '../src/modules/suggestions/suggestion.message';
import { ticketEmbed } from '../src/modules/tickets/ticket.channel';

/** Un lien masqué demande un crochet fermant collé à une parenthèse, quoi qu'il y ait avant. */
const MASKED = /\]\(/;
const LINKS = ['[texte](https://exemple.fr)', '\\[texte](https://exemple.fr)', '[a]([b](<c>))'];

describe('liens masqués dans les messages du bot', () => {
  it('les neutralise, même précédés d’une barre oblique, sans changer le reste', () => {
    for (const link of LINKS) expect(noMaskedLinks(link)).not.toMatch(MASKED);
    const plain = 'Voir https://exemple.fr (merci) [important] \\*';
    expect(noMaskedLinks(plain)).toBe(plain);
  });

  it('les neutralise dans une suggestion, un ticket et un pseudo noté au journal', () => {
    for (const link of LINKS) {
      const suggestion = { id: 'x', number: 1, content: link, authorId: '1', status: 'PENDING' };
      const outputs = [
        suggestionMessage(suggestion as never, { up: 0, down: 0 }).embeds[0],
        ticketEmbed(link, { user: { username: 'zoe' } } as GuildMember),
        describeEntry(
          {
            action: AuditLogEvent.MemberUpdate,
            targetType: 'User',
            targetId: '1',
            changes: [{ key: 'nick', old: undefined, new: link }],
          } as unknown as GuildAuditLogsEntry,
          'bot',
        ),
      ];
      const message = { content: link, author: { id: '1', username: 'zoe' }, channel: '<#2>' };
      const deleted = {
        ...message,
        attachments: new Collection(),
        messageSnapshots: new Collection(),
        stickers: new Collection(),
        poll: null,
      } as unknown as Message<true>;
      outputs.push(describeDeletedMessage(deleted));
      for (const embed of outputs) expect(embed?.toJSON().description).not.toMatch(MASKED);
    }
  });

  it('garde un long message supprimé dans la limite de Discord', () => {
    const message = {
      content: ']('.repeat(2000),
      author: { id: '1', username: 'zoe' },
      channel: '<#2>',
    };
    const deleted = {
      ...message,
      attachments: new Collection(),
      messageSnapshots: new Collection(),
      stickers: new Collection(),
      poll: null,
    } as unknown as Message<true>;
    const { description = '' } = describeDeletedMessage(deleted).toJSON();
    expect(description).not.toMatch(MASKED);
    expect(description.length).toBeLessThanOrEqual(4096);
  });
});
