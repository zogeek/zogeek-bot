import { 
  SlashCommandBuilder, 
  ChatInputCommandInteraction, 
  EmbedBuilder
} from 'discord.js';
import { readdirSync, statSync } from 'fs';
//TODO : faire un choix entre les categories de commandes
module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Affiche la liste des commandes disponibles'),

  async execute(interaction: ChatInputCommandInteraction) {
    const category = readdirSync('./src/commands');
    
    const embed = new EmbedBuilder()
      .setColor('#5865F2')
      .setTitle(`📋 Liste des commandes disponibles`)
      .setThumbnail(interaction.client.user?.displayAvatarURL({ size: 256 }) || null)
      .addFields(
        //TODO : améliorer l'affichage des commandes par catégorie + traduction + Presentation( Caps + Italic)
        category.map(cat => {
          const commands = readdirSync(`./src/commands/${cat}`).filter(file => file.endsWith('.ts') || file.endsWith('.js'));
          return {
            name: `📁 ${cat} (${commands.length})`,
            value: commands.map(cmd => `\`${cmd.replace(/\.ts|\.js$/, '')}\``).join(', ') || 'Aucune commande',
            inline: false,
          };
        })
      )
      .setFooter({ text: `Demandé par ${interaction.user.tag}` })
      .setTimestamp();

    await interaction.reply({ embeds: [embed], flags: 64});
    
  },
};