import { EmbedBuilder, type Message } from 'discord.js';

import { Colors } from '../../lib/colors';
import { cut, noMaskedLinks } from '../../lib/format';
import { mentionAndName } from '../../lib/members';
import { messageFiles, messageText } from '../../lib/message-content';

/** Limite de Discord pour un champ d'embed. */
const MAX_FIELD = 1024;

/** `hidden` : le message vient d'un salon privé et le journal est public, taire son contenu. */
export function describeDeletedMessage(message: Message<true>, hidden = false): EmbedBuilder {
  // Un message Nitro peut faire 4000 caractères, une description 4096 avec la première ligne.
  const text = hidden
    ? '*Texte masqué : ce salon est privé et le journal est visible par tous.*'
    : cut(noMaskedLinks(messageText(message)), 3900);
  const embed = new EmbedBuilder()
    .setColor(Colors.warning)
    .setTitle('🗑️ Message supprimé')
    .setDescription(
      `Message de ${mentionAndName(message.author)} dans ${message.channel}\n\n${text}`.trim(),
    );
  if (hidden) return embed;
  const files = messageFiles(message)
    .map((file) => file.name)
    .join('\n');
  if (files) embed.addFields({ name: '📎 Fichiers', value: cut(files, MAX_FIELD) });
  return embed;
}
