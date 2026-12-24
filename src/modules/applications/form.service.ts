import { escapeMarkdown } from 'discord.js';

import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { prisma } from '../../database/client';
import {
  ApplicationStatus,
  type ApplicationForm,
  type Prisma,
} from '../../generated/prisma/client';
import { matches, simplify } from '../../lib/search';

export const MAX_FORMS = 10;
/** Un formulaire de Discord n'a pas plus de cinq champs. */
export const MAX_QUESTIONS = 5;
/** Limite de Discord pour la description d'un champ. */
export const MAX_QUESTION = 100;

export interface FormText {
  name: string;
  /** Une question par ligne. */
  questions: string;
}

const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ');

function clean(text: FormText) {
  const name = oneLine(text.name);
  const questions = text.questions
    .split(/[\r\n]+/)
    .map(oneLine)
    .filter(Boolean);
  if (!name) throw new UserError('Le nom du poste ne peut pas être vide.');
  if (questions.length === 0) {
    throw new UserError('Il faut au moins une question. Écris-en une par ligne.');
  }
  if (questions.length > MAX_QUESTIONS) {
    throw new UserError(
      `Tu as écrit ${questions.length} questions, et Discord en accepte ${MAX_QUESTIONS} au plus. Écris-en une par ligne, sans retour à la ligne au milieu.`,
    );
  }
  const long = questions.findIndex((question) => question.length > MAX_QUESTION);
  if (long >= 0) {
    throw new UserError(
      `La question ${long + 1} est trop longue : ${MAX_QUESTION} caractères au plus. Raccourcis-la.`,
    );
  }
  return { name, key: simplify(name), questions };
}

/** Une écriture à la fois par serveur : sinon, deux ajouts simultanés dépasseraient la limite. */
async function locked<T>(
  guildId: string,
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  // Crée la ligne GuildConfig au besoin : elle sert de verrou.
  await getGuildSettings(guildId);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "GuildConfig" WHERE "guildId" = ${guildId} FOR UPDATE`;
    return run(tx);
  });
}

async function assertFree(
  tx: Prisma.TransactionClient,
  guildId: string,
  key: string,
  ownId?: string,
): Promise<void> {
  const same = await tx.applicationForm.findUnique({ where: { guildId_key: { guildId, key } } });
  if (same && same.id !== ownId) {
    throw new UserError(
      `Le poste **${escapeMarkdown(same.name)}** existe déjà. Change-le avec \`/applications edit\`, ou choisis un autre nom.`,
    );
  }
}

export async function createForm(guildId: string, text: FormText): Promise<ApplicationForm> {
  const data = clean(text);
  return locked(guildId, async (tx) => {
    await assertFree(tx, guildId, data.key);
    if ((await tx.applicationForm.count({ where: { guildId } })) >= MAX_FORMS) {
      throw new UserError(
        `Il y a déjà ${MAX_FORMS} postes, le maximum. Supprimes-en un avec \`/applications delete\`.`,
      );
    }
    return tx.applicationForm.create({ data: { guildId, ...data } });
  });
}

/** `version` : celle affichée dans le formulaire, pour ne pas écraser le travail d'un autre. */
export async function updateForm(
  guildId: string,
  id: string,
  version: number,
  text: FormText,
): Promise<ApplicationForm> {
  const data = clean(text);
  return locked(guildId, async (tx) => {
    const current = await tx.applicationForm.findFirst({ where: { id, guildId } });
    if (!current) {
      throw new UserError("Ce poste vient d'être supprimé. Recrée-le avec `/applications create`.");
    }
    if (current.version !== version) {
      throw new UserError(
        "Quelqu'un d'autre a modifié ce poste pendant que tu écrivais. Relance `/applications edit` pour partir de son texte.",
      );
    }
    await assertFree(tx, guildId, data.key, id);
    return tx.applicationForm.update({
      where: { id },
      data: { ...data, version: { increment: 1 } },
    });
  });
}

/** Change le rôle ou l'ouverture, sans gêner un membre qui remplit le formulaire. */
export async function setForm(
  { id }: ApplicationForm,
  data: { roleId: string | null } | { open: boolean },
): Promise<void> {
  const { count } = await prisma.applicationForm.updateMany({ where: { id }, data });
  if (count === 0) {
    throw new UserError("Ce poste vient d'être supprimé. Recrée-le avec `/applications create`.");
  }
}

/** Les candidatures déjà reçues restent. Renvoie le nombre de celles qui attendent une réponse. */
export async function deleteForm({ id }: ApplicationForm): Promise<number> {
  return prisma.$transaction(async (tx) => {
    // Avant de compter : une candidature en cours d'envoi se termine d'abord.
    await tx.$queryRaw`SELECT "id" FROM "ApplicationForm" WHERE "id" = ${id} FOR UPDATE`;
    const pending = await tx.application.count({
      where: { formId: id, status: ApplicationStatus.PENDING },
    });
    const { count } = await tx.applicationForm.deleteMany({ where: { id } });
    if (count === 0) {
      throw new UserError('Ce poste est déjà supprimé. Il ne reste rien à faire.');
    }
    return pending;
  });
}

/**
 * Poste portant ce nom, sans tenir compte des accents ni des majuscules. `onlyOpen` : pour un
 * membre, à qui la liste ne propose que les postes ouverts.
 */
export async function getForm(
  guildId: string,
  name: string,
  { onlyOpen = false } = {},
): Promise<ApplicationForm> {
  const key = simplify(oneLine(name));
  const form = await prisma.applicationForm.findUnique({
    where: { guildId_key: { guildId, key } },
  });
  if (form) return form;
  // Sans rien à proposer, « choisis dans la liste » serait une impasse.
  const forms = await prisma.applicationForm.findMany({
    where: { guildId },
    select: { open: true },
  });
  if (onlyOpen && forms.length > 0 && !forms.some(({ open }) => open)) {
    throw new UserError(
      "Aucune candidature n'est ouverte en ce moment. Demande à l'équipe si elles vont rouvrir.",
    );
  }
  throw new UserError(
    forms.length > 0
      ? "Ce poste n'existe pas. Choisis-en un dans la liste."
      : "Aucun poste n'est proposé sur ce serveur. L'équipe peut en ajouter avec `/applications create`.",
  );
}

export function listForms(guildId: string) {
  return prisma.applicationForm.findMany({
    where: { guildId },
    orderBy: { key: 'asc' },
    include: {
      _count: { select: { applications: { where: { status: ApplicationStatus.PENDING } } } },
    },
  });
}

/** Noms à proposer pendant la frappe. */
export async function searchForms(
  guildId: string,
  search: string,
  onlyOpen: boolean,
): Promise<string[]> {
  const forms = await prisma.applicationForm.findMany({
    where: { guildId, ...(onlyOpen && { open: true }) },
    orderBy: { key: 'asc' },
    select: { name: true },
  });
  return forms.map(({ name }) => name).filter((name) => matches(name, search));
}
