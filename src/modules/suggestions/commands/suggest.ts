import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend } from '../../../lib/channels';
import { keepDraft } from '../../../lib/draft';
import { assertAllowedText } from '../../security/blocked-text';
import { suggestionMessage } from '../suggestion.message';
import { createSuggestion } from '../suggestion.service';

const COOLDOWN_SECONDS = 60;

export const suggest: Command = {
  data: new SlashCommandBuilder()
    .setName('suggest')
    .setDescription('Propose une idée pour le serveur, soumise au vote des membres')
    .addStringOption((option) =>
      option
        .setName('text')
        .setDescription('Ton idée, en 10 caractères au minimum')
        .setRequired(true)
        .setMinLength(10)
        .setMaxLength(1500),
    ),
  cooldownSeconds: COOLDOWN_SECONDS,

  async execute(interaction) {
    const content = interaction.options.getString('text', true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await keepDraft(interaction, content, () => publish(interaction, content), COOLDOWN_SECONDS);
  },
};

async function publish(
  interaction: ChatInputCommandInteraction<'cached'>,
  content: string,
): Promise<void> {
  const { guild, guildId, member } = interaction;
  const { config } = await getGuildSettings(guildId);
  const channel = config.suggestionsChannel
    ? guild.channels.cache.get(config.suggestionsChannel)
    : undefined;
  if (!channel?.isSendable()) {
    throw new UserError(
      "Les suggestions ne sont pas encore ouvertes sur ce serveur. L'équipe peut choisir leur salon avec `/suggestions settings`.",
    );
  }
  // Écrire n'est pas demandé : ce salon est souvent en lecture seule.
  if (!channel.permissionsFor(member).has(PermissionFlagsBits.ViewChannel)) {
    throw new UserError(
      "Tu n'as pas accès au salon des suggestions. Demande à l'équipe comment l'obtenir.",
    );
  }
  assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);

  await assertAllowedText(member, channel, [content]);
  const { number } = await createSuggestion(
    {
      guildId,
      channelId: channel.id,
      authorId: member.id,
      content,
    },
    (suggestion) => channel.send(suggestionMessage(suggestion, { up: 0, down: 0 })),
  );
  await interaction.editReply(
    `💡 Merci ! Ta suggestion n°${number} est dans ${channel}. Tu recevras la réponse en message privé.`,
  );
}
