import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatNumber } from '../../../lib/format';
import { getRank, xpForLevel } from '../level.service';

const BAR_LENGTH = 12;

export const rank: Command = {
  data: new SlashCommandBuilder()
    .setName('rank')
    .setDescription('Affiche ton niveau et ta place dans le classement')
    .addUserOption((option) =>
      option.setName('utilisateur').setDescription("Voir le niveau d'un autre utilisateur"),
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('utilisateur') ?? interaction.user;
    if (target.bot) throw new UserError("Les bots ne gagnent pas d'XP !");

    const { user, rank: position } = await getRank(target.id, interaction.guildId);
    const start = xpForLevel(user.level);
    const needed = xpForLevel(user.level + 1) - start;
    const current = user.xp - start;
    const filled = Math.floor((current / needed) * BAR_LENGTH);

    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle(`📈 Niveau de ${target.username}`)
      .setThumbnail(target.displayAvatarURL())
      .addFields(
        { name: '⭐ Niveau', value: String(user.level), inline: true },
        { name: '🏆 Place', value: position ? `#${position}` : 'Non classé', inline: true },
        { name: '✨ XP totale', value: formatNumber(user.xp), inline: true },
        {
          name: `Vers le niveau ${user.level + 1}`,
          value: `${'▰'.repeat(filled)}${'▱'.repeat(BAR_LENGTH - filled)} ${formatNumber(current)} / ${formatNumber(needed)} XP`,
        },
      );
    await interaction.reply({ embeds: [embed] });
  },
};
