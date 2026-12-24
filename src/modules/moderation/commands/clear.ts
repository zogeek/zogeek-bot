import {
  Constants,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type MessageType,
  type User,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { plural } from '../../../lib/format';
import { nameOf } from '../../../lib/members';
import { STICKY_MODULE } from '../../sticky/publish';
import { getSticky } from '../../sticky/sticky.service';

/** Par exemple le premier message d'un fil. Un seul ferait refuser toute la suppression. */
const UNDELETABLE: readonly MessageType[] = Constants.UndeletableMessageTypes;

/** Limite de Discord pour une lecture. */
const SEARCHED = 100;

/** Message collant du salon. Module désactivé : il ne reviendrait pas, c'est un message ordinaire. */
async function stickyId(guildId: string, channelId: string): Promise<string | undefined> {
  const { disabledModules } = await getGuildSettings(guildId);
  return disabledModules.has(STICKY_MODULE) ? undefined : (await getSticky(channelId))?.messageId;
}

/** Pourquoi rien n'a été supprimé. `found` : messages que le bot aurait le droit de supprimer. */
function nothingDeleted(user: User | null, read: number, found: number): string {
  if (read === 0) return 'Rien à supprimer : ce salon est vide.';
  if (found > 0) {
    return `Rien de supprimé : ${plural(found, 'message a', 'messages ont')} plus de 14 jours, et Discord refuse que j'y touche. Supprime-les à la main.`;
  }
  return user
    ? `Rien à supprimer : aucun message de ${nameOf(user)} parmi les ${SEARCHED} derniers du salon, sauf peut-être un message épinglé, que je garde.`
    : 'Rien à supprimer parmi ces messages : je garde ceux qui sont épinglés, et Discord protège certains des siens. Essaie un nombre plus grand.';
}

export const clear: Command = {
  data: new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Supprime les derniers messages du salon (moins de 14 jours)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((option) =>
      option
        .setName('count')
        .setDescription('Nombre de messages à supprimer')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(100),
    )
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription('Seulement les messages de ce membre, parmi les 100 derniers du salon'),
    ),
  botPermissions: [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.ManageMessages,
  ],

  async execute(interaction) {
    const { channel, guildId, options } = interaction;
    if (!channel) throw new UserError('Lance cette commande dans un salon de texte.');
    const count = options.getInteger('count', true);
    const user = options.getUser('user');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const sticky = await stickyId(guildId, channel.id);
    // Un de plus : le message collant est toujours le dernier du salon.
    const limit = user ? SEARCHED : Math.min(count + (sticky ? 1 : 0), SEARCHED);
    const recent = await channel.messages.fetch({ limit });
    const targets = [...recent.values()]
      .filter(
        (message) =>
          !message.pinned &&
          message.id !== sticky &&
          !UNDELETABLE.includes(message.type) &&
          (!user || message.author.id === user.id),
      )
      .slice(0, count);
    // `true` : ignorer les messages de plus de 14 jours, que Discord refuse.
    const deleted = await channel.bulkDelete(targets, true);
    const tooOld = targets.length - deleted.size;
    if (deleted.size === 0) {
      if (sticky && recent.size === 1 && recent.has(sticky)) {
        throw new UserError(
          'Rien à supprimer : il ne reste que le message collant. Retire-le avec `/sticky remove`.',
          '🧹',
        );
      }
      await interaction.editReply(`🧹 ${nothingDeleted(user, recent.size, targets.length)}`);
      return;
    }
    await interaction.editReply(
      `🧹 ${plural(deleted.size, 'message supprimé', 'messages supprimés')}. ${sticky ? 'Les messages épinglés et le message collant sont gardés.' : 'Les messages épinglés sont gardés.'}` +
        (user && targets.length < count && recent.size === SEARCHED
          ? `\nℹ️ Je n'ai cherché ceux de ${nameOf(user)} que parmi les ${SEARCHED} derniers messages du salon. Supprime les plus anciens à la main.`
          : '') +
        (tooOld > 0
          ? `\n⚠️ ${plural(tooOld, 'message a', 'messages ont')} plus de 14 jours : Discord refuse que je les supprime. Efface-les à la main.`
          : ''),
    );
  },
};
