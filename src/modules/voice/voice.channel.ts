import {
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type Client,
  type Guild,
  type GuildMember,
  type VoiceChannel,
  type VoiceState,
} from 'discord.js';

import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { BurstLimiter, RateLimiter } from '../../core/rate-limiter';
import { prisma } from '../../database/client';
import { categoryWithRoom } from '../../lib/channels';
import { MINUTE_MS } from '../../lib/duration';
import { cut, formatDuration } from '../../lib/format';
import { sendPrivate } from '../../lib/private-message';
import { grantable, hubProblem, initialOverwrites, readOverwrites } from './voice.permissions';
import { forgetVoice, openVoice, releaseVoice } from './voice.service';

export const VOICE_MODULE = 'voice';
export const DEFAULT_NAME = '🔊 Salon de {pseudo}';
/** Limite de Discord. */
const MAX_NAME = 100;
/** Entrer et sortir sans arrêt créerait et supprimerait des salons à la chaîne. */
const joins = new BurstLimiter(3, MINUTE_MS);
/** Rien ne s'affiche dans un salon vocal : expliquer un échec en privé, sans se répéter. */
const explanations = new RateLimiter();

export async function explain(member: GuildMember, text: string): Promise<void> {
  if (explanations.hit(`${member.guild.id}:${member.id}`, 5 * MINUTE_MS) > 0) return;
  await sendPrivate(member, `${text}\n**Serveur :** ${member.guild.name}`);
}

export function fillName(template: string | null, member: GuildMember): string {
  const name = (template ?? DEFAULT_NAME).replaceAll('{pseudo}', () => member.displayName);
  return cut(name, MAX_NAME);
}

/** @everyone ne peut pas parler : ce serait aussi le cas dans les salons créés. */
export function isMuted(hub: VoiceChannel): boolean {
  return !hub.permissionsFor(hub.guild.roles.everyone).has(PermissionFlagsBits.Speak);
}

/** Les bots ne comptent pas : un bot de musique garderait le salon ouvert pour rien. */
function isEmpty(guild: Guild, channelId: string): boolean {
  return !guild.voiceStates.cache.some(
    (state) => state.channelId === channelId && !state.member?.user.bot,
  );
}

function releaseIfEmpty(guild: Guild, channelId: string): Promise<boolean> {
  return releaseVoice(
    channelId,
    () => isEmpty(guild, channelId),
    async () => {
      try {
        await guild.channels.cache.get(channelId)?.delete('Salon vocal temporaire vide');
      } catch (error) {
        if (!hasCode(error, RESTJSONErrorCodes.UnknownChannel)) throw error;
      }
    },
  );
}

async function createVoiceChannel(
  hub: VoiceChannel,
  owner: GuildMember,
  template: string | null,
): Promise<VoiceChannel> {
  const problem = hubProblem(hub);
  if (problem) throw new UserError(problem);
  const { guild } = hub;
  return guild.channels.create({
    name: fillName(template, owner),
    type: ChannelType.GuildVoice,
    parent: categoryWithRoom(hub.parent),
    bitrate: hub.bitrate,
    reason: `Salon vocal temporaire de ${owner.user.tag}`,
    permissionOverwrites: initialOverwrites(readOverwrites(hub), {
      ownerId: owner.id,
      botId: guild.client.user.id,
      allowed: grantable(guild),
    }),
  });
}

/** Crée le salon du membre qui vient d'entrer dans le salon de création, et l'y déplace. */
async function openFromHub(
  hub: VoiceChannel,
  member: GuildMember,
  template: string | null,
): Promise<void> {
  const { guild } = hub;
  const waitMs = joins.hit(`${guild.id}:${member.id}`);
  if (waitMs > 0) {
    await member.voice.disconnect('Trop de salons vocaux créés à la suite');
    await explain(
      member,
      `⏰ Tu as créé plusieurs salons vocaux à la suite. Réessaie dans **${formatDuration(waitMs)}**.`,
    );
    return;
  }
  const voice = await openVoice({
    guildId: guild.id,
    ownerId: member.id,
    hubId: hub.id,
    channelExists: (id) => guild.channels.cache.has(id),
    createChannel: () => createVoiceChannel(hub, member, template),
  }).catch(async (error: unknown) => {
    await explain(
      member,
      "❌ Je n'ai pas pu créer ton salon vocal. Préviens l'équipe : `/voicehub view` montre ce qui me bloque.",
    );
    throw error;
  });
  try {
    await member.voice.setChannel(voice.channelId, 'Salon vocal temporaire');
  } catch (error) {
    await releaseIfEmpty(guild, voice.channelId);
    // Il est parti avant la fin de la création.
    if (!hasCode(error, RESTJSONErrorCodes.TargetUserIsNotConnectedToVoice)) throw error;
  }
}

/**
 * Le départ est traité avant l'arrivée : un membre qui passe de son salon au salon de création
 * ne doit pas être renvoyé dans l'ancien pendant sa suppression.
 */
export async function handleVoiceState(before: VoiceState, after: VoiceState): Promise<void> {
  if (before.channelId === after.channelId) return;
  const { guild, member, channel } = after;
  if (before.channelId) {
    try {
      await releaseIfEmpty(guild, before.channelId);
    } catch (error) {
      logger.warn({ err: error, guildId: guild.id }, 'Salon vocal temporaire non supprimé');
    }
  }
  if (!member || member.user.bot || channel?.type !== ChannelType.GuildVoice) return;
  const { config, disabledModules } = await getGuildSettings(guild.id);
  if (config.voiceHub !== channel.id || disabledModules.has(VOICE_MODULE)) return;
  await openFromHub(channel, member, config.voiceName);
}

/** Supprime les salons restés vides, par exemple pendant que le bot était éteint. */
export async function cleanVoices(client: Client<true>, now = new Date()): Promise<void> {
  const voices = await prisma.tempVoice.findMany({
    where: {
      guildId: { in: [...client.guilds.cache.keys()] },
      // Un salon tout juste créé est vide le temps d'y déplacer son propriétaire.
      createdAt: { lt: new Date(now.getTime() - MINUTE_MS) },
    },
  });
  for (const { channelId, guildId } of voices) {
    const guild = client.guilds.cache.get(guildId);
    // Pendant une panne de Discord, les salons semblent tous absents ou vides.
    if (!guild?.available) continue;
    try {
      if (guild.channels.cache.has(channelId)) await releaseIfEmpty(guild, channelId);
      else await forgetVoice(channelId);
    } catch (error) {
      logger.warn({ err: error, guildId, channelId }, 'Salon vocal temporaire non supprimé');
    }
  }
}

function hasCode(error: unknown, code: RESTJSONErrorCodes): boolean {
  return error instanceof DiscordAPIError && error.code === code;
}
