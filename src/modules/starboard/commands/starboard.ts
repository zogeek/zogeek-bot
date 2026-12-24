import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type GuildBasedChannel,
} from 'discord.js';

import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend, sendProblem } from '../../../lib/channels';
import { plural } from '../../../lib/format';
import { channelSetting, settingsMessage } from '../../../lib/settings';

const NEEDED = [PermissionFlagsBits.EmbedLinks];

async function run({
  guildId,
  options,
}: ChatInputCommandInteraction<'cached'>): Promise<string | undefined> {
  const subcommand = options.getSubcommand();
  if (subcommand === 'settings') {
    const channel = options.getChannel('channel', true, [
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
    ]);
    assertCanSend(channel, NEEDED);
    await updateGuildConfig(guildId, {
      starboardChannel: channel.id,
      // Une option absente garde le réglage actuel.
      starboardMin: options.getInteger('stars') ?? undefined,
    });
    return `✅ Les messages qui reçoivent assez de ⭐ seront recopiés dans ${channel}.`;
  }
  if (subcommand === 'disable') {
    await updateGuildConfig(guildId, { starboardChannel: null });
    return "✅ Plus aucun message n'est recopié. Les copies déjà publiées restent.";
  }
  return undefined;
}

export const starboard: Command = {
  data: new SlashCommandBuilder()
    .setName('starboard')
    .setDescription("Règle le tableau d'honneur, où vont les messages les plus étoilés")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('settings')
        .setDescription("Choisit le salon et le nombre d'étoiles")
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Où recopier les messages')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addIntegerOption((option) =>
          option
            .setName('stars')
            .setDescription("Étoiles nécessaires, sans celle de l'auteur (3 au départ)")
            .setMinValue(1)
            .setMaxValue(50),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('disable').setDescription('Arrête de recopier les messages'),
    )
    .addSubcommand((sub) =>
      sub.setName('view').setDescription("Affiche les réglages du tableau d'honneur"),
    ),

  async execute(interaction) {
    const done = await run(interaction);
    const { config } = await getGuildSettings(interaction.guildId);
    await interaction.reply({
      ...settingsMessage(
        "⭐ Tableau d'honneur",
        [
          {
            name: '📣 Salon',
            value: channelSetting(
              interaction.guild,
              config.starboardChannel,
              'Aucun. Choisis-le avec `/starboard settings`.',
              (channel: GuildBasedChannel) => sendProblem(channel, NEEDED),
            ),
            inline: true,
          },
          {
            name: '⭐ Seuil',
            value: plural(config.starboardMin, 'étoile'),
            inline: true,
          },
        ],
        {
          done,
          description:
            "Les membres réagissent avec ⭐ à un message. L'étoile de son auteur ne compte pas.\n" +
            "Les salons privés ou soumis à une limite d'âge ne sont pas recopiés.\n" +
            'Supprime une copie pour la retirer : elle ne reviendra pas.',
        },
      ),
      flags: MessageFlags.Ephemeral,
    });
  },
};
