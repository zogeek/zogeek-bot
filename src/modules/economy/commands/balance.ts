import { EmbedBuilder, SlashCommandBuilder, escapeMarkdown } from 'discord.js';

import type { Command } from '../../../core/module';
import { getOrCreateUser } from '../../../database/users';
import { Colors } from '../../../lib/colors';
import { formatCoins } from '../../../lib/format';

export const balance: Command = {
  data: new SlashCommandBuilder()
    .setName('balance')
    .setDescription("Affiche tes coins, ou ceux d'un autre membre")
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à regarder (toi par défaut)'),
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('user') ?? interaction.user;
    const user = await getOrCreateUser(target.id, interaction.guildId);

    const embed = new EmbedBuilder()
      .setColor(Colors.gold)
      .setTitle(`💰 Solde de ${escapeMarkdown(target.username)}`)
      .setThumbnail(target.displayAvatarURL())
      .addFields(
        { name: '💵 Portefeuille', value: formatCoins(user.coins), inline: true },
        {
          name: '🏦 Banque',
          value: `${formatCoins(user.bank)} sur ${formatCoins(user.bankLimit)}`,
          inline: true,
        },
        { name: '💎 Total', value: formatCoins(user.coins + user.bank), inline: true },
      );
    if (target.id === interaction.user.id) {
      embed.setFooter({ text: 'Gagne des coins avec /daily et /work' });
    }

    await interaction.reply({ embeds: [embed] });
  },
};
