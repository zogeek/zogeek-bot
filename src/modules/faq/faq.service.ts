import { escapeMarkdown } from 'discord.js';

import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { prisma } from '../../database/client';
import type { FaqEntry, Prisma } from '../../generated/prisma/client';
import { paginate } from '../../lib/pagination';
import { matches, simplify } from '../../lib/search';

export const MAX_ENTRIES = 100;

export interface FaqText {
  name: string;
  content: string;
}

function clean({ name, content }: FaqText) {
  const text = { name: name.trim().replace(/\s+/g, ' '), content: content.trim() };
  if (!text.name || !text.content)
    throw new UserError('Le nom et la réponse ne peuvent pas être vides. Remplis les deux.');
  return { ...text, key: simplify(text.name) };
}

async function assertFree(
  tx: Prisma.TransactionClient,
  guildId: string,
  key: string,
  ownId?: string,
): Promise<void> {
  const same = await tx.faqEntry.findUnique({ where: { guildId_key: { guildId, key } } });
  if (same && same.id !== ownId) {
    throw new UserError(
      `La réponse **${escapeMarkdown(same.name)}** existe déjà. Change-la avec \`/faqs edit\`, ou choisis un autre nom.`,
    );
  }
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

export async function createEntry(guildId: string, text: FaqText): Promise<FaqEntry> {
  const data = clean(text);
  return locked(guildId, async (tx) => {
    await assertFree(tx, guildId, data.key);
    if ((await tx.faqEntry.count({ where: { guildId } })) >= MAX_ENTRIES) {
      throw new UserError(
        `Il y a déjà ${MAX_ENTRIES} réponses, le maximum. Supprimes-en une avec \`/faqs delete\`.`,
      );
    }
    return tx.faqEntry.create({ data: { guildId, ...data } });
  });
}

/** `version` : celle affichée dans le formulaire, pour ne pas écraser le travail d'un autre. */
export async function updateEntry(
  guildId: string,
  id: string,
  version: number,
  text: FaqText,
): Promise<FaqEntry> {
  const data = clean(text);
  return locked(guildId, async (tx) => {
    const current = await tx.faqEntry.findFirst({ where: { id, guildId } });
    if (!current)
      throw new UserError("Cette réponse vient d'être supprimée. Recrée-la avec `/faqs create`.");
    if (current.version !== version) {
      throw new UserError(
        "Quelqu'un d'autre a modifié cette réponse pendant que tu écrivais. Relance `/faqs edit` pour partir de son texte.",
      );
    }
    await assertFree(tx, guildId, data.key, id);
    return tx.faqEntry.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
  });
}

export async function deleteEntry(guildId: string, name: string): Promise<FaqEntry> {
  const entry = await getEntry(guildId, name);
  const { count } = await prisma.faqEntry.deleteMany({ where: { id: entry.id } });
  if (count === 0)
    throw new UserError('Cette réponse est déjà supprimée. Il ne reste rien à faire.');
  return entry;
}

/** Réponse portant ce nom, sans tenir compte des accents ni des majuscules. */
export async function getEntry(guildId: string, name: string): Promise<FaqEntry> {
  const key = simplify(name.trim().replace(/\s+/g, ' '));
  const entry = await prisma.faqEntry.findUnique({ where: { guildId_key: { guildId, key } } });
  if (!entry) {
    // Sans aucune réponse, Discord ne propose rien : « choisis dans la liste » serait une impasse.
    const any = await prisma.faqEntry.count({ where: { guildId } });
    throw new UserError(
      any > 0
        ? "Cette réponse n'existe pas. Choisis-en une dans la liste."
        : "Aucune réponse n'est enregistrée sur ce serveur. L'équipe peut en ajouter avec `/faqs create`.",
    );
  }
  return entry;
}

/** Noms à proposer pendant la frappe. */
export async function searchNames(guildId: string, search: string, limit: number) {
  const entries = await prisma.faqEntry.findMany({
    where: { guildId },
    orderBy: { key: 'asc' },
    select: { name: true },
  });
  return entries
    .map(({ name }) => name)
    .filter((name) => matches(name, search))
    .slice(0, limit);
}

export async function listEntries(guildId: string, size: number, page: number) {
  const total = await prisma.faqEntry.count({ where: { guildId } });
  const pages = paginate(total, size, page);
  const entries = await prisma.faqEntry.findMany({
    where: { guildId },
    orderBy: { key: 'asc' },
    skip: pages.skip,
    take: size,
  });
  return { total, pages, entries };
}
