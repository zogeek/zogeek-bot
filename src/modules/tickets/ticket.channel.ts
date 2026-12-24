import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  OverwriteType,
  PermissionFlagsBits,
  type Guild,
  type GuildMember,
  type Role,
  type TextChannel,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { UserError } from '../../core/errors';
import type { GuildConfig } from '../../generated/prisma/client';
import { categoryWithRoom } from '../../lib/channels';
import { Colors } from '../../lib/colors';
import { noMaskedLinks } from '../../lib/format';
import { missingPermissions } from '../../lib/permissions';
import { NOT_A_TICKET } from './ticket.service';

const MEMBER_ACCESS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
];

const button = (id: string, label: string, emoji: string, style: ButtonStyle) =>
  new ButtonBuilder()
    .setCustomId(customId('tickets', id))
    .setLabel(label)
    .setEmoji(emoji)
    .setStyle(style);

export const openedButtons = () =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    button('claim', 'Prendre en charge', '🙋', ButtonStyle.Primary),
    button('close', 'Fermer', '🔒', ButtonStyle.Secondary),
  );

export const closedButtons = () =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    button('reopen', 'Rouvrir', '🔓', ButtonStyle.Secondary),
    button('delete', 'Supprimer le salon', '🗑️', ButtonStyle.Danger),
  );

export function isStaff(member: GuildMember, config: GuildConfig): boolean {
  return (
    member.permissions.has(PermissionFlagsBits.ManageChannels) ||
    (config.ticketRole !== null && member.roles.cache.has(config.ticketRole))
  );
}

/** Rôles qui voient les tickets : celui de `/tickets settings`, sinon ceux qui gèrent les salons. */
function teamRoles(guild: Guild, config: GuildConfig): string[] {
  const chosen = config.ticketRole ? guild.roles.cache.get(config.ticketRole) : undefined;
  if (chosen) return [chosen.id];
  return guild.roles.cache
    .filter(
      (role) =>
        role.id !== guild.id &&
        !role.managed &&
        role.permissions.has(PermissionFlagsBits.ManageChannels),
    )
    .map((role) => role.id);
}

export async function createTicketChannel(
  guild: Guild,
  owner: GuildMember,
  config: GuildConfig,
  number: number,
): Promise<TextChannel> {
  const category = config.ticketCategory
    ? guild.channels.cache.get(config.ticketCategory)
    : undefined;

  return guild.channels.create({
    name: `ticket-${String(number).padStart(4, '0')}`,
    type: ChannelType.GuildText,
    parent: categoryWithRoom(category),
    reason: `Ticket de ${owner.user.tag}`,
    permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: owner.id, type: OverwriteType.Member, allow: MEMBER_ACCESS },
      {
        id: guild.client.user.id,
        type: OverwriteType.Member,
        allow: [...MEMBER_ACCESS, PermissionFlagsBits.ManageChannels],
      },
      ...teamRoles(guild, config).map((id) => ({ id, allow: MEMBER_ACCESS })),
    ],
  });
}

/** Raison pour laquelle le bot ne peut pas ouvrir de ticket, ou `null`. */
export function ticketProblem({ members: { me } }: Guild): string | null {
  // Sur le serveur : Discord refuse sinon de les régler dans le nouveau salon.
  const missing = me?.permissions.missing([
    ...MEMBER_ACCESS,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageRoles,
  ]);
  return missing?.length ? missingPermissions(missing, 'serveur') : null;
}

/** L'équipe serait-elle prévenue d'un nouveau ticket ? Sinon Discord affiche la mention sans notifier. */
export function canNotify({ guild, mentionable }: Role): boolean {
  const { me } = guild.members;
  return mentionable || !me || me.permissions.has(PermissionFlagsBits.MentionEveryone);
}

/**
 * Montre ou cache le salon aux membres invités (le staff y accède par son rôle). Leur accès est
 * retiré, pas interdit : une interdiction passerait avant le rôle d'un membre de l'équipe.
 * Une interdiction posée à la main reste. Seul l'auteur retrouve toujours son ticket : l'équipe le
 * rouvre pour lui, et une ancienne version du bot lui interdisait le salon à la fermeture.
 */
export async function setParticipantsAccess(
  channel: TextChannel,
  visible: boolean,
  ownerId: string,
): Promise<void> {
  const participants = [...channel.permissionOverwrites.cache.values()].filter(
    ({ id, type, allow, deny }) =>
      type === OverwriteType.Member &&
      id !== channel.client.user.id &&
      (!visible || allow.has(PermissionFlagsBits.SendMessages)) &&
      (!deny.has(PermissionFlagsBits.ViewChannel) || (visible && id === ownerId)),
  );
  for (const { id } of participants) {
    // Sans `type`, discord.js cherche l'ID dans son cache et échoue si le membre n'y est pas.
    await channel.permissionOverwrites.edit(
      id,
      { ViewChannel: visible ? true : null },
      { type: OverwriteType.Member },
    );
  }
}

export function ticketEmbed(subject: string, owner: GuildMember): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle('🎫 Nouveau ticket')
    .setDescription(
      `**Sujet :** ${noMaskedLinks(subject)}\n\nExplique ta demande ici, l'équipe va te répondre. Quand c'est réglé, clique sur **Fermer**.`,
    )
    .setFooter({ text: `Ouvert par ${owner.user.username}` });
}

export function assertTextChannel(channel: unknown): asserts channel is TextChannel {
  const type = (channel as { type?: ChannelType } | null)?.type;
  if (type !== ChannelType.GuildText) throw new UserError(NOT_A_TICKET);
}
