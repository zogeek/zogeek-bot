import {
  ActionRowBuilder,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type GuildBasedChannel,
  type GuildMember,
  type NewsChannel,
  type TextChannel,
} from 'discord.js';

import { customId } from '../../core/custom-id';
import { UserError } from '../../core/errors';
import type { Component } from '../../core/module';
import type { StickyMessage } from '../../generated/prisma/client';
import { fetchChannel } from '../../lib/channels';
import { keepDraft } from '../../lib/draft';
import { assertNotTimedOut, permissionNames } from '../../lib/permissions';
import { assertAllowedText } from '../security/blocked-text';
import { STICKY_MODULE, actionsIn, forgetLost, stickyProblem } from './publish';
import { saveSticky } from './sticky.service';

/** Un rappel plus long cacherait la conversation, surtout sur téléphone. */
const MAX_CONTENT = 1500;
/** Un fil archivé ou un salon vocal temporaire disparaît : un rappel n'y servirait pas. */
export const STICKY_CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement] as const;

export function assertStickyChannel(
  channel: GuildBasedChannel | null,
): asserts channel is TextChannel | NewsChannel {
  if (channel?.type !== ChannelType.GuildText && channel?.type !== ChannelType.GuildAnnouncement) {
    throw new UserError(
      "Un message collant va dans un salon de texte ou d'annonces, pas dans un fil ni un salon vocal. Choisis-en un avec l'option `channel`.",
    );
  }
}

/** La commande peut viser un autre salon que celui où elle est lancée : vérifier celui-là. */
export function assertMayEdit(member: GuildMember, channel: GuildBasedChannel): void {
  assertNotTimedOut(member);
  const missing = channel
    .permissionsFor(member)
    .missing(['ViewChannel', 'SendMessages', 'ManageMessages']);
  if (missing.length > 0) {
    throw new UserError(
      `Il te manque des permissions dans ${channel} : ${permissionNames(missing)}. Demande-les à un administrateur.`,
    );
  }
}

export function stickyForm(channelId: string, current: StickyMessage | null): ModalBuilder {
  const field = new TextInputBuilder()
    .setCustomId('content')
    .setLabel('Texte gardé en bas du salon')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(MAX_CONTENT)
    .setRequired(true);
  if (current) field.setValue(current.content);
  return new ModalBuilder()
    .setCustomId(customId(STICKY_MODULE, 'set', channelId, current?.version ?? 0))
    .setTitle(current ? 'Modifier le message collant' : 'Nouveau message collant')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(field));
}

export const stickyFormSubmit: Component = {
  kind: 'modal',
  id: 'set',
  async execute(interaction, [channelId = '', version]) {
    const content = interaction.fields.getTextInputValue('content');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await keepDraft(interaction, content, async () => {
      const { guild, guildId, member, user } = interaction;
      const channel = await fetchChannel(guild, channelId);
      if (!channel) {
        throw new UserError("Ce salon n'existe plus. Relance `/sticky set` dans un autre salon.");
      }
      assertStickyChannel(channel);
      // Un formulaire n'hérite pas des permissions de la commande.
      assertMayEdit(member, channel);
      const problem = stickyProblem(channel);
      if (problem) throw new UserError(problem);
      await assertAllowedText(member, channel, [content]);
      await forgetLost(guild);
      await saveSticky(
        { guildId, channelId, content, createdBy: user.id },
        Number(version),
        actionsIn(channel),
      );
      await interaction.editReply({
        content: `✅ Message collant publié dans ${channel}. Il redescendra après chaque nouveau message, en 10 secondes environ. Pour l'arrêter : \`/sticky remove\`.`,
        allowedMentions: { parse: [] },
      });
    });
  },
};
