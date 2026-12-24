import { EmbedBuilder, MessageFlags, SlashCommandBuilder, escapeMarkdown } from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { noMaskedLinks, truncate } from '../../../lib/format';
import { pageButton, pagedMessage } from '../../../lib/pagination';
import { assertServerWide } from '../../../lib/permissions';
import { deleteEntry, getEntry, listEntries, MAX_ENTRIES } from '../faq.service';
import { EDITOR, FAQ_MODULE, faqForm } from '../form';
import { proposeTopics, topicOption } from './faq';

const PAGE_SIZE = 10;

async function listPage(guildId: string, viewerId: string, page: number) {
  const { total, pages, entries } = await listEntries(guildId, PAGE_SIZE, page);
  const lines = entries.map(
    ({ name, content }) =>
      `**${escapeMarkdown(name)}**\n${noMaskedLinks(truncate(content.replace(/\s+/g, ' '), 150))}`,
  );
  const embed = new EmbedBuilder()
    .setColor(Colors.primary)
    .setTitle('📌 Réponses enregistrées')
    .setDescription(lines.join('\n\n') || 'Aucune pour le moment. Ajoutes-en avec `/faqs create`.');
  return pagedMessage(
    embed,
    pages,
    { module: FAQ_MODULE, id: 'list', viewerId },
    total > 0 ? `${total} sur ${MAX_ENTRIES}` : undefined,
  );
}

/** Pas de permission à vérifier : chaque membre peut déjà lire ces réponses avec /faq. */
export const faqPages = pageButton('list', ({ guildId, user }, page) =>
  listPage(guildId, user.id, page),
);

export const faqs: Command = {
  data: new SlashCommandBuilder()
    .setName('faqs')
    .setDescription('Prépare les réponses affichées par /faq')
    .setDefaultMemberPermissions(EDITOR)
    .addSubcommand((sub) =>
      sub.setName('create').setDescription('Ouvre un formulaire pour ajouter une réponse'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('edit')
        .setDescription("Modifie le nom ou le texte d'une réponse")
        .addStringOption(topicOption),
    )
    .addSubcommand((sub) =>
      sub.setName('delete').setDescription('Supprime une réponse').addStringOption(topicOption),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Affiche toutes les réponses enregistrées'),
    ),

  async execute(interaction) {
    const { guildId, options, user } = interaction;
    assertServerWide(interaction, 'ManageMessages');
    const subcommand = options.getSubcommand();
    if (subcommand === 'create') {
      await interaction.showModal(faqForm());
    } else if (subcommand === 'edit') {
      await interaction.showModal(
        faqForm(await getEntry(guildId, options.getString('topic', true))),
      );
    } else if (subcommand === 'delete') {
      const { name } = await deleteEntry(guildId, options.getString('topic', true));
      await interaction.reply({
        content: `🗑️ Réponse **${escapeMarkdown(name)}** supprimée.`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
    } else {
      await interaction.reply({
        ...(await listPage(guildId, user.id, 0)),
        flags: MessageFlags.Ephemeral,
      });
    }
  },

  autocomplete: proposeTopics,
};
