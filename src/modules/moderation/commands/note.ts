import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  escapeMarkdown,
  time,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type SlashCommandUserOption,
  type User,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { draftEmbed } from '../../../lib/draft';
import { noMaskedLinks, plural, quoteNextLines, truncate } from '../../../lib/format';
import { memberLabels, mentionAndName } from '../../../lib/members';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { assertMemberHas } from '../../../lib/permissions';
import { numberChoices } from '../../../lib/search';
import { getLogChannel, isPublic, sendLog } from '../../logs/log.service';
import { assertNoteAccess } from '../note.access';
import { MAX_NOTES, MAX_NOTE_LENGTH, addNote, getNotes, removeNote } from '../note.service';

type Interaction = ChatInputCommandInteraction<'cached'>;
type Viewer = Pick<Interaction, 'guild' | 'member' | 'user'>;

const PAGE_SIZE = 5;
/** Une note entière, avec la place des caractères ajoutés à l'affichage. */
const MAX_SHOWN = MAX_NOTE_LENGTH + 50;

const userOption = (option: SlashCommandUserOption) =>
  option
    .setName('user')
    .setDescription("Le membre concerné, ou l'ID d'un utilisateur déjà parti")
    .setRequired(true);

async function notesPage({ guild, member, user }: Viewer, target: User, page: number) {
  await assertNoteAccess(guild, member, target.id);
  const { total, pages, notes } = await getNotes(guild.id, target.id, PAGE_SIZE, page);
  const label = await memberLabels(
    guild,
    notes.map(({ authorId }) => authorId),
  );
  const lines = notes.map(({ number, createdAt, authorId, content }) => {
    const text = truncate(quoteNextLines(noMaskedLinks(content)), MAX_SHOWN);
    return `**n°${number}** · ${time(createdAt, TimestampStyles.ShortDateTime)}\n👮 Par ${label(authorId)}\n📝 ${text}`;
  });
  const embed = new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle(`🗒️ Notes sur ${escapeMarkdown(target.username)}`)
    .setDescription(lines.join('\n\n') || 'Aucune note. Écris la première avec `/note add`.');
  return pagedMessage(
    embed,
    pages,
    { module: 'moderation', id: 'notes', viewerId: user.id, args: [target.id] },
    total > 0 ? plural(total, 'note') : undefined,
  );
}

export const notePages = pageButton('notes', async (interaction, page, [targetId = '']) => {
  assertMemberHas(interaction.member, 'ModerateMembers', 'pour lire ces notes');
  return notesPage(interaction, await interaction.client.users.fetch(targetId), page);
});

/** Le journal dit qui a supprimé une note, jamais son texte. Rien si tout le monde peut le lire. */
async function logRemoval({ guild, user }: Interaction, target: User, authorId: string) {
  const journal = await getLogChannel(guild);
  if (!journal || (await isPublic(journal))) return;
  const label = await memberLabels(guild, [authorId]);
  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(Colors.warning)
      .setTitle('🗒️ Note supprimée')
      .setDescription(
        `**Membre :** ${mentionAndName(target)}\n**Écrite par :** ${label(authorId)}\n**Supprimée par :** ${mentionAndName(user)}`,
      ),
  );
}

async function proposeNotes(interaction: AutocompleteInteraction<'cached'>): Promise<void> {
  const { guild, member, options } = interaction;
  // Discord ne donne que l'ID d'un membre pendant la frappe.
  const targetId = options.get('user')?.value;
  if (typeof targetId !== 'string') return interaction.respond([]);
  try {
    await assertNoteAccess(guild, member, targetId);
  } catch (error) {
    if (error instanceof UserError) return interaction.respond([]);
    throw error;
  }
  const { notes } = await getNotes(guild.id, targetId);
  await interaction.respond(
    numberChoices(
      notes.map(({ number, content }) => ({ number, text: content })),
      options.getFocused(),
    ),
  );
}

export const note: Command = {
  data: new SlashCommandBuilder()
    .setName('note')
    .setDescription("Garde des notes privées de l'équipe sur un membre")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Écrit une note, sans prévenir le membre')
        .addUserOption(userOption)
        .addStringOption((option) =>
          option
            .setName('text')
            .setDescription("Ce que l'équipe doit savoir")
            .setRequired(true)
            .setMaxLength(MAX_NOTE_LENGTH),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription('Affiche les notes sur un membre')
        .addUserOption(userOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Supprime une note')
        .addUserOption(userOption)
        .addIntegerOption((option) =>
          option
            .setName('number')
            .setDescription('La note, à choisir dans la liste ou par son numéro')
            .setRequired(true)
            .setAutocomplete(true)
            .setMinValue(1)
            .setMaxValue(1_000_000),
        ),
    ),

  autocomplete: proposeNotes,

  async execute(interaction) {
    const { guild, guildId, member, options, user } = interaction;
    const target = options.getUser('user', true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const subcommand = options.getSubcommand();
    if (subcommand === 'list') {
      await interaction.editReply(await notesPage(interaction, target, 0));
      return;
    }

    await assertNoteAccess(guild, member, target.id);
    if (subcommand === 'add') {
      const content = options.getString('text', true).trim();
      if (!content) throw new UserError("Ta note est vide. Écris ce que l'équipe doit savoir.");
      const result = await addNote({ guildId, userId: target.id, authorId: user.id, content });
      await interaction.editReply(
        `🗒️ Note n°${result.note.number} enregistrée sur ${target}. Seule l'équipe la voit, avec \`/note list\`.\n📊 ${plural(result.total, 'note')} sur ${MAX_NOTES} au plus.`,
      );
      return;
    }

    const removed = await removeNote(guildId, target.id, options.getInteger('number', true));
    await interaction.editReply({
      content: `🗑️ Note n°${removed.number} sur ${target} supprimée. Si c'est une erreur, son texte est ci-dessous.`,
      embeds: [draftEmbed(removed.content).setTitle('📝 Texte de la note')],
    });
    await logRemoval(interaction, target, removed.authorId);
  },
};
