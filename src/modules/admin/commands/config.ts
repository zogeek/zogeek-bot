import { ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend, sendProblem } from '../../../lib/channels';
import { formatCoins, formatDuration, formatNumber } from '../../../lib/format';
import { channelSetting, settingsMessage } from '../../../lib/settings';
import { isPublic } from '../../logs/log.service';
import { updateEconomySettings, updateXpSettings } from '../config.service';

const MAX_XP = 1000;
const MAX_REWARD = 1_000_000;
const MAX_COOLDOWN_SECONDS = 3600;

export const configCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('config')
    .setDescription("Règle le journal, les annonces, l'économie et l'XP")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub.setName('view').setDescription('Affiche les réglages actuels'))
    .addSubcommand((sub) =>
      sub
        .setName('announcements')
        .setDescription('Choisit où annoncer les passages de niveau')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Laisse vide pour annoncer dans le salon du message')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('logs')
        .setDescription('Choisit le salon où noter sanctions, départs et messages supprimés')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Laisse vide pour arrêter le journal')
            .addChannelTypes(ChannelType.GuildText),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('economy')
        .setDescription('Règle les gains de /daily et /work')
        .addIntegerOption((option) =>
          option
            .setName('daily')
            .setDescription('Coins donnés par /daily')
            .setMinValue(1)
            .setMaxValue(MAX_REWARD),
        )
        .addIntegerOption((option) =>
          option
            .setName('work-min')
            .setDescription('Gain minimum de /work, en coins')
            .setMinValue(1)
            .setMaxValue(MAX_REWARD),
        )
        .addIntegerOption((option) =>
          option
            .setName('work-max')
            .setDescription('Gain maximum de /work, en coins')
            .setMinValue(1)
            .setMaxValue(MAX_REWARD),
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
            .setName('cooldown')
            .setDescription('Secondes à attendre entre deux gains')
            .setMinValue(0)
            .setMaxValue(MAX_COOLDOWN_SECONDS),
        ),
    ),

  async execute(interaction) {
    const { guild, guildId, options } = interaction;
    const subcommand = options.getSubcommand();

    if (subcommand === 'announcements') {
      const channel = options.getChannel('channel', false, [
        ChannelType.GuildText,
        ChannelType.GuildAnnouncement,
      ]);
      if (channel) assertCanSend(channel);
      await updateGuildConfig(guildId, { levelUpChannel: channel?.id ?? null });
    } else if (subcommand === 'logs') {
      const channel = options.getChannel('channel', false, [ChannelType.GuildText]);
      if (channel) assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
      await updateGuildConfig(guildId, { logsChannel: channel?.id ?? null });
    } else if (subcommand === 'economy') {
      const daily = options.getInteger('daily') ?? undefined;
      const workMin = options.getInteger('work-min') ?? undefined;
      const workMax = options.getInteger('work-max') ?? undefined;
      if (daily === undefined && workMin === undefined && workMax === undefined) {
        throw new UserError(
          'Indique au moins un réglage à modifier : `daily`, `work-min` ou `work-max`.',
        );
      }
      await updateEconomySettings(guildId, { daily, workMin, workMax });
    } else if (subcommand === 'xp') {
      const min = options.getInteger('min') ?? undefined;
      const max = options.getInteger('max') ?? undefined;
      const seconds = options.getInteger('cooldown');
      if (min === undefined && max === undefined && seconds === null) {
        throw new UserError('Indique au moins un réglage à modifier : `min`, `max` ou `cooldown`.');
      }
      await updateXpSettings(guildId, {
        min,
        max,
        cooldownMs: seconds === null ? undefined : seconds * 1000,
      });
    }

    const { config, disabledModules } = await getGuildSettings(guildId);
    const journal = config.logsChannel ? guild.channels.cache.get(config.logsChannel) : undefined;
    const warning =
      subcommand === 'logs' && journal && (await isPublic(journal))
        ? "\n⚠️ Ce salon est visible par tous : réserve-le à l'équipe. En attendant, le texte des salons privés y est masqué et les tickets ne peuvent pas être archivés."
        : '';
    const fields = [
      {
        name: '📣 Annonces de niveau',
        value: channelSetting(
          guild,
          config.levelUpChannel,
          'Dans le salon du message',
          sendProblem,
        ),
      },
      {
        name: '📜 Journal',
        value: channelSetting(guild, config.logsChannel, 'Désactivé', (channel) =>
          sendProblem(channel, [PermissionFlagsBits.EmbedLinks]),
        ),
      },
      { name: '✨ XP par message', value: `${config.xpMin} à ${config.xpMax}`, inline: true },
      {
        name: '⏰ Délai entre deux gains',
        value: config.xpCooldown > 0 ? formatDuration(config.xpCooldown) : 'Aucun',
        inline: true,
      },
      {
        name: '💰 Économie',
        value: `/daily : ${formatCoins(config.dailyAmount)}\n/work : ${formatNumber(config.workMinAmount)} à ${formatCoins(config.workMaxAmount)}`,
      },
    ];
    // Leurs réglages s'enregistrent quand même : sans ce rappel, on chercherait la panne ailleurs.
    const stopped = ['levels', 'logs', 'economy'].filter((name) => disabledModules.has(name));
    const labels = stopped.map(
      (name) => `**${interaction.client.registry.modules.get(name)?.label ?? name}**`,
    );
    await interaction.reply({
      ...settingsMessage('⚙️ Réglages du serveur', fields, {
        description:
          stopped.length > 0
            ? `⚠️ Sans effet pour le moment, car désactivé : ${labels.join(', ')}. Pour réactiver un module : \`/modules enable\`.`
            : undefined,
        done: subcommand === 'view' ? undefined : `✅ Réglages enregistrés.${warning}`,
        footer: 'Pour changer un réglage : /config, puis choisis la partie à régler',
      }),
      flags: MessageFlags.Ephemeral,
    });
  },
};
