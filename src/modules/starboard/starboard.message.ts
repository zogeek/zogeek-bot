import { EmbedBuilder, hyperlink, type Attachment, type Message } from 'discord.js';

import { Colors } from '../../lib/colors';
import { noMaskedLinks, truncate } from '../../lib/format';
import { messageFiles, messageText } from '../../lib/message-content';

/** Personnes lues au plus pour un message. Au-delà, le total exact n'apporte rien. */
export const MAX_STARS = 100;

/** Fichier caché par son auteur : Discord le signale par un indicateur ou par son nom. */
const isSpoiler = (file: Attachment) => file.spoiler || file.name.startsWith('SPOILER_');

/** Copie d'un message, avec ses étoiles et un lien vers l'original. */
export function starMessage(message: Message<true>, stars: number) {
  const { author, channel, createdAt, member, url } = message;
  const attachments = messageFiles(message);
  const image = attachments.find(
    (file) => !isSpoiler(file) && file.contentType?.startsWith('image/') === true,
  );
  const files = attachments.filter((file) => file !== image).map((file) => `📎 ${file.name}`);
  const text = truncate(noMaskedLinks(messageText(message)), 3000);
  const embed = new EmbedBuilder()
    .setColor(Colors.gold)
    .setAuthor({
      name: truncate(member?.displayName ?? author.displayName, 256),
      iconURL: (member ?? author).displayAvatarURL(),
    })
    .setDescription(
      [text, truncate(files.join('\n'), 500), hyperlink('Voir le message', url)]
        .filter(Boolean)
        .join('\n\n'),
    )
    .setTimestamp(createdAt);
  if (image) embed.setImage(image.url);
  return {
    content: `⭐ **${stars}${stars >= MAX_STARS ? ' et plus' : ''}** · ${channel}`,
    embeds: [embed],
    allowedMentions: { parse: [] },
  };
}
