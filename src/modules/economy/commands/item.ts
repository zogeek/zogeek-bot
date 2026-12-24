import { EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { ItemCategory } from '../../../generated/prisma/client';
import { Colors } from '../../../lib/colors';
import { assertAssignableRole } from '../../../lib/roles';
import { itemLabel, respondWithItems } from '../item-choices';
import { describeItem } from './shop';
import { getShop, saveItem, withdrawItem } from '../shop.service';

const MAX_PRICE = 1_000_000;

export const item: Command = {
  data: new SlashCommandBuilder()
    .setName('item')
    .setDescription('Gère les objets de la boutique')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Crée un objet, ou remplace celui qui porte ce nom')
        .addStringOption((option) =>
          option
            .setName('name')
            .setDescription("Nom de l'objet")
            .setRequired(true)
            .setMaxLength(50),
        )
        .addIntegerOption((option) =>
          option
            .setName('price')
            .setDescription("Prix d'achat en coins")
            .setRequired(true)
            .setMinValue(0)
            .setMaxValue(MAX_PRICE),
        )
        .addIntegerOption((option) =>
          option
            .setName('sell-price')
            .setDescription('Prix de revente (0 par défaut : invendable)')
            .setMinValue(0)
            .setMaxValue(MAX_PRICE),
        )
        .addStringOption((option) =>
          option
            .setName('description')
            .setDescription('Phrase affichée dans la boutique')
            .setMaxLength(90),
        )
        .addStringOption((option) =>
          option.setName('emoji').setDescription("Emoji de l'objet").setMaxLength(40),
        )
        .addRoleOption((option) =>
          option.setName('role').setDescription("Rôle donné quand on utilise l'objet"),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Retire un objet de la vente, sans toucher aux inventaires')
        .addStringOption((option) =>
          option
            .setName('item')
            .setDescription("L'objet à retirer")
            .setRequired(true)
            .setAutocomplete(true),
        ),
    ),

  async execute(interaction) {
    const { guildId, options } = interaction;
    if (options.getSubcommand() === 'remove') {
      await withdrawItem(guildId, options.getString('item', true));
      await interaction.reply({
        content: "✅ L'objet n'est plus en vente. Les membres gardent ceux qu'ils possèdent.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const role = options.getRole('role');
    if (role) assertAssignableRole(interaction.member, role);
    const name = options.getString('name', true).trim();
    if (!name) throw new UserError("Le nom de l'objet est vide. Écris au moins une lettre.");
    const saved = await saveItem(guildId, {
      name,
      price: options.getInteger('price', true),
      sellPrice: options.getInteger('sell-price') ?? 0,
      description: options.getString('description'),
      emoji: options.getString('emoji'),
      category: role ? ItemCategory.CONSUMABLE : ItemCategory.COLLECTIBLE,
      roleId: role?.id ?? null,
    });
    await interaction.reply({
      content: `✅ ${itemLabel(saved)} est en vente. Voici ce que les membres verront dans \`/shop\`.`,
      // Une option oubliée efface le texte ou le rôle d'avant : le montrer tout de suite.
      embeds: [
        new EmbedBuilder()
          .setColor(Colors.primary)
          .setDescription(describeItem(saved, interaction.guild))
          .setFooter({
            text: "Pour changer l'objet, relance /item set avec toutes ses options : celles que tu oublies sont effacées.",
          }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },

  async autocomplete(interaction) {
    const items = await getShop(interaction.guildId);
    await respondWithItems(
      interaction,
      items.map((item) => ({ item })),
    );
  },
};
