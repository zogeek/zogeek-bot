import {
  DiscordAPIError,
  EmbedBuilder,
  RESTJSONErrorCodes,
  type Client,
  type Guild,
  type GuildBasedChannel,
} from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { BurstLimiter } from '../../core/rate-limiter';
import { prisma } from '../../database/client';
import { Colors } from '../../lib/colors';
import { isForbidden } from '../../lib/discord-errors';
import { MINUTE_MS } from '../../lib/duration';
import { LatestRunner } from '../../lib/latest-runner';
import { sendLog } from '../logs/log.service';
import { countAll, counterName } from './count';
import { counterProblem } from './counter.channel';
import { forgetCounter, getCounters } from './counter.service';

export const COUNTERS_MODULE = 'counters';
/** Discord n'accepte que deux changements de nom par salon toutes les 10 minutes. */
export const REFRESH_MS = 10 * MINUTE_MS;

const runner = new LatestRunner();
/** Au-delà, la demande resterait bloquée jusqu'à 10 minutes. */
const renames = new BurstLimiter(2, 10 * MINUTE_MS);
/** Nom demandé et nom gardé par Discord : s'il en retouche un, ne pas le redemander sans fin. */
const kept = new Map<string, { wanted: string; name: string }>();
/** Salons bloqués déjà signalés : l'équipe n'a pas besoin d'un message toutes les 10 minutes. */
const reported = new Set<string>();

export async function forgetChannel(channelId: string): Promise<void> {
  kept.delete(channelId);
  reported.delete(channelId);
  await forgetCounter(channelId);
}

/** Personne n'a lancé de commande : sans ce message, le nombre deviendrait faux en silence. */
async function reportStuck(channel: GuildBasedChannel): Promise<void> {
  if (reported.has(channel.id)) return;
  reported.add(channel.id);
  await sendLog(
    channel.guild,
    new EmbedBuilder()
      .setColor(Colors.danger)
      .setTitle('⚠️ Compteur bloqué')
      .setDescription(
        `${counterProblem(channel) ?? `Discord refuse que je renomme ${channel}. Vérifie les permissions de ce salon.`}\n` +
          'Son nombre ne change plus. Il reprendra tout seul une fois la permission rendue.',
      ),
  );
}

async function rename(channel: GuildBasedChannel, wanted: string): Promise<void> {
  if (channel.isThread()) return;
  const last = kept.get(channel.id);
  if (channel.name === wanted || (last?.wanted === wanted && last.name === channel.name)) return;
  if (counterProblem(channel)) {
    await reportStuck(channel);
    return;
  }
  if (renames.hit(channel.id) > 0) return;
  try {
    const { name } = await channel.setName(wanted, 'Mise à jour du compteur');
    kept.set(channel.id, { wanted, name });
    reported.delete(channel.id);
  } catch (error) {
    if (isForbidden(error)) await reportStuck(channel);
    else if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownChannel)
      await forgetChannel(channel.id);
    else throw error;
  }
}

async function update(guild: Guild): Promise<void> {
  // Pendant une panne de Discord, les salons et les rôles semblent tous absents.
  if (!guild.available) return;
  if ((await getGuildSettings(guild.id)).disabledModules.has(COUNTERS_MODULE)) return;
  const counters = await getCounters(guild.id);
  if (counters.length === 0) return;
  const count = await countAll(guild, counters);
  for (const counter of counters) {
    try {
      const channel = guild.channels.cache.get(counter.channelId);
      if (!channel) {
        // Supprimé pendant que le bot était éteint. Une panne a pu commencer entre-temps.
        if (guild.available) await forgetChannel(counter.channelId);
        continue;
      }
      const value = count(counter);
      if (value !== null) await rename(channel, counterName(counter.template, value));
    } catch (error) {
      // Un compteur en échec ne doit pas bloquer les suivants.
      logger.warn({ err: error, ...counter }, 'Compteur non mis à jour');
    }
  }
}

/** Met les noms à jour. Une mise à jour à la fois par serveur, la dernière voyant l'état actuel. */
export function refreshCounters(guild: Guild): Promise<void> {
  return runner.run(guild.id, () => update(guild));
}

export async function refreshAll(client: Client<true>): Promise<void> {
  const rows = await prisma.counter.findMany({
    where: { guildId: { in: [...client.guilds.cache.keys()] } },
    distinct: ['guildId'],
    select: { guildId: true },
  });
  for (const { guildId } of rows) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) continue;
    try {
      await refreshCounters(guild);
    } catch (error) {
      logger.error({ err: error, guildId }, 'Compteurs non mis à jour');
    }
  }
}
