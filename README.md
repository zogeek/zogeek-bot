# zogeek-bot

Bot Discord modulaire : TypeScript, discord.js 14, Prisma et PostgreSQL.

## Fonctionnalités

| Module            | Commandes                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🔧 Utilitaires    | `/help` `/ping` `/serverinfo` `/userinfo` `/avatar` `/sondage` `/rappel`                                                                                                              |
| 💰 Économie       | `/balance` `/daily` `/work` `/deposit` `/withdraw` `/transfer` `/history` `/richest` `/shop` `/buy` `/sell` `/use` `/inventory` `/coinflip` `/slots` `/crime` `/rob` `/item` `/coins` |
| 📈 Niveaux        | `/rank` `/leaderboard` `/recompenses`                                                                                                                                                 |
| 🎉 Giveaways      | `/giveaway`                                                                                                                                                                           |
| 🎫 Tickets        | `/ticket` `/tickets`                                                                                                                                                                  |
| 👋 Accueil        | `/accueil`                                                                                                                                                                            |
| 🎭 Rôles          | `/roles`                                                                                                                                                                              |
| 🛡️ Modération     | `/warn` `/timeout` `/untimeout` `/kick` `/ban` `/unban` `/sanctions` `/clear` `/slowmode` `/lock` `/unlock`                                                                           |
| 🔐 Sécurité       | `/securite`                                                                                                                                                                           |
| 📜 Journal        | `/config logs`                                                                                                                                                                        |
| 💾 Sauvegardes    | `/sauvegarde`                                                                                                                                                                         |
| ⚙️ Administration | `/config` `/modules`                                                                                                                                                                  |

Chaque module, sauf Utilitaires et Administration, se désactive par serveur avec `/modules`.

## Installation

Il faut Node.js 22 ou plus, et Docker pour la base locale.

```bash
cp .env.example .env     # puis remplir les valeurs
docker compose up -d     # PostgreSQL local, port 5433
npm install
npm run db:migrate       # crée ou met à jour les tables
npm run deploy           # enregistre les commandes sur le serveur GUILD_ID
npm run dev
```

Dans le [portail développeur Discord](https://discord.com/developers/applications), activer **Server Members Intent** (onglet _Bot_).

Permissions à donner au bot : gérer le serveur, les rôles, les salons et les messages, bannir, expulser, exclure temporairement, voir les logs du serveur, voir les salons, envoyer des messages, intégrer des liens, lire l'historique. Son rôle doit être placé au-dessus de ceux qu'il gère.

### Premiers réglages

1. `/config logs` pour le journal, `/accueil message` pour la bienvenue.
2. `/tickets reglages`, puis `/tickets panneau` dans le salon d'aide.
3. `/securite filtre` et `/securite antiraid`. Rien n'est activé par défaut.
4. `/item definir` pour remplir la boutique, `/recompenses definir` pour les rôles de niveau.

### Base créée avant les migrations

Si la base contient déjà les tables de l'ancienne version, faire une sauvegarde, puis lancer une seule fois :

```bash
npx prisma migrate resolve --applied 0_init
npm run db:migrate
```

## Commandes utiles

| Commande                | Effet                                                   |
| ----------------------- | ------------------------------------------------------- |
| `npm run dev:watch`     | Lance le bot et le redémarre à chaque modification      |
| `npm run check`         | Vérifie les types, ESLint et le formatage               |
| `npm test`              | Lance les tests, sur une base séparée (`zogeek_test`)   |
| `npm run deploy:global` | Déploie les commandes sur tous les serveurs             |
| `npm run build`         | Compile dans `dist/`, à lancer ensuite avec `npm start` |

## Mise en production

```bash
npm ci
npm run build
npm run db:migrate
npm start
```

Mettre `NODE_ENV=production` et ne lancer qu'une seule instance du bot.
