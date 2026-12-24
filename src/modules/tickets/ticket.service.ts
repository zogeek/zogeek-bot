import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { DISCORD_TRANSACTION, prisma } from '../../database/client';
import type { Ticket } from '../../generated/prisma/client';
import { DAY_MS } from '../../lib/duration';

/**
 * Un membre peut fermer lui-même son ticket, mais le salon reste jusqu'à ce que l'équipe le
 * supprime : sans limite, il remplirait le serveur de salons (500 au maximum).
 */
export const MAX_TICKETS_PER_DAY = 5;

export const NOT_A_TICKET =
  "Ce salon n'est pas un ticket. Lance cette commande dans le salon d'un ticket.";

/** Ouvre un ticket. Un membre ne peut en avoir qu'un ouvert à la fois. */
export async function openTicket(options: {
  guildId: string;
  ownerId: string;
  subject: string;
  channelExists: (channelId: string) => boolean;
  createChannel: (number: number) => Promise<{ id: string; delete: () => Promise<unknown> }>;
}): Promise<Ticket> {
  const { guildId, ownerId, subject, channelExists, createChannel } = options;
  // Crée la ligne GuildConfig au besoin : elle sert de verrou ci-dessous.
  await getGuildSettings(guildId);
  let channel: Awaited<ReturnType<typeof createChannel>> | undefined;

  try {
    return await prisma.$transaction(async (tx) => {
      // Une ouverture à la fois par serveur : numéros uniques et pas de double ticket.
      await tx.$queryRaw`
        SELECT "id" FROM "GuildConfig" WHERE "guildId" = ${guildId} FOR UPDATE`;

      const opened = await tx.ticket.findMany({ where: { guildId, ownerId, closedAt: null } });
      const current = opened.find((ticket) => channelExists(ticket.channelId));
      if (current)
        throw new UserError(
          `Tu as déjà un ticket ouvert : <#${current.channelId}>. Continue là-bas, ou ferme-le d'abord.`,
        );
      // Salon supprimé pendant que le bot était éteint.
      await tx.ticket.updateMany({
        where: { id: { in: opened.map((ticket) => ticket.id) } },
        data: { closedAt: new Date() },
      });

      const today = await tx.ticket.count({
        where: { guildId, ownerId, createdAt: { gt: new Date(Date.now() - DAY_MS) } },
      });
      if (today >= MAX_TICKETS_PER_DAY) {
        throw new UserError(
          `Tu as ouvert ${MAX_TICKETS_PER_DAY} tickets en 24 heures, c'est le maximum. Réessaie demain.`,
          '⏰',
        );
      }

      const last = await tx.ticket.aggregate({ where: { guildId }, _max: { number: true } });
      const number = (last._max.number ?? 0) + 1;
      channel = await createChannel(number);
      return tx.ticket.create({
        data: { guildId, ownerId, subject, number, channelId: channel.id },
      });
    }, DISCORD_TRANSACTION);
  } catch (error) {
    // Ne pas laisser un salon que la base ne connaît pas.
    await channel?.delete().catch((deleteError: unknown) => {
      logger.warn({ err: deleteError, guildId }, 'Salon de ticket orphelin');
    });
    throw error;
  }
}

export async function getTicket(guildId: string, channelId: string): Promise<Ticket> {
  const ticket = await prisma.ticket.findFirst({ where: { guildId, channelId } });
  if (!ticket) throw new UserError(NOT_A_TICKET);
  return ticket;
}

/** Ferme le ticket. Si `apply` échoue, il reste ouvert. */
export async function closeTicket(
  ticket: Ticket,
  closedBy: string,
  apply: () => Promise<unknown>,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.ticket.updateMany({
      where: { id: ticket.id, closedAt: null },
      data: { closedAt: new Date(), closedBy },
    });
    if (count === 0)
      throw new UserError("Ce ticket est déjà fermé. L'équipe peut le rouvrir ou le supprimer.");
    await apply();
  }, DISCORD_TRANSACTION);
}

export async function reopenTicket(ticket: Ticket, apply: () => Promise<unknown>): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.ticket.updateMany({
      where: { id: ticket.id, closedAt: { not: null } },
      data: { closedAt: null, closedBy: null },
    });
    if (count === 0) throw new UserError('Ce ticket est déjà ouvert. Tu peux y écrire.');
    await apply();
  }, DISCORD_TRANSACTION);
}

export async function claimTicket(ticket: Ticket, userId: string): Promise<void> {
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticket.id, claimedBy: null, closedAt: null },
    data: { claimedBy: userId },
  });
  if (count === 0)
    throw new UserError(
      'Ce ticket est déjà pris en charge ou fermé. Regarde les derniers messages du salon.',
    );
}

/** Le salon a été supprimé : le membre doit pouvoir ouvrir un autre ticket. */
export async function forgetChannel(channelId: string): Promise<void> {
  await prisma.ticket.updateMany({
    where: { channelId, closedAt: null },
    data: { closedAt: new Date() },
  });
}
