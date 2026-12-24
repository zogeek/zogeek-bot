import {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  TimestampStyles,
  time,
  type GuildMember,
  type ModalSubmitInteraction,
} from 'discord.js';
import { z } from 'zod';

import { customId } from '../../core/custom-id';
import { UserError } from '../../core/errors';
import type { Component } from '../../core/module';
import { AnnouncementRepeat, type Announcement } from '../../generated/prisma/client';
import { fetchChannel } from '../../lib/channels';
import { Colors } from '../../lib/colors';
import { keepDraft } from '../../lib/draft';
import { formatDateTime } from '../../lib/format';
import { createAnnouncement, getAnnouncement, updateContent } from './announcement.service';
import { announcementMessage, assertCanAnnounce, silentMentions } from './mention';
import { ANNOUNCEMENTS_MODULE } from './publish';
import { REPEATS } from './schedule';

/** Permission de l'équipe qui prépare les annonces. */
export const ANNOUNCER = PermissionFlagsBits.ManageGuild;
/** Laisse la place du rôle mentionné : un message est limité à 2000 caractères. */
const MAX_CONTENT = 1900;

function form(id: string, title: string, content?: string): ModalBuilder {
  const field = new TextInputBuilder()
    .setCustomId('content')
    .setLabel("Texte de l'annonce")
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(MAX_CONTENT)
    .setRequired(true);
  if (content) field.setValue(content);
  return new ModalBuilder()
    .setCustomId(id)
    .setTitle(title)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(field));
}

/** Les réglages choisis dans la commande voyagent dans le formulaire : rien n'est encore créé. */
export function createForm(options: {
  channelId: string;
  roleId: string | null;
  repeat: AnnouncementRepeat;
  runAt: Date;
  /** Heure choisie, à Paris : `runAt` est décalée si elle est sautée ce jour-là. */
  minute: number;
}): ModalBuilder {
  const { channelId, roleId, repeat, runAt, minute } = options;
  const seconds = runAt.getTime() / 1000;
  return form(
    customId(ANNOUNCEMENTS_MODULE, 'create', channelId, repeat, seconds, roleId ?? '', minute),
    // Une date mal comprise se voit avant d'écrire le texte.
    `Annonce du ${formatDateTime(runAt)}`,
  );
}

export const editForm = ({ id, version, content }: Announcement) =>
  form(customId(ANNOUNCEMENTS_MODULE, 'edit', id, version), "Modifier l'annonce", content);

/** « dans #général, le lundi 4 janvier 2027 18:00. Répétition : toutes les semaines. » */
export function summary({ channelId, nextRunAt, repeat }: Announcement): string {
  if (!nextRunAt) {
    return `dans <#${channelId}>, mais arrêtée. Redonne-lui une date avec \`/announce schedule\`.`;
  }
  return (
    `dans <#${channelId}>, ${time(nextRunAt, TimestampStyles.LongDateTime)}.` +
    (repeat === 'ONCE' ? '' : ` Répétition : ${REPEATS[repeat].toLowerCase()}.`)
  );
}

/** Un formulaire n'hérite pas des permissions de la commande. */
export function assertAnnouncer(member: GuildMember): void {
  if (!member.permissions.has(ANNOUNCER)) {
    throw new UserError(
      'Il te faut la permission **Gérer le serveur** pour préparer les annonces. Demande-la à un administrateur.',
    );
  }
}

/** Revérifie les droits du membre sur le salon et le rôle d'une annonce. */
export async function assertMayPublish(
  member: GuildMember,
  { channelId, roleId }: Pick<Announcement, 'channelId' | 'roleId'>,
): Promise<void> {
  const channel = await fetchChannel(member.guild, channelId);
  if (!channel) {
    throw new UserError(
      "Le salon de cette annonce n'existe plus. Choisis-en un autre avec `/announce schedule`.",
    );
  }
  assertCanAnnounce(member, channel, roleId);
}

async function submit(
  interaction: ModalSubmitInteraction<'cached'>,
  save: (content: string) => Promise<Announcement>,
): Promise<void> {
  const content = interaction.fields.getTextInputValue('content');
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await keepDraft(interaction, content, async () => {
    assertAnnouncer(interaction.member);
    const row = await save(content);
    await interaction.editReply({
      content:
        `✅ Annonce enregistrée ${summary(row)}\nRetrouve-la avec \`/announce list\`.` +
        silentMentions(interaction.guild, row),
      // Une fois publiée, une erreur de mise en forme serait vue par tout le monde.
      embeds: [
        new EmbedBuilder()
          .setColor(Colors.primary)
          .setTitle('👀 Aperçu')
          .setDescription(announcementMessage(row.guildId, row.roleId, row.content).content),
      ],
      allowedMentions: { parse: [] },
    });
  });
}

export const announcementForms: Component[] = [
  {
    kind: 'modal',
    id: 'create',
    execute: (interaction, [channelId = '', repeat, seconds, roleId, minute]) =>
      submit(interaction, async (content) => {
        const target = { channelId, roleId: roleId || null };
        await assertMayPublish(interaction.member, target);
        const { guildId, user } = interaction;
        return createAnnouncement(
          {
            ...target,
            guildId,
            content,
            repeat: z.enum(AnnouncementRepeat).parse(repeat),
            createdBy: user.id,
            // Absente d'un formulaire ouvert avant une mise à jour du bot.
            minute: minute ? Number(minute) : undefined,
          },
          new Date(Number(seconds) * 1000),
        );
      }),
  },
  {
    kind: 'modal',
    id: 'edit',
    execute: (interaction, [id = '', version]) =>
      submit(interaction, async (content) => {
        const { guildId, member, user } = interaction;
        await assertMayPublish(member, await getAnnouncement(guildId, id));
        return updateContent(guildId, id, Number(version), content, user.id);
      }),
  },
];
