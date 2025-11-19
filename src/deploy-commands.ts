import { REST, Routes } from 'discord.js';
import { config } from 'dotenv';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';

config();

const commands: any[] = [];
const commandsByCategory: { [key: string]: number } = {};

// Fonction pour lire récursivement les commandes
function loadCommandsRecursively(dir: string) {
  const files = readdirSync(dir);
  
  for (const file of files) {
    const filePath = join(dir, file);
    const stat = statSync(filePath);
    
    if (stat.isDirectory()) {
      loadCommandsRecursively(filePath);
    } else if (file.endsWith('.ts') || file.endsWith('.js')) {
      try {
        const command = require(filePath);
        
        if ('data' in command && 'execute' in command) {
          commands.push(command.data.toJSON());
          
          const relativePath = filePath.replace(__dirname, '.');
          const category = relativePath.split('/')[2] || 'root';
          
          if (!commandsByCategory[category]) {
            commandsByCategory[category] = 0;
          }
          commandsByCategory[category]++;
          
          console.log(`  ✅ ${command.data.name}`);
        }
      } catch (error) {
        console.error(`❌ Erreur lors du chargement de ${filePath}:`, error);
      }
    }
  }
}

const commandsPath = join(__dirname, 'commands');
console.log('📦 Chargement des commandes...');
loadCommandsRecursively(commandsPath);

// Afficher le résumé par catégorie
console.log('');
console.log('📊 Résumé par catégorie:');
for (const [category, count] of Object.entries(commandsByCategory)) {
  console.log(`  📁 ${category}: ${count} commande(s)`);
}
console.log('');

const rest = new REST().setToken(process.env.DISCORD_TOKEN!);

(async () => {
  try {
    console.log('');
    console.log(`🔄 Déploiement de ${commands.length} commande(s) slash...`);

    // Déployer globalement (peut prendre jusqu'à 1h)
    // Pour tester rapidement, utilise le déploiement de guilde ci-dessous
    /*
    const data = await rest.put(
      Routes.applicationCommands(process.env.CLIENT_ID!),
      { body: commands },
    ) as any[];
     */

    // Déploiement de guilde (instantané - pour le dev)
    // Décommente ces lignes et commente celles du dessus pour tester rapidement
    
    const data = await rest.put(
      Routes.applicationGuildCommands(process.env.CLIENT_ID!, process.env.GUILD_ID!),
      { body: commands },
    ) as any[];
    

    console.log('');
    console.log('='.repeat(50));
    console.log(`✅ ${data.length} commande(s) déployée(s) avec succès !`);
    console.log('='.repeat(50));
    console.log('');
    console.log('💡 Si tu ne vois pas les commandes, attends jusqu\'à 1h');
    console.log('💡 Pour les voir instantanément, utilise le déploiement de guilde');
    console.log('');
  } catch (error) {
    console.error('❌ Erreur lors du déploiement:', error);
  }
})();