import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  channelMention,
  roleMention,
} from 'discord.js';

import { customId } from '../../../core/custom-id';
import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend } from '../../../lib/channels';
import { Colors } from '../../../lib/colors';

export const tickets: Command = {
  data: new SlashCommandBuilder()
    .setName('tickets')
    .setDescription('Installe le système de tickets')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('reglages')
        .setDescription("Choisit le rôle de l'équipe et la catégorie des tickets")
        .addRoleOption((option) =>
          option.setName('role').setDescription("Rôle de l'équipe qui répond"),
        )
        .addChannelOption((option) =>
          option
            .setName('categorie')
            .setDescription('Où créer les salons')
            .addChannelTypes(ChannelType.GuildCategory),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('panneau')
        .setDescription("Envoie ici le bouton d'ouverture")
        .addStringOption((option) =>
          option.setName('titre').setDescription('Titre du panneau').setMaxLength(200),
        )
        .addStringOption((option) =>
          option.setName('texte').setDescription('Texte du panneau').setMaxLength(1500),
        ),
    ),
  botPermissions: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { guildId, options, channel } = interaction;
    if (options.getSubcommand() === 'panneau') {
      if (!channel) throw new UserError('Lance cette commande dans un salon.');
      assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
      const embed = new EmbedBuilder()
        .setColor(Colors.primary)
        .setTitle(options.getString('titre') ?? "🎫 Besoin d'aide ?")
        .setDescription(
          options.getString('texte') ??
            "Clique sur le bouton pour ouvrir un ticket. Seuls toi et l'équipe le verrez.",
        );
      const open = new ButtonBuilder()
        .setCustomId(customId('tickets', 'open'))
        .setLabel('Ouvrir un ticket')
        .setEmoji('🎫')
        .setStyle(ButtonStyle.Primary);
      await channel.send({
        embeds: [embed],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(open)],
      });
      await interaction.reply({ content: '✅ Panneau envoyé.', flags: MessageFlags.Ephemeral });
      return;
    }

    const role = options.getRole('role');
    const category = options.getChannel('categorie');
    if (role?.id === guildId) throw new UserError('Choisis un autre rôle que @everyone.');
    if (role || category) {
      await updateGuildConfig(guildId, {
        ...(role && { ticketRole: role.id }),
        ...(category && { ticketCategory: category.id }),
      });
    }
    const { config } = await getGuildSettings(guildId);
    await interaction.reply({
      content: [
        '🎫 **Réglages des tickets**',
        `Équipe : ${config.ticketRole ? roleMention(config.ticketRole) : 'membres qui gèrent les salons'}`,
        `Catégorie : ${config.ticketCategory ? channelMention(config.ticketCategory) : 'aucune'}`,
      ].join('\n'),
      flags: MessageFlags.Ephemeral,
    });
  },
};
