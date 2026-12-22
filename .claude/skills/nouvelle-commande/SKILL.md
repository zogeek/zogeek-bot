---
name: nouvelle-commande
description: Crée une nouvelle commande slash Discord pour zogeek-bot. À utiliser quand l'utilisateur demande d'ajouter une commande au bot (ex. « ajoute /shop », « fais une commande pour voir le classement »).
argument-hint: <nom> [ce que fait la commande]
---

# Nouvelle commande slash

Demande : $ARGUMENTS

1. Choisir la catégorie parmi les dossiers de `src/commands/`, et n'en créer une que si aucune ne convient. Lire une commande voisine pour reprendre son style.
2. Chercher dans `src/database/` si un service couvre déjà le besoin. Par exemple, `LevelService.getLeaderboard`, `EconomyService.withdraw` et `ItemService.getInventory` existent sans commande associée. Sinon, ajouter la méthode au service concerné, pas dans la commande.
3. Créer `src/commands/<catégorie>/<nom>.ts` :

```ts
import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  InteractionContextType,
  MessageFlags,
} from 'discord.js';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('nom')
    .setDescription('Description en français')
    .setContexts(InteractionContextType.Guild),

  async execute(interaction: ChatInputCommandInteraction) {
    await interaction.reply({ content: '✅ ...', flags: MessageFlags.Ephemeral });
  },
};
```

4. Contraintes Discord :
   - nom en minuscules, sans espace, 32 caractères maximum ; description de 100 caractères maximum ;
   - options obligatoires déclarées avant les options facultatives ;
   - bornes déclarées dans l'option (`setMinValue`, `setMaxLength`, `addChoices`) plutôt que vérifiées dans `execute` ;
   - commande de modération ou d'administration : `.setDefaultMemberPermissions(...)`.
5. Lancer `npx tsc --noEmit`.
6. Indiquer à l'utilisateur de lancer `npm run deploy`, puis de redémarrer le bot. Ne pas déployer sans son accord.
