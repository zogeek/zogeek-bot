import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';

import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend, sendProblem } from '../../../lib/channels';
import { truncate } from '../../../lib/format';
import { assertAssignableRole } from '../../../lib/roles';
import { channelSetting, roleSetting, settingsMessage } from '../../../lib/settings';
import { variableList, variableWarning } from '../../../lib/template';
import { VARIABLES, fillMessage } from '../celebrate';

async function run(
  interaction: ChatInputCommandInteraction<'cached'>,
): Promise<string | undefined> {
  const { guildId, member, options } = interaction;
  const subcommand = options.getSubcommand();
  if (subcommand === 'settings') {
    const channel = options.getChannel('channel', true, [
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
    ]);
    assertCanSend(channel);
    const message = options.getString('message')?.trim() || undefined;
    await updateGuildConfig(guildId, {
      birthdayChannel: channel.id,
      // Une option absente garde le réglage actuel.
      birthdayHour: options.getInteger('hour') ?? undefined,
      birthdayMessage: message,
    });
    return `✅ Les anniversaires seront annoncés dans ${channel}. Les membres donnent leur date avec \`/birthday set\`.${variableWarning(message ?? null, VARIABLES)}`;
  }
  if (subcommand === 'role') {
    const role = options.getRole('role');
    if (role) assertAssignableRole(member, role);
    await updateGuildConfig(guildId, { birthdayRole: role?.id ?? null });
    return role
      ? `✅ ${role} sera donné le jour de l'anniversaire, puis retiré à minuit.`
      : "✅ Plus aucun rôle n'est donné le jour de l'anniversaire.";
  }
  if (subcommand === 'disable') {
    await updateGuildConfig(guildId, { birthdayChannel: null });
    return '✅ Les anniversaires ne sont plus annoncés. Les dates des membres sont gardées.';
  }
  return undefined;
}

export const birthdays: Command = {
  data: new SlashCommandBuilder()
    .setName('birthdays')
    .setDescription("Règle l'annonce des anniversaires")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('settings')
        .setDescription("Choisit le salon, l'heure et le texte des annonces")
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Où annoncer les anniversaires')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addIntegerOption((option) =>
          option
            .setName('hour')
            .setDescription("Heure de l'annonce, à Paris (9 au départ)")
            .setMinValue(0)
            .setMaxValue(23),
        )
        .addStringOption((option) =>
          option
            .setName('message')
            .setDescription(`Texte à envoyer. Variables : ${variableList(VARIABLES)}`)
            .setMaxLength(1000),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('role')
        .setDescription("Donne un rôle le jour de l'anniversaire")
        .addRoleOption((option) =>
          option
            .setName('role')
            .setDescription('Rôle à donner. Laisse vide pour ne plus en donner'),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('disable').setDescription("Arrête les annonces d'anniversaire"),
    )
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('Affiche les réglages des anniversaires'),
    ),

  async execute(interaction) {
    const done = await run(interaction);
    const { config } = await getGuildSettings(interaction.guildId);
    await interaction.reply({
      ...settingsMessage(
        '🎂 Anniversaires',
        [
          {
            name: '📣 Salon',
            value: channelSetting(
              interaction.guild,
              config.birthdayChannel,
              'Aucun. Choisis-le avec `/birthdays settings`.',
              sendProblem,
            ),
            inline: true,
          },
          { name: '⏰ Heure', value: `${config.birthdayHour} h (Paris)`, inline: true },
          {
            name: '🎭 Rôle du jour',
            value: roleSetting(interaction.guild, config.birthdayRole, 'Aucun', { given: true }),
            inline: true,
          },
          {
            name: '💬 Message',
            value: truncate(
              fillMessage(config.birthdayMessage, interaction.guild, [interaction.user.id]),
              1000,
            ),
          },
        ],
        { done, footer: `Variables du message : ${variableList(VARIABLES)}` },
      ),
      flags: MessageFlags.Ephemeral,
    });
  },
};
