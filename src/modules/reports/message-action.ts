import {
  ActionRowBuilder,
  ApplicationCommandType,
  ContextMenuCommandBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { UserError } from '../../core/errors';
import type { Component, MessageAction } from '../../core/module';
import { keepDraft } from '../../lib/draft';
import { REPORTS_MODULE, quoteMessage } from './report.message';
import { assertCanReport, submitReport, type Submission } from './submit';

/** Bien au-delà des formulaires ouverts en même temps. */
const MAX_PENDING = 1000;

/**
 * Message choisi par chaque membre pendant qu'il écrit sa raison. Gardé ici, il est transmis même
 * si son auteur le supprime entre-temps. Un membre n'a qu'un formulaire ouvert à la fois.
 */
const pending = new Map<string, Required<Omit<Submission, 'reason'>>>();

export const reportMessageAction: MessageAction = {
  data: new ContextMenuCommandBuilder()
    .setName('Report to staff')
    .setNameLocalization('fr', "Signaler à l'équipe")
    .setType(ApplicationCommandType.Message),
  description: "Signale un message à l'équipe, en privé",

  async execute(interaction) {
    const { guild, guildId, user, targetMessage: message } = interaction;
    await assertCanReport(guild, user.id, message.author);

    const key = `${guildId}:${user.id}`;
    // Remis à la fin : les premiers de la liste sont les plus anciens.
    pending.delete(key);
    pending.set(key, {
      target: { id: message.author.id, bot: message.author.bot },
      message: { id: message.id, channelId: message.channelId, quote: quoteMessage(message) },
    });
    const [oldest] = pending.keys();
    if (pending.size > MAX_PENDING && oldest) pending.delete(oldest);

    const reason = new TextInputBuilder()
      .setCustomId('reason')
      .setLabel('Que se passe-t-il ? (facultatif)')
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(1000)
      .setRequired(false);
    await interaction.showModal(
      new ModalBuilder()
        .setCustomId(customId(REPORTS_MODULE, 'message', message.id))
        .setTitle("Signaler ce message à l'équipe")
        .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reason)),
    );
  },
};

export const reportForm: Component = {
  kind: 'modal',
  id: 'message',
  async execute(interaction, [messageId]) {
    const reason = interaction.fields.getTextInputValue('reason').trim() || null;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const key = `${interaction.guildId}:${interaction.user.id}`;
    const chosen = pending.get(key);
    if (chosen && chosen.message.id === messageId) {
      pending.delete(key);
      await submitReport(interaction, { ...chosen, reason });
      return;
    }
    // Le bot a redémarré pendant que le membre écrivait.
    const expired = () =>
      Promise.reject(
        new UserError('Ce formulaire a expiré. Signale de nouveau le message pour en ouvrir un.'),
      );
    await (reason ? keepDraft(interaction, reason, expired) : expired());
  },
};
