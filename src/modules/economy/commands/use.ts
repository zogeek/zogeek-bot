import { PermissionFlagsBits, SlashCommandBuilder, roleMention } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { itemLabel, respondWithItems } from '../item-choices';
import { getInventory } from '../item.service';
import { useItem } from '../shop.service';

export const use: Command = {
  data: new SlashCommandBuilder()
    .setName('use')
    .setDescription('Utilise un objet de ton inventaire')
    .addStringOption((option) =>
      option
        .setName('objet')
        .setDescription("L'objet à utiliser")
        .setRequired(true)
        .setAutocomplete(true),
    ),
  botPermissions: [PermissionFlagsBits.ManageRoles],

  async execute(interaction) {
    const { guild, member } = interaction;
    const itemId = interaction.options.getString('objet', true);
    await interaction.deferReply();
    const item = await useItem(member.id, guild.id, itemId, async (roleId) => {
      const role = guild.roles.cache.get(roleId);
      if (!role) throw new UserError("Le rôle de cet objet n'existe plus.");
      if (!role.editable) throw new UserError('Je ne peux pas donner ce rôle : il est trop haut.');
      if (member.roles.cache.has(roleId)) throw new UserError('Tu as déjà ce rôle.');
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
      inventory.map((row) => row.item).filter((item) => item.roleId),
    );
  },
};
