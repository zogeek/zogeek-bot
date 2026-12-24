# zogeek-bot

Bot Discord modulaire : TypeScript, discord.js 14, Prisma et PostgreSQL.

## Fonctionnalités

| Module               | Commandes                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🔧 Utilitaires       | `/help` `/ping` `/serverinfo` `/userinfo` `/avatar` `/poll` `/reminder`                                                                                                               |
| 💰 Économie          | `/balance` `/daily` `/work` `/deposit` `/withdraw` `/transfer` `/history` `/richest` `/shop` `/buy` `/sell` `/use` `/inventory` `/coinflip` `/slots` `/crime` `/rob` `/item` `/coins` |
| 📈 Niveaux           | `/rank` `/leaderboard` `/rewards`                                                                                                                                                     |
| 🎉 Giveaways         | `/giveaway`                                                                                                                                                                           |
| 💡 Suggestions       | `/suggest` `/suggestions`                                                                                                                                                             |
| ⭐ Tableau d'honneur | `/starboard`                                                                                                                                                                          |
| 📌 Réponses          | `/faq` `/faqs`                                                                                                                                                                        |
| 🎫 Tickets           | `/ticket` `/tickets`                                                                                                                                                                  |
| 🔊 Salons vocaux     | `/voice` `/voicehub`                                                                                                                                                                  |
| 👋 Accueil           | `/welcome`                                                                                                                                                                            |
| 🔗 Invitations       | `/invites` `/invitetracker`                                                                                                                                                           |
| 🔢 Compteurs         | `/counter`                                                                                                                                                                            |
| 🎂 Anniversaires     | `/birthday` `/birthdays`                                                                                                                                                              |
| 📣 Annonces          | `/announce`                                                                                                                                                                           |
| 📺 YouTube           | `/youtube`                                                                                                                                                                            |
| 📍 Messages collants | `/sticky`                                                                                                                                                                             |
| 🎭 Rôles             | `/roles` `/temprole`                                                                                                                                                                  |
| 🚩 Signalements      | `/report` `/reports`, et un clic droit sur un message                                                                                                                                 |
| 📨 Candidatures      | `/apply` `/applications`                                                                                                                                                              |
| 🛡️ Modération        | `/warn` `/unwarn` `/autosanction` `/timeout` `/untimeout` `/kick` `/ban` `/unban` `/sanctions` `/note` `/clear` `/slowmode` `/lock` `/unlock`                                         |
| 🔐 Sécurité          | `/security`                                                                                                                                                                           |
| 📜 Journal           | `/config logs`                                                                                                                                                                        |
| 💾 Sauvegardes       | `/backup`                                                                                                                                                                             |
| ⚙️ Administration    | `/config` `/modules`                                                                                                                                                                  |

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

