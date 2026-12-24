import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import type { Component } from '../../core/module';
import { assertNotTimedOut } from '../../lib/permissions';
import { getLogChannel } from '../logs/log.service';
import {
  assertTextChannel,
  closedButtons,
  createTicketChannel,
  isStaff,
  openedButtons,
  setParticipantsAccess,
  ticketEmbed,
  ticketProblem,
} from './ticket.channel';
import {
  assertCanOpen,
  claimTicket,
  closeTicket,
  getTicket,
  openTicket,
  reopenTicket,
} from './ticket.service';
import { archiveTicket } from './transcript';

type TicketInteraction = ButtonInteraction<'cached'> | ChatInputCommandInteraction<'cached'>;

export const STAFF_ONLY =
  "C'est réservé à l'équipe. Écris ta demande dans le ticket, quelqu'un va te répondre.";

/** Les boutons de l'équipe sont visibles par tous les participants du ticket. */
async function assertStaff(interaction: TicketInteraction): Promise<void> {
  const { config } = await getGuildSettings(interaction.guildId);
  if (!isStaff(interaction.member, config)) throw new UserError(STAFF_ONLY);
  assertNotTimedOut(interaction.member);
}

/** Utilisé par le bouton et par `/ticket close`. */
export async function closeCurrentTicket(interaction: TicketInteraction): Promise<void> {
  const { channel, user } = interaction;
  assertTextChannel(channel);
  const ticket = await getTicket(interaction.guildId, channel.id);
  if (ticket.ownerId !== user.id) await assertStaff(interaction);

  await interaction.deferReply();
  await closeTicket(ticket, user.id, () => setParticipantsAccess(channel, false, ticket.ownerId));
  // Le bouton « Supprimer le salon » est juste en dessous, et agit tout de suite.
  const archive = (await getLogChannel(interaction.guild))
    ? '📜 La conversation sera archivée dans le journal à la suppression.'
    : '⚠️ Sans journal, supprimer le salon efface la conversation pour toujours. Pour la garder, choisis un salon avec `/config logs`.';
  await interaction.editReply({
    content: `🔒 Ticket fermé par ${user}. Seule l'équipe voit encore ce salon : elle peut le rouvrir ou le supprimer.\n${archive}`,
    components: [closedButtons()],
  });
}

/** Suppressions en cours : un double clic ne doit pas envoyer deux archives. */
const deleting = new Set<string>();

export const ticketComponents: Component[] = [
  {
    kind: 'button',
    id: 'open',
    async execute(interaction) {
      const { guild, user } = interaction;
      const problem = ticketProblem(guild);
      if (problem) throw new UserError(`Je ne peux pas ouvrir de ticket. ${problem}`);
      await assertCanOpen({
        guildId: guild.id,
        ownerId: user.id,
        channelExists: (id) => guild.channels.cache.has(id),
      });
      const subject = new TextInputBuilder()
        .setCustomId('subject')
        .setLabel('Sujet de ta demande')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('Exemple : je ne vois plus un salon')
        .setMaxLength(200)
        .setRequired(true);
      await interaction.showModal(
        new ModalBuilder()
          .setCustomId(customId('tickets', 'create'))
          .setTitle('Ouvrir un ticket')
          .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(subject)),
      );
    },
  },
  {
    kind: 'modal',
    id: 'create',
    async execute(interaction) {
      const { guild, member } = interaction;
      const subject = interaction.fields.getTextInputValue('subject');
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { config } = await getGuildSettings(guild.id);

      const ticket = await openTicket({
        guildId: guild.id,
        ownerId: member.id,
        subject,
        channelExists: (id) => guild.channels.cache.has(id),
        createChannel: (number) => createTicketChannel(guild, member, config, number),
        welcome: (channel) =>
          channel.send({
            content: `${member}${config.ticketRole ? ` <@&${config.ticketRole}>` : ''}`,
            embeds: [ticketEmbed(subject, member)],
            components: [openedButtons()],
            allowedMentions: {
              users: [member.id],
              roles: config.ticketRole ? [config.ticketRole] : [],
            },
          }),
      });
      await interaction.editReply(
        `✅ Ton ticket est ouvert : <#${ticket.channelId}>. Explique ta demande là-bas.`,
      );
    },
  },
  { kind: 'button', id: 'close', execute: closeCurrentTicket },
  {
    kind: 'button',
    id: 'claim',
    async execute(interaction) {
      await assertStaff(interaction);
      const ticket = await getTicket(interaction.guildId, interaction.channelId);
      await claimTicket(ticket, interaction.user.id);
      await interaction.reply(`🙋 ${interaction.user} prend ce ticket en charge.`);
    },
  },
  {
    kind: 'button',
    id: 'reopen',
    async execute(interaction) {
      const { channel } = interaction;
      assertTextChannel(channel);
      await assertStaff(interaction);
      const ticket = await getTicket(interaction.guildId, channel.id);
      await interaction.deferReply();
      await reopenTicket(ticket, () => setParticipantsAccess(channel, true, ticket.ownerId));
      await interaction.editReply(
        `🔓 Ticket rouvert par ${interaction.user}. Son auteur voit de nouveau ce salon.`,
      );
    },
  },
  {
    kind: 'button',
    id: 'delete',
    async execute(interaction) {
      const { channel } = interaction;
      assertTextChannel(channel);
      // Avant tout `await`, sinon deux clics rapprochés passeraient tous les deux.
      if (deleting.has(channel.id))
        throw new UserError(
          'La suppression est déjà en cours. Le salon va disparaître dans un instant.',
        );
      deleting.add(channel.id);
      try {
        await assertStaff(interaction);
        const ticket = await getTicket(interaction.guildId, channel.id);
        if (!ticket.closedAt)
          throw new UserError("Ce ticket est ouvert. Ferme-le d'abord avec `/ticket close`.");
        await interaction.deferUpdate();
        await archiveTicket(channel, ticket);
        await channel.delete(`Ticket supprimé par ${interaction.user.tag}`);
      } finally {
        deleting.delete(channel.id);
      }
    },
  },
];
