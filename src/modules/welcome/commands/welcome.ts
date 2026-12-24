import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  channelMention,
  roleMention,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend } from '../../../lib/channels';
import { truncate } from '../../../lib/format';
import { assertAssignableRole } from '../../../lib/roles';
import { settingsMessage } from '../../../lib/settings';
import { DEFAULT_WELCOME, fillTemplate } from '../welcome.service';

const VARIABLES = '{membre}, {pseudo}, {serveur}, {nombre}';

export const welcome: Command = {
  data: new SlashCommandBuilder()
    .setName('welcome')
    .setDescription("Règle l'accueil des nouveaux membres")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('message')
        .setDescription('Choisit le salon et le texte de bienvenue')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Où envoyer les messages de bienvenue et de départ')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText),
        )
        .addStringOption((option) =>
          option
            .setName('text')
            .setDescription(`Texte à envoyer. Variables : ${VARIABLES}`)
            .setMaxLength(1500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('goodbye')
        .setDescription('Règle le message de départ, envoyé dans le même salon')
        .addStringOption((option) =>
          option
            .setName('text')
            .setDescription('Texte à envoyer. Laisse vide pour ne plus rien envoyer')
            .setMaxLength(1500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('role')
        .setDescription('Donne un rôle à chaque nouveau membre')
        .addRoleOption((option) =>
          option
            .setName('role')
            .setDescription('Rôle à donner. Laisse vide pour ne plus en donner'),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('view').setDescription("Affiche un aperçu de l'accueil actuel"),
    )
    .addSubcommand((sub) =>
      sub.setName('disable').setDescription('Arrête les messages de bienvenue et de départ'),
    ),

  async execute(interaction) {
    const { guildId, options, member } = interaction;
    const subcommand = options.getSubcommand();

    if (subcommand === 'message') {
      const channel = options.getChannel('channel', true, [ChannelType.GuildText]);
      assertCanSend(channel);
      const text = options.getString('text');
      const { config } = await getGuildSettings(guildId);
      await updateGuildConfig(guildId, {
        welcomeChannel: channel.id,
        welcomeMessage: text ?? config.welcomeMessage ?? DEFAULT_WELCOME,
      });
    } else if (subcommand === 'goodbye') {
      const text = options.getString('text');
      const { config } = await getGuildSettings(guildId);
      if (text && !config.welcomeChannel) {
        throw new UserError("Il manque un salon. Choisis-le d'abord avec `/welcome message`.");
      }
      await updateGuildConfig(guildId, { goodbyeMessage: text });
    } else if (subcommand === 'role') {
      const role = options.getRole('role');
      if (role) assertAssignableRole(member, role);
      await updateGuildConfig(guildId, { autoRole: role?.id ?? null });
    } else if (subcommand === 'disable') {
      await updateGuildConfig(guildId, {
        welcomeChannel: null,
        welcomeMessage: null,
        goodbyeMessage: null,
      });
    }

    const { config } = await getGuildSettings(guildId);
    const preview = (template: string | null) =>
      template ? truncate(fillTemplate(template, member), 1000) : 'Désactivé';
    await interaction.reply({
      ...settingsMessage(
        '👋 Accueil du serveur',
        [
          {
            name: '📣 Salon',
            value: config.welcomeChannel
              ? channelMention(config.welcomeChannel)
              : 'Aucun. Choisis-le avec `/welcome message`.',
            inline: true,
          },
          {
            name: '🎭 Rôle automatique',
            value: config.autoRole ? roleMention(config.autoRole) : 'Aucun',
            inline: true,
          },
          { name: '📥 Message de bienvenue', value: preview(config.welcomeMessage) },
          { name: '📤 Message de départ', value: preview(config.goodbyeMessage) },
        ],
        {
          done: subcommand === 'view' ? undefined : '✅ Accueil enregistré. Voici un aperçu.',
          footer: `Variables des messages : ${VARIABLES}`,
        },
      ),
      flags: MessageFlags.Ephemeral,
    });
  },
};
