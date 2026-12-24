import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

import { customId } from '../../../core/custom-id';
import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend, fullCategoryProblem } from '../../../lib/channels';
import { Colors } from '../../../lib/colors';
import { channelSetting, roleSetting, settingsMessage } from '../../../lib/settings';
import { canNotify, ticketProblem } from '../ticket.channel';

export const tickets: Command = {
  data: new SlashCommandBuilder()
    .setName('tickets')
    .setDescription("Installe les tickets : équipe, catégorie et bouton d'ouverture")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('settings')
        .setDescription("Choisit l'équipe et la catégorie. Sans option, affiche les réglages")
        .addRoleOption((option) =>
          option.setName('role').setDescription("Rôle de l'équipe qui répond"),
        )
        .addChannelOption((option) =>
          option
            .setName('category')
            .setDescription('Catégorie où créer les salons des tickets')
            .addChannelTypes(ChannelType.GuildCategory),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('panel')
        .setDescription('Envoie dans ce salon le bouton pour ouvrir un ticket')
        .addStringOption((option) =>
          option
            .setName('title')
            .setDescription("Titre du panneau (« Besoin d'aide ? » par défaut)")
            .setMaxLength(200),
        )
        .addStringOption((option) =>
          option
            .setName('text')
            .setDescription('Texte sous le titre (une consigne simple par défaut)')
            .setMaxLength(1500),
        ),
    ),
  botPermissions: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { guild, guildId, options, channel } = interaction;
    if (options.getSubcommand() === 'panel') {
      if (!channel) throw new UserError('Lance cette commande dans un salon de texte.');
      assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
      const embed = new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle(options.getString('title') ?? "🎫 Besoin d'aide ?")
        .setDescription(
          options.getString('text') ??
            "Clique sur le bouton pour ouvrir un ticket. Il ne sera visible que par toi et l'équipe.",
        );
      const open = new ButtonBuilder()
        .setCustomId(customId('tickets', 'open'))
        .setLabel('Ouvrir un ticket')
        .setEmoji('🎫')
        .setStyle(ButtonStyle.Primary);
      const problem = ticketProblem(guild);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await channel.send({
        embeds: [embed],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(open)],
      });
      await interaction.editReply(
        '✅ Panneau envoyé. Choisis qui répond aux tickets avec `/tickets settings`.' +
          // Sinon, le premier membre qui clique découvrirait la panne.
          (problem ? `\n⚠️ Son bouton ne marchera pas encore. ${problem}` : ''),
      );
      return;
    }

    const role = options.getRole('role');
    const category = options.getChannel('category');
    if (role?.id === guildId)
      throw new UserError(
        "@everyone donnerait accès aux tickets à tout le monde. Choisis le rôle de l'équipe.",
      );
    if (role || category) {
      await updateGuildConfig(guildId, {
        ...(role && { ticketRole: role.id }),
        ...(category && { ticketCategory: category.id }),
      });
    }
    const { config } = await getGuildSettings(guildId);
    const problem = ticketProblem(guild);
    const team = config.ticketRole ? guild.roles.cache.get(config.ticketRole) : undefined;
    const silent =
      team && !canNotify(team)
        ? "\n⚠️ L'équipe ne sera pas notifiée des nouveaux tickets. Dans Paramètres du serveur > Rôles, permets à tout le monde de mentionner ce rôle."
        : '';
    await interaction.reply({
      ...settingsMessage(
        '🎫 Réglages des tickets',
        [
          ...(problem ? [{ name: '⚠️ Tickets bloqués', value: problem }] : []),
          {
            name: '👥 Équipe',
            value:
              roleSetting(guild, config.ticketRole, 'Les membres qui gèrent les salons', {
                given: false,
              }) + silent,
          },
          {
            name: '📁 Catégorie des nouveaux tickets',
            value: channelSetting(guild, config.ticketCategory, 'Aucune', fullCategoryProblem),
          },
        ],
        {
          done: role || category ? '✅ Réglages enregistrés.' : undefined,
          footer: "Pour envoyer le bouton d'ouverture dans un salon : /tickets panel",
        },
      ),
      flags: MessageFlags.Ephemeral,
    });
  },
};
