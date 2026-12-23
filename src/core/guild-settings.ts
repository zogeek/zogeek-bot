import type { GuildConfig } from '../generated/prisma/client';
import { prisma } from '../database/client';
import type { BotModule } from './module';

interface GuildSettings {
  config: GuildConfig;
  disabledModules: ReadonlySet<string>;
}

/**
 * Cache en mémoire, lu à chaque événement. Il suppose une seule instance du bot :
 * toute écriture dans GuildConfig ou DisabledModule doit passer par ce fichier.
 */
const cache = new Map<string, Promise<GuildSettings>>();

export function getGuildSettings(guildId: string): Promise<GuildSettings> {
  const cached = cache.get(guildId);
  if (cached) return cached;

  const loading = load(guildId);
  cache.set(guildId, loading);
  // Ne pas garder un échec en cache : le prochain appel réessaiera.
  loading.catch(() => {
    if (cache.get(guildId) === loading) cache.delete(guildId);
  });
  return loading;
}

export async function isModuleEnabled(guildId: string, module: BotModule): Promise<boolean> {
  if (module.core) return true;
  return !(await getGuildSettings(guildId)).disabledModules.has(module.name);
}

export async function setModuleEnabled(
  guildId: string,
  module: string,
  enabled: boolean,
): Promise<void> {
  if (enabled) {
    await prisma.disabledModule.deleteMany({ where: { guildId, module } });
  } else {
    await prisma.disabledModule.createMany({ data: { guildId, module }, skipDuplicates: true });
  }
  cache.delete(guildId);
}

export async function updateGuildConfig(
  guildId: string,
  data: Partial<Omit<GuildConfig, 'id' | 'guildId' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  await prisma.guildConfig.upsert({
    where: { guildId },
    update: data,
    create: { guildId, ...data },
  });
  cache.delete(guildId);
}

async function load(guildId: string): Promise<GuildSettings> {
  await prisma.guildConfig.createMany({ data: { guildId }, skipDuplicates: true });
  const [config, disabled] = await Promise.all([
    prisma.guildConfig.findUniqueOrThrow({ where: { guildId } }),
    prisma.disabledModule.findMany({ where: { guildId }, select: { module: true } }),
  ]);
  return { config, disabledModules: new Set(disabled.map((row) => row.module)) };
}
