import { Client, GatewayIntentBits, Collection } from 'discord.js';
import { config } from 'dotenv';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';

config();

declare module 'discord.js' {
  export interface Client {
    commands: Collection<string, any>;
  }
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

client.commands = new Collection();

const commandsByCategory: { [key: string]: number } = {};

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
          client.commands.set(command.data.name, command);
          
          const relativePath = filePath.replace(__dirname, '.');
          const category = relativePath.split('/')[2] || 'root';
          
          if (!commandsByCategory[category]) {
            commandsByCategory[category] = 0;
          }
          commandsByCategory[category]++;
          
          console.log(`  ✅ ${command.data.name}`);
        } else {
          console.log(`⚠️  [ATTENTION] La commande ${file} manque "data" ou "execute"`);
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

console.log('');
console.log('📊 Résumé par catégorie:');
for (const [category, count] of Object.entries(commandsByCategory)) {
  console.log(`  📁 ${category}: ${count} commande(s)`);
}
console.log('');

const eventsPath = join(__dirname, 'events');
const eventFiles = readdirSync(eventsPath).filter(
  file => file.endsWith('.ts') || file.endsWith('.js')
);

console.log('📦 Chargement des événements...');
for (const file of eventFiles) {
  const filePath = join(eventsPath, file);
  const event = require(filePath);
  
  if (event.once) {
    client.once(event.name, (...args) => event.execute(...args));
  } else {
    client.on(event.name, (...args) => event.execute(...args));
  }
  console.log(`✅ Événement chargé: ${event.name}`);
}

client.login(process.env.DISCORD_TOKEN).catch((error) => {
  console.error('❌ Erreur de connexion:', error);
  process.exit(1);
});

process.on('unhandledRejection', (error) => {
  console.error('❌ Erreur non gérée:', error);
});