import { Events, Interaction } from 'discord.js';

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction: Interaction) {
    // Vérifier si c'est une commande slash
    if (!interaction.isChatInputCommand()) return;

    const command = interaction.client.commands.get(interaction.commandName);

    // Si la commande n'existe pas
    if (!command) {
      console.error(`❌ Aucune commande trouvée pour ${interaction.commandName}`);
      return;
    }

    try {
      console.log(`⚡ ${interaction.user.tag} utilise /${interaction.commandName}`);
      await command.execute(interaction);
    } catch (error) {
      console.error(`❌ Erreur lors de l'exécution de ${interaction.commandName}:`, error);
      
      const errorMessage = {
        content: '❌ Une erreur est survenue lors de l\'exécution de cette commande.',
        ephemeral: true,
      };

      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(errorMessage);
      } else {
        await interaction.reply(errorMessage);
      }
    }
  },
};