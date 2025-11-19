import { Client, Events } from 'discord.js';

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client: Client) {
    if (!client.user) return;
    
    console.log('');
    console.log('='.repeat(50));
    console.log(`✅ Bot connecté avec succès !`);
    console.log(`👤 Connecté en tant que: ${client.user.tag}`);
    console.log(`🆔 ID: ${client.user.id}`);
    console.log(`📊 Serveurs: ${client.guilds.cache.size}`);
    console.log(`👥 Utilisateurs: ${client.users.cache.size}`);
    console.log(`⚡ Prêt à recevoir des commandes !`);
    console.log('='.repeat(50));
    console.log('');

    client.user.setPresence({
      activities: [{ name: '/help | zogeek.fr', type: 0 }],
      status: 'online',
    });
  },
};