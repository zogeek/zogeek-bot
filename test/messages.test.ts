import type { ButtonInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { Registry } from '../src/core/registry';
import type { Giveaway } from '../src/generated/prisma/client';
import { modules } from '../src/modules';
import { giveawayMessage } from '../src/modules/giveaways/giveaway.message';
import { ticketComponents } from '../src/modules/tickets/components';
import { closedButtons, openedButtons } from '../src/modules/tickets/ticket.channel';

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

  it('construit un formulaire de ticket valide', async () => {
    const showModal = vi.fn((_modal: { toJSON(): { custom_id: string } }) => Promise.resolve());
    const open = ticketComponents.find((component) => component.id === 'open');
    if (open?.kind !== 'button') throw new Error('Bouton introuvable');
    await open.execute({ showModal } as unknown as ButtonInteraction<'cached'>, []);
    const [module = '', id = ''] = (showModal.mock.calls[0]?.[0].toJSON().custom_id ?? '').split(
      ':',
    );
    expect(new Registry(modules).getComponent(module, 'modal', id)).toBeDefined();
  });

  it('reste sous la limite de 100 commandes', () => {
    expect(new Registry(modules).commandsPayload().length).toBeLessThanOrEqual(100);
  });
});
