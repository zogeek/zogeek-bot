# zogeek-bot

Bot Discord modulaire : TypeScript, discord.js 14, Prisma et PostgreSQL.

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
