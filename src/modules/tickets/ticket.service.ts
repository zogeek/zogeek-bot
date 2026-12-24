import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { discordTransaction, prisma } from '../../database/client';
import type { Prisma, Ticket } from '../../generated/prisma/client';
import { DAY_MS } from '../../lib/duration';

/**
 * Un membre peut fermer lui-même son ticket, mais le salon reste jusqu'à ce que l'équipe le
 * supprime : sans limite, il remplirait le serveur de salons (500 au maximum).
 */
export const MAX_TICKETS_PER_DAY = 5;

export const NOT_A_TICKET =
  "Ce salon n'est pas un ticket. Lance cette commande dans le salon d'un ticket.";

interface Opening {
  guildId: string;
  ownerId: string;
  channelExists: (channelId: string) => boolean;
}

/**
 * Refuse un membre qui a déjà un ticket, ou trop de tickets du jour. Appelé dès le clic, pour ne
 * pas lui faire remplir un formulaire pour rien, puis sous verrou au moment de créer le ticket.
 */
export async function assertCanOpen(
  { guildId, ownerId, channelExists }: Opening,
  tx: Prisma.TransactionClient = prisma,
): Promise<void> {
  const opened = await tx.ticket.findMany({ where: { guildId, ownerId, closedAt: null } });
  const current = opened.find((ticket) => channelExists(ticket.channelId));
  if (current)
    throw new UserError(
      `Tu as déjà un ticket ouvert : <#${current.channelId}>. Continue là-bas, ou ferme-le d'abord.`,
    );
  const today = await tx.ticket.count({
    where: { guildId, ownerId, createdAt: { gt: new Date(Date.now() - DAY_MS) } },
  });
  if (today >= MAX_TICKETS_PER_DAY) {
    throw new UserError(
      `Tu as ouvert ${MAX_TICKETS_PER_DAY} tickets en 24 heures, c'est le maximum. Réessaie demain.`,
      '⏰',
    );
  }
}

/**
 * Ouvre un ticket. Un membre ne peut en avoir qu'un ouvert à la fois. Si `welcome`, qui prévient
 * l'équipe et pose les boutons, échoue, rien n'est gardé : le membre peut recommencer.
 */
export async function openTicket<Channel extends { id: string; delete: () => Promise<unknown> }>(
  options: Opening & {
    subject: string;
    createChannel: (number: number) => Promise<Channel>;
    welcome?: (channel: Channel) => Promise<unknown>;
  },
): Promise<Ticket> {
  const { guildId, ownerId, subject, createChannel, welcome } = options;
  let channel: Channel | undefined;

  try {
    return await discordTransaction(async (tx) => {
      // Une ouverture à la fois par serveur : numéros uniques et pas de double ticket.
      // Pas en bloquant GuildConfig : l'équipe ne pourrait plus rien régler en attendant Discord.
      const lock = `ticket:${guildId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;

      await assertCanOpen(options, tx);
      // Salon supprimé pendant que le bot était éteint.
      await tx.ticket.updateMany({
        where: { guildId, ownerId, closedAt: null },
        data: { closedAt: new Date() },
      });

      const last = await tx.ticket.aggregate({ where: { guildId }, _max: { number: true } });
      const number = (last._max.number ?? 0) + 1;
      channel = await createChannel(number);
      const ticket = await tx.ticket.create({
        data: { guildId, ownerId, subject, number, channelId: channel.id },
      });
      await welcome?.(channel);
      return ticket;
    });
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
  await discordTransaction(async (tx) => {
    const { count } = await tx.ticket.updateMany({
      where: { id: ticket.id, closedAt: null },
      data: { closedAt: new Date(), closedBy },
    });
    if (count === 0)
      throw new UserError("Ce ticket est déjà fermé. L'équipe peut le rouvrir ou le supprimer.");
    await apply();
  });
}

export async function reopenTicket(ticket: Ticket, apply: () => Promise<unknown>): Promise<void> {
  await discordTransaction(async (tx) => {
    const { count } = await tx.ticket.updateMany({
      where: { id: ticket.id, closedAt: { not: null } },
      data: { closedAt: null, closedBy: null },
    });
    if (count === 0) throw new UserError('Ce ticket est déjà ouvert. Tu peux y écrire.');
    await apply();
  });
}

export async function claimTicket(ticket: Ticket, userId: string): Promise<void> {
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticket.id, claimedBy: null, closedAt: null },
    data: { claimedBy: userId },
  });
  if (count > 0) return;
  const current = await prisma.ticket.findUnique({ where: { id: ticket.id } });
  if (!current?.claimedBy || current.closedAt) {
    throw new UserError("Ce ticket est fermé. Rouvre-le d'abord avec le bouton **Rouvrir**.");
  }
  throw new UserError(
    current.claimedBy === userId
      ? "Tu t'occupes déjà de ce ticket. Réponds directement dans ce salon."
      : `<@${current.claimedBy}> s'occupe déjà de ce ticket. Vois avec cette personne si tu veux aider.`,
  );
}

/** Le salon a été supprimé : le membre doit pouvoir ouvrir un autre ticket. */
export async function forgetChannel(channelId: string): Promise<void> {
  await prisma.ticket.updateMany({
    where: { channelId, closedAt: null },
    data: { closedAt: new Date() },
  });
}
