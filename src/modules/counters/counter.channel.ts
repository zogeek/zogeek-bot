import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
  type CategoryChannel,
  type Guild,
  type GuildBasedChannel,
  type VoiceChannel,
} from 'discord.js';

import { UserError } from '../../core/errors';
import { categoryWithRoom } from '../../lib/channels';
import { missingPermissions } from '../../lib/permissions';
import {
  copyOverwrites,
  grant,
  grantable,
  lockedOverwrites,
  readOverwrites,
} from '../voice/voice.permissions';

const { Connect, ManageChannels, ManageRoles, ViewChannel } = PermissionFlagsBits;
/** Discord demande « Se connecter » pour modifier un salon vocal. */
const BOT_ACCESS = ViewChannel | Connect | ManageChannels;

/** Raison pour laquelle le bot ne peut pas renommer ce salon ou créer dans cette catégorie. */
export function counterProblem(channel: GuildBasedChannel): string | null {
  const { me } = channel.guild.members;
  const missing = me ? channel.permissionsFor(me).missing(BOT_ACCESS) : [];
  if (missing.length === 0) return null;
  return `Je ne peux pas modifier ${channel}. ${missingPermissions(missing)}`;
}

/** Refuse avant de créer quoi que ce soit si Discord n'accepterait pas le salon. */
export function assertCanCreate(guild: Guild, category: CategoryChannel | null): void {
  const missing = guild.members.me?.permissions.missing(BOT_ACCESS | ManageRoles) ?? [];
  if (missing.length > 0) throw new UserError(missingPermissions(missing, 'serveur'));
  if (!category) return;
  const problem = counterProblem(category);
  if (problem) throw new UserError(problem);
  if (!categoryWithRoom(category)) {
    throw new UserError(
      `La catégorie ${category} est pleine : Discord y limite le nombre de salons. Choisis-en une autre.`,
    );
  }
}

/** Salon vocal que personne ne peut rejoindre, visible par ceux qui voient sa catégorie. */
export function createCounterChannel(
  guild: Guild,
  options: { name: string; category: CategoryChannel | null; reason: string },
): Promise<VoiceChannel> {
  const { name, category, reason } = options;
  // Des permissions données à la création remplacent celles de la catégorie : les recopier,
  // sinon un compteur rangé dans une catégorie privée serait visible par tous.
  const inherited = category ? copyOverwrites(readOverwrites(category), grantable(guild)) : [];
  const closed = lockedOverwrites(inherited, guild.id, []);
  return guild.channels.create({
    name,
    type: ChannelType.GuildVoice,
    parent: category?.id,
    reason,
    permissionOverwrites: grant(closed, guild.client.user.id, OverwriteType.Member, BOT_ACCESS),
  });
}
