import { EmbedBuilder, type Message } from 'discord.js';

import { Colors } from '../../lib/colors';

/** Limite de Discord pour un champ d'embed. */
const MAX_FIELD = 1024;

export function describeDeletedMessage(message: Message<true>): EmbedBuilder {
  // Un message Nitro peut faire 4000 caractères, une description 4096 avec la première ligne.
  const text = message.content.slice(0, 3900);
  const embed = new EmbedBuilder()
    .setColor(Colors.warning)
    .setTitle('🗑️ Message supprimé')
    .setDescription(`Message de ${message.author} dans ${message.channel}\n\n${text}`.trim());
  const files = message.attachments.map((file) => file.name).join('\n');
  if (files) embed.addFields({ name: '📎 Fichiers', value: files.slice(0, MAX_FIELD) });
  return embed;
}
