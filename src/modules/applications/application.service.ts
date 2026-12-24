import { TimestampStyles, escapeMarkdown, time } from 'discord.js';

import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { discordTransaction, prisma } from '../../database/client';
import {
  ApplicationStatus,
  type Application,
  type ApplicationForm,
  type Prisma,
} from '../../generated/prisma/client';
import { DAY_MS } from '../../lib/duration';
import { paginate } from '../../lib/pagination';

/** Attente après une réponse avant de candidater de nouveau au même poste. */
export const RETRY_DAYS = 7;
/** Durée de conservation après la réponse. */
export const KEEP_DAYS = 180;

/** Date à partir de laquelle un membre peut candidater de nouveau au même poste. */
export const retryDate = (handledAt: Date) => new Date(handledAt.getTime() + RETRY_DAYS * DAY_MS);

export interface PublishedPost {
  id: string;
  delete: () => Promise<unknown>;
}

/** Refuse une candidature impossible. À appeler aussi avant de faire remplir le formulaire. */
export async function assertMayApply(
  form: ApplicationForm | null,
  userId: string,
  tx: Prisma.TransactionClient = prisma,
): Promise<ApplicationForm> {
  if (!form) {
    throw new UserError("Ce poste n'est plus proposé. Regarde les autres avec `/apply`.");
  }
  const name = `**${escapeMarkdown(form.name)}**`;
  if (!form.open) {
    throw new UserError(
      `Les candidatures pour ${name} sont fermées en ce moment. Regarde les postes ouverts avec \`/apply\`, ou demande à l'équipe si elles vont rouvrir.`,
    );
  }
  const last = await tx.application.findFirst({
    where: { formId: form.id, userId },
    orderBy: { number: 'desc' },
  });
  if (last?.status === ApplicationStatus.PENDING) {
    throw new UserError(
      `Tu as déjà candidaté pour ${name} : c'est la candidature n°${last.number}. L'équipe va y répondre.`,
    );
  }
  const retryAt = last?.handledAt && retryDate(last.handledAt);
  if (retryAt && retryAt > new Date()) {
    throw new UserError(
      `L'équipe a déjà répondu à ta candidature n°${last.number} pour ${name}. Tu pourras en envoyer une autre ${time(retryAt, TimestampStyles.RelativeTime)}.`,
      '⏰',
    );
  }
  return form;
}

/** Poste du formulaire ouvert par le membre, si ses questions sont toujours les mêmes. */
export function assertSameVersion(form: ApplicationForm | null, version: number): void {
  if (form && form.version !== version) {
    throw new UserError(
      "L'équipe a changé ce poste pendant que tu écrivais. Relance `/apply` pour voir les nouvelles questions.",
    );
  }
}

export interface NewApplication {
  guildId: string;
  formId: string;
  version: number;
  userId: string;
  /** Salon de l'équipe. */
  channelId: string;
}

