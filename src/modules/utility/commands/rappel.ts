import { MessageFlags, SlashCommandBuilder, TimestampStyles, time } from 'discord.js';

import type { Command } from '../../../core/module';
import { DAY_MS, MINUTE_MS, readDuration } from '../../../lib/duration';
import { createReminder, deleteReminder, getReminders } from '../reminder.service';

export const rappel: Command = {
  data: new SlashCommandBuilder()
    .setName('rappel')
    .setDescription('Programme un rappel')
    .addSubcommand((sub) =>
      sub
        .setName('creer')
        .setDescription('Crée un rappel dans ce salon')
        .addStringOption((option) =>
          option
            .setName('dans')
            .setDescription('Exemples : 30m, 2h, 1j 12h')
            .setRequired(true)
            .setMaxLength(30),
        )
        .addStringOption((option) =>
          option
            .setName('texte')
            .setDescription('Ce que je dois te rappeler')
            .setRequired(true)
            .setMaxLength(500),
        ),
    )
    .addSubcommand((sub) => sub.setName('liste').setDescription('Affiche tes rappels en attente'))
    .addSubcommand((sub) =>
      sub
        .setName('supprimer')
        .setDescription('Supprime un rappel')
        .addStringOption((option) =>
          option
            .setName('rappel')
            .setDescription('Le rappel à supprimer')
            .setRequired(true)
            .setAutocomplete(true),
        ),
    ),

  async execute(interaction) {
    const { guildId, channelId, options, user } = interaction;
    const subcommand = options.getSubcommand();
    let content: string;

    if (subcommand === 'creer') {
      const delay = readDuration(options.getString('dans', true), MINUTE_MS, 365 * DAY_MS);
      const runAt = new Date(Date.now() + delay);
      const text = options.getString('texte', true);
      await createReminder({ guildId, channelId, userId: user.id, text, runAt });
      content = `✅ C'est noté, je te le rappelle ${time(runAt, TimestampStyles.RelativeTime)}.`;
    } else if (subcommand === 'supprimer') {
      await deleteReminder(guildId, user.id, options.getString('rappel', true));
      content = '✅ Rappel supprimé.';
    } else {
      const reminders = await getReminders(guildId, user.id);
      const lines = reminders.map(
        ({ runAt, text }) => `${time(runAt, TimestampStyles.RelativeTime)} · ${text.slice(0, 120)}`,
      );
      content = `⏰ **Tes rappels**\n${lines.join('\n') || 'Aucun rappel en attente.'}`;
    }
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  },

  async autocomplete(interaction) {
    const search = interaction.options.getFocused().toLowerCase();
    const reminders = await getReminders(interaction.guildId, interaction.user.id);
    await interaction.respond(
      reminders
        .filter(({ text }) => text.toLowerCase().includes(search))
        .slice(0, 25)
        .map(({ key, text }) => ({ name: text.slice(0, 100), value: key })),
    );
  },
};
