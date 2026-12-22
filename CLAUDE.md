# zogeek-bot

Bot Discord (économie, niveaux, utilitaires) : TypeScript, discord.js v14, Prisma 6, PostgreSQL. Projet en CommonJS, géré avec npm.

## Commandes

- `npx tsc --noEmit` : vérification des types. C'est la seule vérification automatique du projet (pas de tests).
- `npm run dev` / `npm run dev:watch` : lance le bot avec tsx. **Se connecte à Discord avec le vrai token.**
- `npm run deploy` : enregistre les commandes slash auprès de Discord. À relancer dès que le `data` d'une commande change (nom, description, options), pas quand seul `execute` change.
- `npx prisma generate` : régénère le client dans `generated/prisma` (ignoré par git) après toute modification du schéma.

## Architecture

- `src/index.ts` charge récursivement `src/commands/` et les fichiers de `src/events/` : aucun enregistrement manuel. `src/deploy-commands.ts` a son propre chargeur, quasi identique.
- `src/commands/<catégorie>/<nom>.ts` : le dossier sert de catégorie. `/help` lit `./src/commands` sur le disque et affiche les noms de fichiers : le fichier doit porter le nom de la commande.
- `src/database/` : services à méthodes statiques. Les commandes passent par eux et n'appellent pas Prisma directement. Importer depuis `../../database`, qui réexporte aussi les types et enums Prisma.

## Conventions

- Commandes et événements s'exportent avec `module.exports = { ... }`, car ils sont chargés par `require`.
- Textes affichés en français, en tutoyant l'utilisateur, avec un emoji en tête (`✅`, `❌`, `⏰`).
- Erreurs et refus en réponse éphémère. Dans le nouveau code, utiliser `flags: MessageFlags.Ephemeral` : `ephemeral: true` et `fetchReply` sont dépréciés.
- Discord exige une réponse sous 3 secondes : `await interaction.deferReply()` puis `editReply` pour tout traitement long.
- `interaction.guildId` est `null` en message privé : une commande qui l'utilise doit être limitée aux serveurs avec `.setContexts(InteractionContextType.Guild)`.

## Base de données

- `User.id` (cuid interne) n'est pas `User.userId` (ID Discord). Les services prennent l'ID Discord et le `guildId` ; les relations (`InventoryItem.userId`, `Transaction.userId`) pointent vers `User.id`.
- Tout mouvement de coins gagnés, dépensés ou transférés crée une `Transaction` dans le même `$transaction`.
- Pour débiter, mettre la condition dans l'écriture (`updateMany` avec `coins: { gte: amount }`, puis vérifier `count`). Lire le solde puis décrémenter permet à deux commandes simultanées de le rendre négatif.
- Il n'y a pas de dossier `prisma/migrations`. Demander avant tout `prisma migrate` ou `prisma db push` : ils modifient la base pointée par `DATABASE_URL`.

## Pièges connus

- `npm run build` écrit dans `dist/src/`, mais `npm start` lance `dist/index.js`, un ancien build. Utiliser `npm run dev`.
- `npm run deploy` déploie toujours sur `GUILD_ID` ; la variable `GUILD_DEPLOY` de `deploy:guild` n'est lue nulle part.
- ESLint ne fonctionne pas : `eslint.config.ts` utilise l'ancien format, et plusieurs plugins cités ne sont pas installés.

## Secrets

Ne jamais lire ni afficher `.env`. Les variables attendues sont dans `.env.example` ; y ajouter toute nouvelle variable, sans sa valeur.
