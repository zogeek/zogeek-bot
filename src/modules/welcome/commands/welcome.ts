import { ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend, sendProblem } from '../../../lib/channels';
import { truncate } from '../../../lib/format';
import { assertMayDistribute } from '../../../lib/roles';
import { channelSetting, roleSetting, settingsMessage } from '../../../lib/settings';
import { variableList, variableWarning } from '../../../lib/template';
import { DEFAULT_WELCOME, VARIABLES, fillTemplate } from '../welcome.service';

/** Une fois le membre parti, Discord ne sait plus afficher sa mention. */
const goodbyeWarning = (text: string) =>
  text.includes('{membre}')
    ? "\n⚠️ Après un départ, `{membre}` s'affiche souvent comme un simple numéro. Utilise plutôt `{pseudo}`."
    : '';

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
            .setDescription(`Texte à envoyer. Variables : ${variableList(VARIABLES)}`)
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
    const { guild, guildId, options, member } = interaction;
    const subcommand = options.getSubcommand();
    let done: string | undefined;

    if (subcommand === 'message') {
      const channel = options.getChannel('channel', true, [ChannelType.GuildText]);
      assertCanSend(channel);
      const text = options.getString('text');
      const { config } = await getGuildSettings(guildId);
      await updateGuildConfig(guildId, {
        welcomeChannel: channel.id,
        welcomeMessage: text ?? config.welcomeMessage ?? DEFAULT_WELCOME,
      });
      done = `✅ Les nouveaux membres seront accueillis dans ${channel}.${variableWarning(text, VARIABLES)}`;
    } else if (subcommand === 'goodbye') {
      const text = options.getString('text');
      const { config } = await getGuildSettings(guildId);
      if (text && !config.welcomeChannel) {
        throw new UserError("Il manque un salon. Choisis-le d'abord avec `/welcome message`.");
      }
      await updateGuildConfig(guildId, { goodbyeMessage: text });
      done = text
        ? `✅ Message de départ enregistré.${goodbyeWarning(text)}${variableWarning(text, VARIABLES)}`
        : "✅ Plus aucun message n'est envoyé au départ d'un membre.";
    } else if (subcommand === 'role') {
      const role = options.getRole('role');
      if (role) assertMayDistribute(member, role);
      await updateGuildConfig(guildId, { autoRole: role?.id ?? null });
      const { config } = await getGuildSettings(guildId);
      done = role
        ? `✅ ${role} sera donné à chaque nouveau membre.` +
          (role.id === config.verifiedRole
            ? "\n⚠️ C'est aussi le rôle de vérification : le bouton de `/security verification` ne filtre plus personne. Choisis un autre rôle."
            : '')
        : "✅ Plus aucun rôle n'est donné aux nouveaux membres.";
    } else if (subcommand === 'disable') {
      await updateGuildConfig(guildId, {
        welcomeChannel: null,
        welcomeMessage: null,
        goodbyeMessage: null,
      });
      done = '✅ Messages de bienvenue et de départ arrêtés. Leurs textes sont effacés.';
      const { config } = await getGuildSettings(guildId);
      if (config.autoRole) {
        done +=
          "\nℹ️ Le rôle automatique est toujours donné. Pour l'arrêter : `/welcome role`, sans choisir de rôle.";
      }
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
            value: channelSetting(
              guild,
              config.welcomeChannel,
              'Aucun. Choisis-le avec `/welcome message`.',
              sendProblem,
            ),
            inline: true,
          },
          {
            name: '🎭 Rôle automatique',
            value: roleSetting(guild, config.autoRole, 'Aucun', { given: true }),
            inline: true,
          },
          { name: '📥 Message de bienvenue', value: preview(config.welcomeMessage) },
          { name: '📤 Message de départ', value: preview(config.goodbyeMessage) },
        ],
        {
          done,
          footer: `Variables des messages : ${variableList(VARIABLES)}`,
        },
      ),
      flags: MessageFlags.Ephemeral,
    });
  },
};
