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
import { assertAssignableRole } from '../../../lib/roles';
import { DEFAULT_WELCOME, fillTemplate } from '../welcome.service';

const VARIABLES = '{membre}, {pseudo}, {serveur}, {nombre}';

export const accueil: Command = {
  data: new SlashCommandBuilder()
    .setName('accueil')
    .setDescription("Règle l'accueil des nouveaux membres")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('message')
        .setDescription('Active le message de bienvenue')
        .addChannelOption((option) =>
          option
            .setName('salon')
            .setDescription('Où envoyer les messages')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText),
        )
        .addStringOption((option) =>
          option.setName('texte').setDescription(`Variables : ${VARIABLES}`).setMaxLength(1500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('depart')
        .setDescription('Règle le message de départ, envoyé dans le même salon')
        .addStringOption((option) =>
          option
            .setName('texte')
            .setDescription('Laisse vide pour ne plus rien envoyer')
            .setMaxLength(1500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('role')
        .setDescription('Donne un rôle à chaque nouveau membre')
        .addRoleOption((option) =>
          option.setName('role').setDescription('Laisse vide pour ne plus en donner'),
        ),
    )
    .addSubcommand((sub) => sub.setName('voir').setDescription("Affiche l'accueil actuel"))
    .addSubcommand((sub) =>
      sub.setName('desactiver').setDescription('Arrête les messages de bienvenue et de départ'),
    ),

  async execute(interaction) {
    const { guildId, options, member } = interaction;
    const subcommand = options.getSubcommand();

    if (subcommand === 'message') {
      const channel = options.getChannel('salon', true, [ChannelType.GuildText]);
      assertCanSend(channel);
      const text = options.getString('texte');
      const { config } = await getGuildSettings(guildId);
      await updateGuildConfig(guildId, {
        welcomeChannel: channel.id,
        welcomeMessage: text ?? config.welcomeMessage ?? DEFAULT_WELCOME,
      });
    } else if (subcommand === 'depart') {
      const text = options.getString('texte');
      const { config } = await getGuildSettings(guildId);
      if (text && !config.welcomeChannel) {
        throw new UserError("Choisis d'abord un salon avec `/accueil message`.");
      }
      await updateGuildConfig(guildId, { goodbyeMessage: text });
    } else if (subcommand === 'role') {
      const role = options.getRole('role');
      if (role) assertAssignableRole(member, role);
      await updateGuildConfig(guildId, { autoRole: role?.id ?? null });
    } else if (subcommand === 'desactiver') {
      await updateGuildConfig(guildId, {
        welcomeChannel: null,
        welcomeMessage: null,
        goodbyeMessage: null,
      });
    }

    const { config } = await getGuildSettings(guildId);
    const preview = (template: string | null) =>
      template ? fillTemplate(template, member).slice(0, 800) : 'Désactivé';
    await interaction.reply({
      content: [
        `📣 **Salon :** ${config.welcomeChannel ? channelMention(config.welcomeChannel) : 'Aucun'}`,
        `🎭 **Rôle automatique :** ${config.autoRole ? roleMention(config.autoRole) : 'Aucun'}`,
        `👋 **Bienvenue :** ${preview(config.welcomeMessage)}`,
        `🚪 **Départ :** ${preview(config.goodbyeMessage)}`,
      ].join('\n'),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  },
};
