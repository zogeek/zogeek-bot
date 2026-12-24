import type { ButtonInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { Registry } from '../src/core/registry';
import type { Giveaway } from '../src/generated/prisma/client';
import { modules } from '../src/modules';
import { giveawayMessage, resultMessage } from '../src/modules/giveaways/giveaway.message';
import { ticketComponents } from '../src/modules/tickets/components';
import { closedButtons, openedButtons } from '../src/modules/tickets/ticket.channel';
import { snowflake } from './helpers';

/** `toJSON` applique les limites de Discord (longueurs, champs obligatoires). */
describe('messages envoyés à Discord', () => {
  it('construit des boutons valides, reliés à un composant déclaré', () => {
    const giveaway = {
      id: 'c'.repeat(25),
      prize: 'x'.repeat(200),
      winnerIds: ['1'],
      drawnAt: null,
      endsAt: new Date(),
      hostId: '1',
      winnerCount: 20,
      requiredRole: '2',
    } as unknown as Giveaway;
    const registry = new Registry(modules);
    const running = giveawayMessage(giveaway, 3);
    const ended = giveawayMessage({ ...giveaway, drawnAt: new Date() }, 3);
    for (const embed of [...running.embeds, ...ended.embeds]) embed.toJSON();

    const rows = [...running.components, ...ended.components, openedButtons(), closedButtons()];
    for (const button of rows.flatMap((row) => row.toJSON().components)) {
      const [module = '', id = ''] = ('custom_id' in button ? button.custom_id : '').split(':');
      expect(registry.getComponent(module, 'button', id)).toBeDefined();
    }
  });

  it('dit aux gagnants à qui demander leur lot, sans notifier l’organisateur', () => {
    const giveaway = {
      prize: 'x'.repeat(200),
      winnerIds: Array.from({ length: 20 }, () => snowflake()),
      hostId: snowflake(),
      guildId: snowflake(),
      channelId: snowflake(),
      messageId: snowflake(),
    } as unknown as Giveaway;
    for (const reroll of [false, true]) {
      const { content, allowedMentions } = resultMessage(giveaway, { reroll });
      expect(content.length).toBeLessThanOrEqual(2000);
      expect(content).toContain(`contactez <@${giveaway.hostId}>`);
      expect(content).toContain(`${giveaway.channelId}/${giveaway.messageId}`);
      expect(allowedMentions.users).toEqual(giveaway.winnerIds);
    }
    const nobody = resultMessage({ ...giveaway, winnerIds: [], messageId: null });
    expect(nobody.content).toContain('Personne ne gagne');
    expect(nobody.content).not.toContain('contacte');
    expect(nobody.content).not.toContain('🔗');
  });

  it('dit pourquoi un giveaway a moins de gagnants que prévu', () => {
    const giveaway = {
      prize: 'Nitro',
      winnerIds: ['1'],
      winnerCount: 3,
      hostId: '2',
      requiredRole: null,
    } as unknown as Giveaway;
    const read = (changes: Partial<Giveaway>, entries?: number) =>
      resultMessage({ ...giveaway, ...changes }, { entries }).content;
    expect(read({})).toContain('1 gagnant sur 3 prévus');
    expect(read({ winnerCount: 1 })).not.toContain('prévu');
    expect(read({ winnerIds: [] }, 0)).toContain("personne n'a participé");
    expect(read({ winnerIds: [] }, 2)).toContain('ont quitté le serveur.');
    expect(read({ winnerIds: [], requiredRole: '3' }, 2)).toContain('le rôle requis');
  });

  it('construit un formulaire de ticket valide', async () => {
    const showModal = vi.fn((_modal: { toJSON(): { custom_id: string } }) => Promise.resolve());
    const open = ticketComponents.find((component) => component.id === 'open');
    if (open?.kind !== 'button') throw new Error('Bouton introuvable');
    const guild = { id: snowflake(), channels: { cache: new Map() }, members: { me: null } };
    const user = { id: snowflake() };
    await open.execute({ guild, user, showModal } as unknown as ButtonInteraction<'cached'>, []);
    const [module = '', id = ''] = (showModal.mock.calls[0]?.[0].toJSON().custom_id ?? '').split(
      ':',
    );
    expect(new Registry(modules).getComponent(module, 'modal', id)).toBeDefined();
  });

  it('reste sous la limite de 100 commandes', () => {
    expect(new Registry(modules).commandsPayload().length).toBeLessThanOrEqual(100);
  });
});