Dans le [portail développeur Discord](https://discord.com/developers/applications), activer **Server Members Intent** et **Message Content Intent** (onglet _Bot_). Sans eux, le bot ne peut pas se connecter.

Permissions à donner au bot : gérer le serveur, les rôles, les salons et les messages, bannir, expulser, exclure temporairement, voir les logs du serveur, voir les salons, se connecter, parler et déplacer des membres en vocal, envoyer des messages, y compris dans les fils, intégrer des liens, joindre des fichiers, lire l'historique. Son rôle doit être placé au-dessus de ceux qu'il gère.

Pour que l'équipe soit notifiée des nouveaux tickets, permettre à tout le monde de mentionner son rôle (Paramètres du serveur > Rôles). `/tickets settings` le rappelle si besoin.

### Premiers réglages

1. `/config logs` pour le journal, `/welcome message` pour la bienvenue.
2. `/tickets settings`, puis `/tickets panel` dans le salon d'aide.
3. `/security filter` et `/security antiraid`. Rien n'est activé par défaut.
4. `/item set` pour remplir la boutique, `/rewards set` pour les rôles de niveau. Choisir un rôle que le bot donnera demande aussi la permission « Gérer les rôles ».
5. `/voicehub set` pour les salons vocaux temporaires, `/suggestions settings` pour les suggestions.
6. `/birthdays settings` pour les anniversaires, `/autosanction set` pour les sanctions automatiques.
7. `/starboard settings` pour le tableau d'honneur, `/faqs create` pour les réponses enregistrées.
8. `/announce create` pour les annonces programmées, `/temprole add` pour donner un rôle à durée limitée.
9. `/reports settings` pour recevoir les signalements des membres.
10. `/invitetracker enable` pour savoir qui fait venir les nouveaux membres.
11. `/counter create` pour afficher le nombre de membres dans la liste des salons.
12. `/sticky set` pour garder un rappel en bas d'un salon.
13. `/applications settings`, puis `/applications create`, pour recruter.
14. `/youtube add` pour annoncer les nouvelles vidéos d'une chaîne YouTube.

### Salons vocaux temporaires

1. Créer un salon vocal, par exemple « ➕ Créer un salon », dans la catégorie voulue.
2. Lancer `/voicehub set channel:➕ Créer un salon`. L'option `name` change le nom des salons créés ; `{pseudo}` y est remplacé par le nom du membre.

Un membre qui rejoint ce salon est déplacé dans le sien, supprimé dès qu'il n'y reste que des bots. Il le règle avec `/voice` :

| Commande                       | Effet                                                                 |
| ------------------------------ | --------------------------------------------------------------------- |
| `/voice rename` `/voice limit` | Change le nom (deux fois par 10 minutes) ou le nombre de places       |
| `/voice lock` `/voice unlock`  | Ferme le salon aux membres non invités, sauf à l'équipe, ou le rouvre |
| `/voice allow` `/voice kick`   | Invite un membre, ou le sort et l'empêche de revenir                  |
| `/voice claim`                 | Reprend un salon que son propriétaire a quitté                        |

Les salons créés copient les permissions du salon à rejoindre : ne pas y interdire de parler, et le réserver aux rôles voulus pour des salons privés. L'équipe désigne ici les rôles qui gèrent les salons ou déplacent des membres.

### Suggestions

1. Choisir le salon avec `/suggestions settings`. Il peut être en lecture seule : le bot y publie lui-même.
2. Les membres proposent une idée avec `/suggest` et votent avec 👍 et 👎. Un second clic retire le vote.
3. L'équipe voit les mieux notées avec `/suggestions list`, puis répond avec `/suggestions approve` ou `/suggestions reject`. L'auteur est prévenu en message privé. `reopen` annule la décision, `delete` efface la suggestion et ses votes.

### Tableau d'honneur

1. Choisir le salon avec `/starboard settings`. L'option `stars` change le nombre d'étoiles nécessaires (3 au départ). Il vaut mieux un salon en lecture seule.
2. Les membres réagissent avec ⭐ à un message. Au seuil, le bot le recopie dans le salon, avec un lien vers l'original.

- L'étoile de l'auteur et celles des bots ne comptent pas.
- La copie suit le total et les modifications du message. Elle disparaît si le message est supprimé ou n'a plus aucune étoile.
- Pour retirer un message du tableau, supprimer sa copie : elle ne reviendra pas.
- Seuls les salons lisibles par tous les membres sont recopiés. Un salon soumis à une limite d'âge ne l'est que vers un tableau qui l'est aussi.
- Un message supprimé pendant que le bot est arrêté garde sa copie : la supprimer à la main.

### Réponses enregistrées

1. L'équipe prépare une réponse avec `/faqs create` : un nom et un texte de plusieurs lignes, jusqu'à 1800 caractères. Il faut la permission « Gérer les messages » sur tout le serveur.
2. Chacun l'affiche avec `/faq topic:<nom>`. L'option `member` mentionne le membre à qui elle répond.

`/faqs edit`, `delete` et `list` gèrent les réponses, 100 au plus par serveur. Les accents et les majuscules ne comptent pas dans les noms. Une réponse ne notifie jamais @everyone ni un rôle.

### Anniversaires

1. Choisir le salon avec `/birthdays settings`. Les options `hour` (heure de Paris, 9 au départ) et `message` sont facultatives ; `{membres}` et `{serveur}` sont remplacés dans le texte.
2. Facultatif : `/birthdays role` donne un rôle le jour même, retiré à minuit.
3. Chaque membre donne sa date avec `/birthday set`, sans l'année. `/birthday next` montre les prochains, `/birthday remove` efface la date.

Un membre est fêté une fois par an au plus, même s'il change sa date. Un 29 février est fêté le 28 les années non bissextiles. Si le bot est arrêté de l'heure choisie jusqu'à minuit, l'annonce de ce jour est perdue.

### Annonces programmées

Exemple, tous les vendredis à 18 h : `/announce create channel:#annonces time:18h date:08/01 repeat:Toutes les semaines`, avec la date du premier vendredi. Un formulaire demande ensuite le texte, de 1900 caractères au plus.

| Commande             | Effet                                                                              |
| -------------------- | ---------------------------------------------------------------------------------- |
| `/announce create`   | Prépare une annonce. Sans `date`, elle part dès que l'heure choisie arrive         |
| `/announce edit`     | Change le texte                                                                    |
| `/announce schedule` | Change l'heure, la date, la répétition ou le salon, ou relance une annonce arrêtée |
| `/announce delete`   | Supprime l'annonce et ses répétitions                                              |
| `/announce list`     | Affiche les annonces prévues et celles arrêtées, avec la raison                    |

- L'heure est celle de Paris, été comme hiver. Une annonce du 31 part le dernier jour des mois plus courts.
- L'option `role` notifie un rôle, ou @everyone. Il faut avoir soi-même le droit de le mentionner et d'écrire dans le salon, et le bot aussi. Aucune autre mention du texte ne notifie.
- Avec plus d'une heure de retard (bot arrêté, panne de Discord), l'annonce n'est pas publiée et le journal le signale. Une annonce répétée attend la date suivante. Une annonce unique est gardée, arrêtée.
- Si le module est désactivé à l'heure prévue, la publication est passée de la même façon, sans message au journal.
- 25 annonces au plus par serveur. Une annonce unique est effacée de la base une fois publiée.

### Vidéos YouTube

Exemple : `/youtube add account:https://www.youtube.com/@nom channel:#videos`. Il faut la permission « Gérer le serveur ». Aucune clé ni aucun compte YouTube n'est nécessaire.

| Commande          | Effet                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------- |
| `/youtube add`    | Suit une chaîne et annonce ses prochaines vidéos. Celles déjà en ligne ne le sont pas  |
| `/youtube edit`   | Change le salon, le rôle, le texte ou les Shorts. `silent:True` retire le rôle notifié |
| `/youtube remove` | Arrête de suivre une chaîne                                                            |
| `/youtube list`   | Affiche les chaînes suivies et ce qui les bloque                                       |

- Le bot lit les vidéos toutes les 10 minutes. Il en annonce 3 au plus par chaîne à chaque passage ; les suivantes attendent le prochain.
- L'option `message` change le texte : `{chaine}`, `{titre}` et `{lien}` y sont remplacés. Sans `{lien}`, le lien est ajouté à la fin.
- L'option `role` notifie un rôle, ou @everyone. Comme pour les annonces, il faut avoir soi-même le droit de le mentionner et d'écrire dans le salon, et le bot aussi.
- Les Shorts sont annoncés, sauf avec `shorts:False`. YouTube donne aussi les directs et les premières dans la même liste, parfois avant leur début.
- Après un arrêt du bot ou un salon fermé, les vidéos sorties depuis moins de 24 h sont encore annoncées. Les plus anciennes ne le sont pas.
- Le journal signale une fois un salon où le bot ne peut plus écrire, et une chaîne que YouTube ne donne plus depuis 24 h.
- Si le dernier membre qui a réglé une chaîne est banni, ses vidéos ne sont plus annoncées avant une nouvelle modification.
- 10 chaînes au plus par serveur.

### Messages collants

Un message collant reste en bas d'un salon, par exemple pour rappeler les règles d'un salon de petites annonces.

| Commande         | Effet                                                             |
| ---------------- | ----------------------------------------------------------------- |
| `/sticky set`    | Ouvre un formulaire pour écrire le message, ou modifier l'actuel  |
| `/sticky remove` | Retire le message du salon                                        |
| `/sticky list`   | Affiche ceux du serveur, et ceux que le bot ne peut plus déplacer |

- Il faut les permissions « Gérer les messages » et « Envoyer des messages » dans le salon concerné. L'option `channel` en vise un autre que le salon actuel.
- Quand quelqu'un écrit, le bot republie le message en bas dans les 10 secondes environ et supprime l'ancien. Il ne notifie personne.
- Les messages des autres bots ne le font pas redescendre : deux bots avec cette fonction se répondraient sans fin. Il redescend au message suivant d'un membre.
- Supprimé à la main, il revient au prochain message : utiliser `/sticky remove`. `/clear` le garde.
- Un par salon de texte ou d'annonces, 20 au plus par serveur, 1500 caractères au plus. Les fils et les salons vocaux n'en ont pas.
- Si le bot perd la permission d'écrire dans le salon, le journal le signale une fois.

### Rôles temporaires

Exemple : `/temprole add user:@zoe role:@VIP duration:30j`. Il faut la permission « Gérer les rôles » sur tout le serveur.

| Commande           | Effet                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `/temprole add`    | Donne un rôle pour 1 minute à 365 jours. S'il est déjà temporaire, change sa date de fin   |
| `/temprole remove` | Le retire avant la fin, même si le membre est parti                                        |
| `/temprole list`   | Affiche les rôles en cours, du plus proche de la fin au plus lointain, ou ceux d'un membre |

- Le membre est prévenu en privé au début et à la fin. Le journal note les deux.
- Un membre qui part et revient avant la fin retrouve son rôle, sauf s'il revient pendant que le bot est arrêté ou le module désactivé.
- Un rôle retiré à la main n'est plus temporaire : redonné ensuite à la main, il reste. Un retrait fait pendant que le bot est arrêté n'est pas vu, et la date de fin reste prévue.
- Si le membre atteint entre-temps le niveau qui donne ce rôle (`/rewards`), il le garde à la fin.
- Comme pour les autres rôles distribués par le bot, un rôle avec des pouvoirs de modération est refusé.
- Si le bot ne peut pas retirer le rôle à la fin, le journal le signale, et il réessaie pendant 4 heures.

### Signalements

1. Créer un salon que seule l'équipe voit, puis lancer `/reports settings channel:#signalements`. Un salon visible par tous est refusé. L'option `role` notifie un rôle à chaque nouveau signalement.
2. Un membre signale un message par un clic droit (ou un appui long sur téléphone), puis Applications > Signaler à l'équipe. Pour signaler une personne : `/report`.
3. L'équipe répond avec les boutons **Traité** ou **Sans suite**, et peut rouvrir. Les auteurs du signalement sont prévenus en privé.

| Commande                                               | Effet                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------ |
| `/reports list`                                        | Affiche les signalements à traiter, les plus anciens d'abord |
| `/reports resolve` `/reports dismiss`                  | Répond depuis une liste, même si le message a été effacé     |
| `/reports settings` `/reports disable` `/reports view` | Règle, ferme ou affiche les signalements                     |

- Répondre demande la permission « Exclure temporairement des membres » et l'accès au salon ; régler demande « Gérer le serveur ». Un modérateur ne peut pas répondre à un signalement qui le vise, sauf le propriétaire du serveur.
- Le membre signalé n'est jamais prévenu. Tous ceux qui voient le salon de l'équipe savent qui a signalé.
- Le texte du message est recopié au moment du clic droit : le supprimer ensuite ne l'efface pas du signalement. Les fichiers ne sont pas recopiés, seulement leurs noms.
- Un message signalé par plusieurs membres n'a qu'un signalement, mis à jour sans nouvelle notification.
- 10 signalements au plus par membre en 24 heures. Les 10 premiers auteurs d'un signalement sont prévenus de la réponse.

### Candidatures

1. Créer un salon que seule l'équipe voit, puis lancer `/applications settings channel:#candidatures`. Un salon visible par tous est refusé. L'option `role` notifie un rôle à chaque nouvelle candidature.
2. Lancer `/applications create` : un formulaire demande le nom du poste et ses questions, une par ligne (5 au plus, 100 caractères chacune).
3. Facultatif : `/applications role` choisit le rôle donné aux candidats acceptés, `/applications panel` envoie un bouton **Candidater** dans le salon actuel.

Un membre candidate avec le bouton ou avec `/apply`. L'équipe répond avec les boutons **Accepter** ou **Refuser**, avec une raison facultative. Le candidat reçoit la réponse en message privé.

| Commande                                      | Effet                                                            |
| --------------------------------------------- | ---------------------------------------------------------------- |
| `/applications list`                          | Affiche les candidatures en attente, les plus anciennes d'abord  |
| `/applications accept` `/applications reject` | Répond depuis une liste, même si le message a été effacé         |
| `/applications edit` `/applications delete`   | Modifie ou supprime un poste. Les candidatures reçues restent    |
| `/applications open` `/applications close`    | Ouvre ou ferme un poste. Son bouton reste, et dit s'il est fermé |
| `/applications view`                          | Affiche les postes et les réglages                               |

- Il faut la permission « Gérer le serveur », et voir le salon des candidatures pour y répondre. Personne ne répond à sa propre candidature, sauf le propriétaire du serveur.
- Choisir un rôle demande aussi « Gérer les rôles ». Comme ailleurs, un rôle avec des pouvoirs de modération est refusé : le donner à la main.
- Une seule candidature en attente par membre et par poste. Après une réponse, il faut attendre 7 jours pour recommencer.
- Un refus se corrige avec le bouton **Accepter finalement**. Pour annuler une acceptation, retirer le rôle à la main.
- 10 postes au plus par serveur, 800 caractères au plus par réponse.

### Invitations

`/invitetracker enable` commence à noter par quelle invitation arrive chaque membre. Rien n'est noté avant.

| Commande                                                               | Effet                                                                  |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `/invites view`                                                        | Compte les membres venus par ses invitations, ou par celles d'un autre |
| `/invites top`                                                         | Classe ceux qui en ont fait venir le plus                              |
| `/invitetracker origin`                                                | Montre qui a invité un membre                                          |
| `/invitetracker list`                                                  | Affiche les membres venus par les invitations de quelqu'un             |
| `/invitetracker enable` `/invitetracker disable` `/invitetracker view` | Lance, arrête ou affiche le suivi                                      |

- `/invites` est ouvert à tous, `/invitetracker` demande la permission « Gérer le serveur ». Si le journal est réglé, chaque arrivée y est expliquée.
- Ne comptent pas : les membres repartis, les comptes créés moins de 7 jours avant d'arriver et celui qui revient par son propre lien. Un membre qui revient ne compte qu'une fois, pour sa dernière invitation.
- Discord ne dit pas quelle invitation a servi : le bot compare leurs nombres d'utilisations. S'il hésite (deux invitations utilisées dans la même seconde, arrivée par la découverte de serveurs), il note « invitation inconnue » au lieu de deviner.
- Une arrivée pendant que le bot est arrêté n'est pas notée. Un départ dans ce cas non plus : ce membre reste compté comme présent.
- Le bot a besoin de « Gérer le serveur » pour lire les invitations, et de « Gérer les salons » pour bien reconnaître celles à usage unique.

### Compteurs

Exemple : `/counter create type:Tous les membres` crée un salon vocal « 👥 Membres : 128 », que personne ne peut rejoindre. Il faut la permission « Gérer le serveur ».

| Commande          | Effet                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `/counter create` | Compte les membres, les membres sans les bots, les bots, les boosts ou les membres d'un rôle |
| `/counter rename` | Change le nom du salon ; `{nombre}` y est remplacé par le nombre                             |
| `/counter delete` | Supprime le compteur et son salon                                                            |
| `/counter list`   | Affiche les compteurs, et ceux que le bot ne peut plus mettre à jour                         |

- Le nombre est mis à jour toutes les 10 minutes : Discord n'accepte pas plus de deux changements de nom par salon sur cette durée.
- Le salon se déplace à la main, sans gêner le compteur. Avec l'option `category`, seuls ceux qui voient la catégorie voient le compteur ; s'il est déplacé ensuite, il garde ses permissions.
- 10 compteurs au plus par serveur, et un seul par nombre.
- Si le bot perd la permission de renommer le salon, le journal le signale une fois.
- Les sauvegardes ignorent ces salons : après une restauration, les recréer avec `/counter create`.

### Sanctions automatiques

Rien n'est prévu par défaut. Exemple de paliers :

1. `/autosanction set warns:3 action:Exclusion temporaire duration:1h`
2. `/autosanction set warns:5 action:Bannissement duration:7j`

- La sanction part quand `/warn` amène le membre à ce nombre exact d'avertissements. Un membre qui l'a déjà dépassé quand le palier est créé n'est pas sanctionné.
- Pour créer un palier, il faut avoir soi-même la permission de la sanction. Ensuite, tout modérateur qui utilise `/warn` peut la déclencher.
- `/autosanction expiry days:30` ne compte que les avertissements des 30 derniers jours.
- `/unwarn` annule le dernier avertissement d'un membre. Il reste dans `/sanctions`, mais ne compte plus. Une sanction déjà appliquée n'est pas levée.
- Si le bot ne peut pas sanctionner (rôle trop bas, permission retirée), l'avertissement est gardé et le modérateur est prévenu.

### Notes de l'équipe

Une note garde ce que l'équipe doit savoir sur un membre, sans le sanctionner. Exemple : `/note add user:@zoe text:Prévenue en vocal pour la pub`.

| Commande       | Effet                                                                          |
| -------------- | ------------------------------------------------------------------------------ |
| `/note add`    | Écrit une note. Le membre n'est pas prévenu                                    |
| `/note list`   | Affiche les notes sur un membre, les plus récentes d'abord                     |
| `/note remove` | Supprime une note, à choisir dans une liste, et rend son texte en cas d'erreur |

- Il faut la permission « Exclure temporairement des membres ». Les réponses ne sont visibles que par celui qui lance la commande.
- Personne ne lit ni n'écrit de notes sur soi-même, ni sur un membre de rang égal ou supérieur, sauf le propriétaire du serveur. Une fois ce membre parti, toute l'équipe y a accès.
- `/sanctions` indique le nombre de notes du membre. Elles ne comptent pas comme des avertissements.
- 25 notes au plus par membre, 600 caractères par note. Elles restent après son départ.
- Le journal dit qui a supprimé une note, sans son texte, sauf si ce salon est visible par tous.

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

Avec Docker, sur un serveur où `.env` est rempli (`DATABASE_URL` y est ignorée) :

```bash
docker compose -f compose.prod.yaml up -d --build                               # lance ou met à jour
docker compose -f compose.prod.yaml run --rm bot node dist/deploy-commands.js   # si une commande a changé
docker compose -f compose.prod.yaml logs -f bot
```

Avant le premier lancement, mettre dans `.env` un `POSTGRES_PASSWORD` au hasard (`openssl rand -hex 24`) : sinon, n'importe quel compte de la machine peut lire et modifier la base. Sur une installation existante, changer d'abord le mot de passe de la base, puis mettre le même dans `.env` et relancer :

```bash
docker compose -f compose.prod.yaml exec postgres psql -U zogeek zogeek_bot -c '\password'
```

Les migrations s'appliquent toutes seules avant le démarrage du bot. Sauvegarder la base avant chaque mise à jour :

```bash
docker compose -f compose.prod.yaml exec -T postgres pg_dump -U zogeek -Fc zogeek_bot > "zogeek-$(date +%F).dump"
```

Ne lancer qu'une seule instance du bot par token : arrêter `npm run dev` avant de démarrer la production, ou utiliser une deuxième application Discord pour le développement.

### Données personnelles

Le bot lit les messages. Le texte d'un message supprimé et l'archive d'un ticket sont envoyés dans le salon du journal : le réserver à l'équipe. Si ce salon est visible par tous, le bot masque le texte des salons privés et refuse d'archiver les tickets. Rien de tout cela n'est enregistré dans la base.

Le texte d'une suggestion, son auteur et les votes de chaque membre sont enregistrés jusqu'à `/suggestions delete`. Le bot n'affiche que le total des votes.

Le texte d'un message collant et le dernier membre qui l'a réglé sont enregistrés jusqu'à `/sticky remove`, ou jusqu'à la suppression du salon.

Pour une chaîne YouTube suivie, la base garde ses réglages et le dernier membre qui les a changés, jusqu'à `/youtube remove`. YouTube reçoit l'adresse du serveur qui héberge le bot et la chaîne demandée, rien sur les membres.

Un message recopié sur le tableau d'honneur est visible dans ce salon jusqu'à sa suppression. La base ne garde que des identifiants, pas son texte.

Pour un signalement, la base garde le membre signalé, les auteurs, leurs raisons et qui a répondu. Les auteurs et les raisons sont effacés de la base 180 jours après la réponse ; le message publié dans le salon de l'équipe reste jusqu'à sa suppression à la main. Le texte du message signalé n'est que dans ce salon.

Pour une candidature, la base garde le candidat, le poste, la réponse de l'équipe avec sa raison et qui a répondu, jusqu'à 180 jours après la réponse. Ce que le candidat a écrit n'est que dans le salon de l'équipe, jusqu'à la suppression du message à la main.

Une note de l'équipe, son auteur et le membre concerné sont enregistrés jusqu'à `/note remove`, même après le départ du membre.

Pour un rôle temporaire, la base garde l'identifiant du membre, le rôle, la date de fin et qui l'a donné, jusqu'à la fin ou au retrait.

Si le suivi des invitations est activé, la base garde pour chaque nouveau membre son identifiant, l'invitation utilisée, son auteur et les dates d'arrivée et de départ, jusqu'à 180 jours après le départ. Tout le monde peut voir combien de membres une personne a invités ; seule l'équipe voit lesquels.

Le jour et le mois donnés avec `/birthday set` sont visibles par tout le serveur. Ils sont effacés par `/birthday remove` ou au départ du membre. Si l'anniversaire vient d'être fêté, le bot garde encore la date de cette fête pendant 330 jours, pour ne pas le fêter deux fois.
