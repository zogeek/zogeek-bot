---
name: nouvelle-commande
description: Crée une nouvelle commande slash Discord pour zogeek-bot. À utiliser quand l'utilisateur demande d'ajouter une commande au bot (ex. « ajoute /shop », « fais une commande pour voir le classement »).
argument-hint: <nom> [ce que fait la commande]
---

# Nouvelle commande slash

Demande : $ARGUMENTS

1. Choisir le module dans `src/modules/`. Pour une fonctionnalité sans module, créer `src/modules/<module>/index.ts` et l'ajouter à `src/modules/index.ts`.
2. Chercher si un service du module couvre déjà le besoin. Par exemple, `getInventory`, `getTransactionHistory`, `getLeaderboard` et `getRank` existent sans commande associée. Sinon, écrire la logique dans un `*.service.ts`, pas dans la commande.
3. Créer `src/modules/<module>/commands/<nom>.ts`, puis l'ajouter à `commands` dans l'`index.ts` du module :

```ts
import { SlashCommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';

export const nom: Command = {
  data: new SlashCommandBuilder().setName('nom').setDescription('Description en français'),

  async execute(interaction) {
    // Refus : throw new UserError('Raison en français.');
    await interaction.reply('✅ ...');
  },
};
```

4. Contraintes Discord :
   - nom en minuscules, sans espace, 32 caractères maximum ; description de 100 caractères maximum ;
   - options obligatoires déclarées avant les options facultatives ;
   - bornes déclarées dans l'option (`setMinValue`, `setMaxLength`, `addChoices`) plutôt que vérifiées dans `execute` ;
   - commande de modération ou d'administration : `.setDefaultMemberPermissions(...)`, et `botPermissions` pour ce que le bot doit pouvoir faire.
5. Ajouter un test si la commande apporte une logique dans un service.
6. Lancer `npm run check` et `npm test`.
7. Indiquer à l'utilisateur de lancer `npm run deploy`, puis de redémarrer le bot. Ne pas déployer sans son accord.
