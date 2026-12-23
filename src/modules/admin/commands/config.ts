import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  channelMention,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatDuration } from '../../../lib/format';
import { updateXpSettings } from '../config.service';

const MAX_XP = 1000;
const MAX_COOLDOWN_SECONDS = 3600;

export const configCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('config')
    .setDescription('Règle le bot sur ce serveur')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub.setName('voir').setDescription('Affiche les réglages actuels'))
    .addSubcommand((sub) =>
      sub
        .setName('annonces')
        .setDescription('Choisit où annoncer les passages de niveau')
        .addChannelOption((option) =>
          option
            .setName('salon')
            .setDescription('Laisse vide pour annoncer dans le salon du message')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('xp')
        .setDescription("Règle le gain d'XP par message")
        .addIntegerOption((option) =>
          option
            .setName('min')
            .setDescription('XP minimum par message')
            .setMinValue(1)
            .setMaxValue(MAX_XP),
        )
        .addIntegerOption((option) =>
          option
            .setName('max')
            .setDescription('XP maximum par message')
            .setMinValue(1)
            .setMaxValue(MAX_XP),
        )
        .addIntegerOption((option) =>
          option
            .setName('delai')
            .setDescription('Secondes à attendre entre deux gains')
            .setMinValue(0)
            .setMaxValue(MAX_COOLDOWN_SECONDS),
        ),
    ),

  async execute(interaction) {
    const { guildId, options } = interaction;
    const subcommand = options.getSubcommand();

    if (subcommand === 'annonces') {
      const channel = options.getChannel('salon', false, [
        ChannelType.GuildText,
        ChannelType.GuildAnnouncement,
      ]);
      const me = interaction.guild.members.me;
      if (
        channel &&
        me &&
        !channel
          .permissionsFor(me)
          .has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])
      ) {
        throw new UserError(`Je ne peux pas écrire dans ${channel}. Vérifie mes permissions.`);
      }
      await updateGuildConfig(guildId, { levelUpChannel: channel?.id ?? null });
    } else if (subcommand === 'xp') {
      const min = options.getInteger('min') ?? undefined;
      const max = options.getInteger('max') ?? undefined;
      const seconds = options.getInteger('delai');
      if (min === undefined && max === undefined && seconds === null) {
        throw new UserError('Indique au moins un réglage à modifier.');
      }
      await updateXpSettings(guildId, {
        min,
        max,
        cooldownMs: seconds === null ? undefined : seconds * 1000,
      });
    }

    const { config } = await getGuildSettings(guildId);
    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle('⚙️ Réglages du serveur')
      .addFields(
        {
          name: '📣 Annonces de niveau',
          value: config.levelUpChannel
            ? channelMention(config.levelUpChannel)
            : 'Dans le salon du message',
        },
        { name: '✨ XP par message', value: `${config.xpMin} à ${config.xpMax}`, inline: true },
        {
          name: '⏰ Délai entre deux gains',
          value: config.xpCooldown > 0 ? formatDuration(config.xpCooldown) : 'Aucun',
          inline: true,
        },
      );
    await interaction.reply({
      content: subcommand === 'voir' ? undefined : '✅ Réglages enregistrés.',
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
    });
  },
};
