import { EmbedBuilder, SlashCommandBuilder, escapeMarkdown } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { Colors } from '../../../lib/colors';
import { formatNumber } from '../../../lib/format';
import { getRank, xpForLevel } from '../level.service';
import { getNextReward } from '../reward.service';

/** Assez court pour tenir sur une ligne de téléphone. */
const BAR_LENGTH = 10;

export const rank: Command = {
  data: new SlashCommandBuilder()
    .setName('rank')
    .setDescription("Affiche ton niveau, ton XP et ta place, ou ceux d'un autre membre")
    .addUserOption((option) =>
      option.setName('user').setDescription('Le membre à regarder (toi par défaut)'),
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('user') ?? interaction.user;
    if (target.bot) throw new UserError("Les bots ne gagnent pas d'XP. Choisis un membre.");

    const { user, rank: position } = await getRank(target.id, interaction.guildId);
    const start = xpForLevel(user.level);
    const needed = xpForLevel(user.level + 1) - start;
    const current = user.xp - start;
    const filled = Math.floor((current / needed) * BAR_LENGTH);

    const embed = new EmbedBuilder()
      .setColor(Colors.gold)
      .setTitle(`📈 Niveau de ${escapeMarkdown(target.username)}`)
      .setThumbnail(target.displayAvatarURL())
      .addFields(
        { name: '⭐ Niveau', value: String(user.level), inline: true },
        {
          name: '🏆 Place',
          value: position ? `#${formatNumber(position)}` : 'Non classé',
          inline: true,
        },
        { name: '✨ XP totale', value: formatNumber(user.xp), inline: true },
        {
          name: `Vers le niveau ${user.level + 1}`,
          value: `${'▰'.repeat(filled)}${'▱'.repeat(BAR_LENGTH - filled)}\n${formatNumber(current)} / ${formatNumber(needed)} XP`,
        },
      );
    const next = await getNextReward(interaction.guild, user.level);
    if (next) {
      embed.addFields({
        name: '🎁 Prochaine récompense',
        value: `${next.role} au niveau **${next.level}**`,
      });
    }
    if (!position) embed.setFooter({ text: "Chaque message envoyé peut rapporter de l'XP" });
    await interaction.reply({ embeds: [embed] });
  },
};
