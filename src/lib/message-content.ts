import type { Attachment, Message } from 'discord.js';

/** Titre et texte des embeds, sans leurs champs. */
export const embedTexts = ({ embeds }: Pick<Message, 'embeds'>): string[] =>
  embeds
    .map(({ title, description }) => [title, description].filter(Boolean).join(' - '))
    .filter(Boolean);

/**
 * Tout ce qu'un membre a dit dans ce message. `content` est vide pour un message transféré, un
 * sondage ou un sticker : le recopier seul perdrait ce qui a été montré.
 */
export function messageText({ content, messageSnapshots, poll, stickers }: Message): string {
  const parts = [content];
  for (const forwarded of messageSnapshots.values()) {
    // Un lien a aussi un embed, qui répéterait son texte.
    const text = forwarded.content || embedTexts(forwarded).join('\n');
    parts.push(['↪️ Message transféré', text].filter(Boolean).join('\n'));
  }
  if (poll) {
    const answers = poll.answers.map(({ text }) => `• ${text ?? ''}`);
    parts.push([`📊 ${poll.question.text ?? 'Sondage'}`, ...answers].join('\n'));
  }
  parts.push(...stickers.map(({ name }) => `🏷️ Sticker ${name}`));
  return parts.filter(Boolean).join('\n\n');
}

/** Fichiers du message, puis ceux du message qu'il transfère. */
export const messageFiles = ({ attachments, messageSnapshots }: Message): Attachment[] =>
  [attachments, ...messageSnapshots.map((forwarded) => forwarded.attachments)].flatMap((files) => [
    ...files.values(),
  ]);
