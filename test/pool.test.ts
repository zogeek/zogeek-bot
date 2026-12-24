import { describe, expect, it, vi } from 'vitest';

import { getGuildSettings, updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { SanctionType } from '../src/generated/prisma/client';
import { applySanction } from '../src/modules/moderation/sanction.service';
import { createSuggestion } from '../src/modules/suggestions/suggestion.service';
import { openTicket } from '../src/modules/tickets/ticket.service';
import { snowflake } from './helpers';

describe('connexions à la base', () => {
  it('ne bloque pas le reste du bot quand Discord répond lentement', async () => {
    let release = () => {};
    const discord = new Promise<void>((resolve) => (release = resolve));
    const opened = Array.from({ length: 12 }, () => {
      return openTicket({
        guildId: snowflake(),
        ownerId: snowflake(),
        subject: 'aide',
        channelExists: () => true,
        createChannel: async () => {
          await discord;
          return { id: snowflake(), delete: () => Promise.resolve() };
        },
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const query = prisma.user.count({ where: { guildId: 'x' } }).then(
      () => 'répond',
      () => 'erreur',
    );
    const late = new Promise((resolve) => setTimeout(() => resolve('bloqué'), 2000));
    const result = await Promise.race([query, late]);
    release();
    expect(await Promise.all(opened)).toHaveLength(12);
    expect(result).toBe('répond');
  });

  it('laisse la modération agir pendant que des ouvertures de tickets attendent Discord', async () => {
    let release = () => {};
    const discord = new Promise<void>((resolve) => (release = resolve));
    const opened = Array.from({ length: 12 }, () =>
      openTicket({
        guildId: snowflake(),
        ownerId: snowflake(),
        subject: 'aide',
        channelExists: () => true,
        createChannel: async () => {
          await discord;
          return { id: snowflake(), delete: () => Promise.resolve() };
        },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    const ban = applySanction({
      guildId: snowflake(),
      userId: snowflake(),
      moderatorId: snowflake(),
      type: SanctionType.BAN,
      reason: null,
    }).then(() => 'banni');
    const late = new Promise((resolve) => setTimeout(() => resolve('bloqué'), 2000));
    const result = await Promise.race([ban, late]);
    release();
    await Promise.all([...opened, ban]);
    expect(result).toBe('banni');
  });

  it.each(['ticket', 'suggestion'])(
    "laisse régler le serveur pendant qu'un membre attend Discord (%s)",
    async (kind) => {
      const guildId = snowflake();
      let release = () => {};
      const discord = new Promise<void>((resolve) => (release = resolve));
      const create = vi.fn(async () => {
        await discord;
        return { id: snowflake(), delete: () => Promise.resolve() };
      });
      const waiting: Promise<unknown> =
        kind === 'ticket'
          ? openTicket({
              guildId,
              ownerId: snowflake(),
              subject: 'aide',
              channelExists: () => true,
              createChannel: create,
            })
          : createSuggestion(
              { guildId, channelId: snowflake(), authorId: snowflake(), content: 'Une idée' },
              create,
            );
      await vi.waitFor(() => expect(create).toHaveBeenCalled());

      // Par exemple `/security antiraid`, pendant une vague de faux comptes.
      const setting = updateGuildConfig(guildId, { raidJoins: 10 }).then(() => 'réglé');
      const late = new Promise((resolve) => setTimeout(() => resolve('bloqué'), 1000));
      const result = await Promise.race([setting, late]);
      release();
      await Promise.all([waiting, setting]);
      expect(result).toBe('réglé');
      expect((await getGuildSettings(guildId)).config.raidJoins).toBe(10);
    },
  );
});
