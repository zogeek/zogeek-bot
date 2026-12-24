import { EmbedBuilder, MessageFlags, SlashCommandBuilder, TimestampStyles, time } from 'discord.js';

import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { keepDraft } from '../../../lib/draft';
import { DAY_MS, MINUTE_MS, readDuration } from '../../../lib/duration';
import { formatDelay, truncate } from '../../../lib/format';
import { matches } from '../../../lib/search';
import { assertAllowedText } from '../../security/blocked-text';
import { createReminder, deleteReminder, getReminders, goesPrivate } from '../reminder.service';

export const reminder: Command = {
  data: new SlashCommandBuilder()
    .setName('reminder')
    .setDescription('Te rappelle quelque chose plus tard')
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Programme un rappel dans ce salon')
        .addStringOption((option) =>
          option
            .setName('in')
            .setDescription('Dans combien de temps. Exemples : 30m, 2h, 1j 12h')
            .setRequired(true)
            .setMaxLength(30),
        )
        .addStringOption((option) =>
          option
            .setName('text')
            .setDescription('Ce que je dois te rappeler')
            .setRequired(true)
            .setMaxLength(500),
        ),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Affiche tes rappels en attente'))
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Supprime un rappel')
        .addStringOption((option) =>
          option
            .setName('reminder')
            .setDescription('Le rappel à supprimer, à choisir dans la liste')
            .setRequired(true)
            .setAutocomplete(true),
        ),
    ),

  async execute(interaction) {
    const { channel, guildId, channelId, member, options, user } = interaction;
    const subcommand = options.getSubcommand();
    let content: string;
    // Lire les règles AutoMod peut être long : le rappel serait créé, mais annoncé en échec.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (subcommand === 'create') {
      const text = options.getString('text', true);
      await keepDraft(interaction, text, async () => {
        const delay = readDuration(options.getString('in', true), MINUTE_MS, 365 * DAY_MS);
        const runAt = new Date(Date.now() + delay);
        if (channel) await assertAllowedText(member, channel, [text]);
        await createReminder({ guildId, channelId, userId: user.id, text, runAt });
        const created = `✅ C'est noté, je te le rappelle ${time(runAt, TimestampStyles.RelativeTime)}. Pour changer d'avis : \`/reminder delete\`.`;
        const inPrivate =
          channel && (await goesPrivate(channel, user.id))
            ? '\nℹ️ Il arrivera en message privé, car toi ou moi ne pouvons pas écrire dans ce salon. Garde tes messages privés ouverts.'
            : '';
        await interaction.editReply({ content: created + inPrivate });
      });
      return;
    }
    if (subcommand === 'delete') {
      await deleteReminder(guildId, user.id, options.getString('reminder', true));
      content = '✅ Rappel supprimé.';
    } else {
      const reminders = await getReminders(guildId, user.id);
      const lines = reminders.map(
        ({ runAt, text }) =>
          `${time(runAt, TimestampStyles.RelativeTime)} · ${truncate(text, 150)}`,
      );
      const embed = new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle('⏰ Tes rappels')
        .setDescription(
          lines.join('\n') || 'Aucun rappel en attente. Crées-en un avec `/reminder create`.',
        );
      await interaction.editReply({ embeds: [embed] });
      return;
    }
    await interaction.editReply({ content });
  },

  async autocomplete(interaction) {
    const search = interaction.options.getFocused();
    const reminders = await getReminders(interaction.guildId, interaction.user.id);
    await interaction.respond(
      reminders
        // La date distingue deux rappels au même texte.
        .map(({ key, text, runAt }) => ({
          name: truncate(`${formatDelay(runAt)} · ${text}`, 100),
          text,
          value: key,
        }))
        .filter(({ text }) => matches(text, search))
        .slice(0, 25)
        .map(({ name, value }) => ({ name, value })),
    );
  },
};
