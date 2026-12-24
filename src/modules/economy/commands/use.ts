import { PermissionFlagsBits, SlashCommandBuilder, roleMention } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { formatNumber } from '../../../lib/format';
import { assertDistributable } from '../../../lib/roles';
import { itemLabel, respondWithItems } from '../item-choices';
import { getInventory } from '../item.service';
import { useItem } from '../shop.service';

export const use: Command = {
  data: new SlashCommandBuilder()
    .setName('use')
    .setDescription('Utilise un objet de ton inventaire pour recevoir son rôle')
    .addStringOption((option) =>
      option
        .setName('item')
        .setDescription("L'objet à utiliser, à choisir dans la liste")
        .setRequired(true)
        .setAutocomplete(true),
    ),
  botPermissions: [PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { guild, member } = interaction;
    const itemId = interaction.options.getString('item', true);
    await interaction.deferReply();
    const item = await useItem(member.id, guild.id, itemId, async (roleId) => {
      const role = guild.roles.cache.get(roleId);
      if (!role)
        throw new UserError(
          "Le rôle de cet objet n'existe plus. Ton objet est gardé : préviens l'équipe du serveur.",
        );
      assertDistributable(role);
      if (member.roles.cache.has(roleId))
        throw new UserError('Tu as déjà le rôle de cet objet. Il reste dans ton inventaire.');
      await member.roles.add(role, 'Objet utilisé');
    });
    await interaction.editReply({
      content: `✨ Tu utilises ${itemLabel(item)} et reçois ${roleMention(item.roleId ?? '')} !`,
      allowedMentions: { parse: [] },
    });
  },

  async autocomplete(interaction) {
    const inventory = await getInventory(interaction.user.id, interaction.guildId);
    await respondWithItems(
      interaction,
      inventory
        .filter(({ item }) => item.roleId)
        .map(({ item, quantity }) => ({ item, detail: `tu en as ${formatNumber(quantity)}` })),
    );
  },
};
