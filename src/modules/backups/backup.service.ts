import type { Client, Guild } from 'discord.js';

import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { prisma } from '../../database/client';
import { DAY_MS } from '../../lib/duration';
import { snapshotSchema, takeSnapshot, type Snapshot } from './snapshot';

export const BACKUPS_MODULE = 'backups';
export const MAX_MANUAL = 10;
export const MAX_AUTOMATIC = 7;

/** `createdBy` vide : sauvegarde automatique. */
export async function createBackup(guild: Guild, createdBy: string | null) {
  if (createdBy) {
    const count = await prisma.backup.count({ where: { guildId: guild.id, automatic: false } });
    if (count >= MAX_MANUAL) {
      throw new UserError(
        `Ce serveur a déjà ${MAX_MANUAL} sauvegardes manuelles. Supprimes-en une avec \`/backup delete\`.`,
      );
    }
  }
  // Salons tenus par le bot (tickets, vocaux, compteurs) : recréés, il ne les gérerait plus.
  const query = { where: { guildId: guild.id }, select: { channelId: true } };
  const [tickets, voices, counters] = await Promise.all([
    prisma.ticket.findMany(query),
    prisma.tempVoice.findMany(query),
    prisma.counter.findMany(query),
  ]);
  const ignored = new Set([...tickets, ...voices, ...counters].map(({ channelId }) => channelId));
  const data = takeSnapshot(guild, ignored);
  await prisma.backup.create({
    data: { guildId: guild.id, automatic: createdBy === null, createdBy, data },
  });
  return { roles: data.roles.length, channels: data.channels.length };
}

export function getBackups(guildId: string) {
  return prisma.backup.findMany({
    where: { guildId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, automatic: true, createdBy: true, createdAt: true },
  });
}

export async function getSnapshot(guildId: string, id: string): Promise<Snapshot> {
  const backup = await prisma.backup.findFirst({ where: { id, guildId } });
  if (!backup) throw new UserError('Cette sauvegarde est inconnue. Choisis-en une dans la liste.');
  return snapshotSchema.parse(backup.data);
}

export async function deleteBackup(guildId: string, id: string): Promise<void> {
  const { count } = await prisma.backup.deleteMany({ where: { id, guildId } });
  if (count === 0)
    throw new UserError('Cette sauvegarde est inconnue. Choisis-en une dans la liste.');
}

/** Une sauvegarde par jour et par serveur ; seules les plus récentes sont gardées. */
export async function runAutomaticBackups(client: Client<true>, now = new Date()): Promise<void> {
  for (const guild of client.guilds.cache.values()) {
    try {
      const { disabledModules } = await getGuildSettings(guild.id);
      if (disabledModules.has(BACKUPS_MODULE) || !guild.available) continue;
      const where = { guildId: guild.id, automatic: true };
      const last = await prisma.backup.findFirst({ where, orderBy: { createdAt: 'desc' } });
      if (last && now.getTime() - last.createdAt.getTime() < DAY_MS) continue;

      await createBackup(guild, null);
      const old = await prisma.backup.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: MAX_AUTOMATIC,
        select: { id: true },
      });
      await prisma.backup.deleteMany({ where: { id: { in: old.map((backup) => backup.id) } } });
    } catch (error) {
      // Un serveur en échec ne doit pas priver les autres de leur sauvegarde.
      logger.error({ err: error, guildId: guild.id }, 'Sauvegarde automatique échouée');
    }
  }
}
