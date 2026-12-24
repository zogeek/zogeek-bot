import type { GuildMember } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { SanctionType } from '../src/generated/prisma/client';
import { sanctionWithNotice } from '../src/modules/moderation/notice';

function fakeMember(bot = false) {
  const calls: string[] = [];
  const remove = vi.fn(() => Promise.resolve());
  const send = vi.fn((_message: { embeds: { toJSON(): { description?: string } }[] }) => {
    calls.push('message');
    return Promise.resolve({ delete: remove });
  });
  const member = { user: { bot }, guild: { name: 'Serveur' }, send } as unknown as GuildMember;
  const sanction = vi.fn(() => {
    calls.push('sanction');
    return Promise.resolve();
  });
  return { calls, member, remove, sanction, send };
}
const notice = { type: SanctionType.BAN, reason: 'spam', expiresAt: new Date(1_800_000_000_000) };

describe('message privé de sanction', () => {
  it('prévient le membre avant de le sanctionner, avec la raison et la fin', async () => {
    const { calls, member, remove, sanction, send } = fakeMember();
    expect((await sanctionWithNotice(member, notice, sanction)).note).toBe('');
    expect(calls).toEqual(['message', 'sanction']);
    expect(remove).not.toHaveBeenCalled();
    const text = send.mock.calls[0]?.[0].embeds[0]?.toJSON().description;
    for (const part of ['Serveur', 'spam', '1800000000']) expect(text).toContain(part);
  });

  it('sanctionne quand même si les messages privés sont fermés', async () => {
    const { member, sanction, send } = fakeMember();
    send.mockRejectedValueOnce(new Error('Cannot send messages to this user'));
    const { note } = await sanctionWithNotice(member, notice, sanction);
    expect(sanction).toHaveBeenCalledOnce();
    // Le modérateur doit savoir que le membre n'a pas lu la raison.
    expect(note).toContain('pas pu prévenir');
  });

  it('retire le message si la sanction échoue, et garde la première erreur', async () => {
    const { member, remove } = fakeMember();
    remove.mockRejectedValueOnce(new Error('déjà supprimé'));
    const refused = () => Promise.reject(new Error('Missing Permissions'));
    await expect(sanctionWithNotice(member, notice, refused)).rejects.toThrow(
      'Missing Permissions',
    );
    expect(remove).toHaveBeenCalledOnce();
  });

  it("n'écrit ni à un bot ni à un utilisateur absent du serveur", async () => {
    const { member, sanction, send } = fakeMember(true);
    await sanctionWithNotice(member, notice, sanction);
    expect((await sanctionWithNotice(null, notice, sanction)).note).toBe('');
    expect(send).not.toHaveBeenCalled();
    expect(sanction).toHaveBeenCalledTimes(2);
  });
});