/** Enregistre une candidature, puis la publie. Si Discord refuse, rien n'est gardé. */
export async function addApplication(
  { guildId, formId, version, userId, channelId }: NewApplication,
  publish: (application: Application) => Promise<PublishedPost>,
): Promise<Application> {
  let post: PublishedPost | undefined;
  try {
    return await discordTransaction(async (tx) => {
      // Une à la fois par serveur : numéros uniques, et une seule candidature en attente par poste.
      const lock = `application:${guildId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      // N'empêche que la suppression du poste : l'équipe peut encore le régler.
      await tx.$queryRaw`SELECT "id" FROM "ApplicationForm" WHERE "id" = ${formId} FOR KEY SHARE`;
      const found = await tx.applicationForm.findFirst({ where: { id: formId, guildId } });
      assertSameVersion(found, version);
      const form = await assertMayApply(found, userId, tx);

      const last = await tx.application.aggregate({ where: { guildId }, _max: { number: true } });
      const application = await tx.application.create({
        data: {
          ...{ guildId, formId, userId, channelId },
          position: form.name,
          number: (last._max.number ?? 0) + 1,
        },
      });
      post = await publish(application);
      return tx.application.update({
        where: { id: application.id },
        data: { postId: post.id },
      });
    });
  } catch (error) {
    // Ne pas laisser un message dont les boutons ne marcheraient pas.
    await post?.delete().catch((deleteError: unknown) => {
      logger.warn({ err: deleteError, guildId }, 'Message de candidature orphelin');
    });
    throw error;
  }
}

export async function findApplication(
  guildId: string,
  key: { id: string } | { number: number },
): Promise<Application & { form: ApplicationForm | null }> {
  const application = await prisma.application.findFirst({
    where: { guildId, ...key },
    include: { form: true },
  });
  if (!application) {
    throw new UserError(
      `Cette candidature n'existe pas, ou a été effacée ${KEEP_DAYS} jours après sa réponse. Regarde les numéros avec \`/applications list\`.`,
    );
  }
  return application;
}

/**
 * Enregistre la réponse, puis lance `act` (donner le rôle) : si Discord refuse, rien n'est gardé.
 * `application` porte l'état vu par le modérateur. S'il a changé, quelqu'un d'autre a répondu.
 */
export async function answerApplication(
  { id, number, status: seen }: Application,
  answer: { status: 'ACCEPTED' | 'REJECTED'; handledBy: string; reason?: string | null },
  act: () => Promise<unknown> = () => Promise.resolve(),
): Promise<void> {
  await discordTransaction(
    async (tx) => {
      const { count } = await tx.application.updateMany({
        where: { id, status: seen },
        data: { reason: null, ...answer, handledAt: new Date() },
      });
      if (count === 0) {
        throw new UserError(`Quelqu'un d'autre vient de répondre à la candidature n°${number}.`);
      }
      await act();
    },
    { moderation: true },
  );
}

/** Candidatures précédentes du membre sur ce serveur, tous postes confondus. */
export async function getPast(
  guildId: string,
  userId: string,
): Promise<{ accepted: number; rejected: number }> {
  const rows = await prisma.application.groupBy({
    by: ['status'],
    where: { guildId, userId },
    _count: true,
  });
  const count = (status: ApplicationStatus) =>
    rows.find((row) => row.status === status)?._count ?? 0;
  return {
    accepted: count(ApplicationStatus.ACCEPTED),
    rejected: count(ApplicationStatus.REJECTED),
  };
}

/**
 * Candidatures sans réponse, les plus anciennes d'abord, parmi les salons acceptés par `canSee`.
 * `hidden` : nombre de celles des autres salons.
 */
export async function getPending(
  guildId: string,
  canSee: (channelId: string) => boolean,
  size: number,
  page: number,
) {
  const pending = { guildId, status: ApplicationStatus.PENDING };
  const channels = await prisma.application.groupBy({
    by: ['channelId'],
    where: pending,
    _count: true,
  });
  const visible = channels.map(({ channelId }) => channelId).filter(canSee);
  const where = { ...pending, channelId: { in: visible } };
  const total = await prisma.application.count({ where });
  const hidden = channels
    .filter(({ channelId }) => !visible.includes(channelId))
    .reduce((sum, { _count }) => sum + _count, 0);
  const pages = paginate(total, size, page);
  const applications = await prisma.application.findMany({
    where,
    orderBy: { number: 'asc' },
    skip: pages.skip,
    take: size,
  });
  return { total, hidden, pages, applications };
}

/** Efface les candidatures, longtemps après leur réponse. */
export async function forgetOldApplications(now = new Date()): Promise<number> {
  const { count } = await prisma.application.deleteMany({
    where: {
      status: { not: ApplicationStatus.PENDING },
      handledAt: { lt: new Date(now.getTime() - KEEP_DAYS * DAY_MS) },
    },
  });
  return count;
}
