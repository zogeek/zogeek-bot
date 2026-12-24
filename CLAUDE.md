# zogeek-bot

Bot Discord modulaire destiné à remplacer les bots du serveur (modération, tickets, giveaways, niveaux, économie, sécurité, sauvegardes). TypeScript en CommonJS, discord.js v14, Prisma 6, PostgreSQL, npm.

## Commandes

- `npm run check` : types, ESLint et formatage. `npm run format` corrige le formatage.
- `npm test` : tests Vitest sur un vrai PostgreSQL (`docker compose up -d` d'abord). Un seul fichier : `npx vitest run test/economy.test.ts`.
- `npm run dev` : lance le bot. **Se connecte à Discord avec le vrai token.**
- `npm run deploy` : enregistre les commandes slash et les actions du clic droit sur `GUILD_ID`. À relancer quand le `data` d'une commande change, pas quand seul `execute` change.
- `compose.prod.yaml` et `Dockerfile` : production. **Lance le bot avec le vrai token.**
- `npx prisma generate` : à lancer après une modification du schéma.

## Architecture

- `src/core/` : mécanique commune (répartition des interactions, événements, planificateur, réglages par serveur). Aucune fonctionnalité ici.
- `src/modules/<module>/` : une fonctionnalité. `index.ts` déclare un `BotModule` (commandes, composants, événements, tâches, intents), `commands/` contient l'interface Discord, `*.service.ts` la logique et l'accès à la base.
- `src/modules/index.ts` : seul endroit où un module s'enregistre. `/help`, `/modules`, le déploiement et les intents en découlent.
- `src/database/` : client Prisma et profils des membres (`getOrCreateUser`, `lockUsers`).

## Ce que le cœur fait déjà

Ne pas le refaire dans les commandes :

- **Erreurs** : lever `UserError('message en français')` pour un refus, l'utilisateur le voit en privé. Toute autre erreur est journalisée et masquée. Un refus de Discord (permission, salon disparu, panne) est expliqué par `explainDiscordError` (`src/lib/discord-errors.ts`). Pas de `try/catch` pour afficher une erreur.
- **Serveur uniquement** : `interaction.guildId` et `interaction.member` sont toujours définis.
- **Module désactivé** : commandes, composants et événements sont filtrés par serveur. Les tâches programmées s'exécutent quand même (un bannissement temporaire doit se terminer) ; un événement qui les accompagne déclare `evenIfDisabled`.
- **Anti-spam et permissions du bot** : champs `cooldownSeconds` et `botPermissions` de la commande. Les boutons, menus et formulaires sont limités ensemble à 5 par membre toutes les 10 secondes.
- **Boutons, menus, formulaires durables** : les déclarer dans `components` avec `customId(module, id, ...args)`. Pour un composant temporaire géré par un collecteur, prendre un customId qui ne commence pas par `<module>:`.
- **Clic droit sur un message** : `messageActions` d'un `BotModule` (`MessageAction`, 5 au plus par bot), avec les mêmes vérifications qu'une commande. Nom en anglais, traduit par `setNameLocalization('fr', ...)`.
- **Action différée** (fin de giveaway, débannissement, rappel) : `defineTask` + `scheduleTask`, jamais `setTimeout`. `run` peut être rejoué après un crash et doit le supporter. Avant d'y lire les rôles ou les salons en mémoire, vérifier `guild.available` : ils peuvent manquer pendant une panne de Discord. Lever alors une erreur, le planificateur réessaiera. Si Discord refuse pour une permission (`isForbidden`), le dire une fois dans le journal : personne n'attend de réponse.
- **Réglages par serveur** : `getGuildSettings` et `updateGuildConfig`. Ne pas écrire dans `GuildConfig` autrement, le cache serait faux.

- **Rôle distribué par le bot** : `assertAssignableRole` quand un membre le choisit (`assertMayDistribute` si la commande est ouverte à qui gère le serveur : elle vérifie aussi « Gérer les rôles »), `assertDistributable` ou `roleProblem` au moment de le donner (`src/lib/roles.ts`).
- **Rôle donné pour une durée** : `giveTempRole` (`src/modules/roles/temp-role.service.ts`), qui gère la fin, le départ du membre et le retrait à la main.
- **Plusieurs rôles à un membre** : `roles.add(role)` un par un. Avec une liste, discord.js renvoie tous les rôles depuis son cache et annule un changement fait au même moment.
- **Listes longues** : `paginate`, `pagedMessage` et `pageButton` (`src/lib/pagination.ts`). Déclarer le `pageButton` dans `components`, et trier avec un second critère unique pour qu'aucune ligne ne change de page.
- **Raisons sous une liste** : `problemFields` (`src/lib/settings.ts`) explique chaque blocage une seule fois. Répété à chaque ligne, il ferait dépasser la limite de Discord.
- **Commande de réglage** : répondre avec `settingsMessage` (`src/lib/settings.ts`), qui montre ce qui vient de changer puis l'état complet. Une liste va dans `description` : un champ est limité à 1024 caractères. Afficher un salon ou un rôle enregistré avec `channelSetting` et `roleSetting`, qui signalent celui qui a été supprimé ou que le bot ne peut plus utiliser.
- **Texte à variables** (`{membre}`) : `fillVariables`, et `variableWarning` au moment du réglage (`src/lib/template.ts`).
- **Liste proposée pendant la frappe** : chercher avec `matches` (`src/lib/search.ts`), qui ignore les accents. Deux choix différents ne doivent pas avoir le même nom : ajouter une date, un prix ou une quantité. Pour une option « numéro » : `numberChoices`.
- **Commande qui agit sur tout le serveur** : si sa permission peut se donner dans un seul salon (« Gérer les messages », les rôles ou les salons), commencer par `assertServerWide` (`src/lib/permissions.ts`).
- **Salons créés dans une catégorie** : `categoryWithRoom` ignore une catégorie pleine ; passer `fullCategoryProblem` à `channelSetting` pour le dire à l'équipe (`src/lib/channels.ts`).
- **Bouton envoyé dans un salon** : la réponse de la commande signale ce qui l'empêche déjà de marcher (`ticketProblem`, `missingChannel`). Sinon, c'est le premier membre qui clique qui le découvre.
- **Permission manquante, membre absent** : `missingPermissions` et `permissionNames` (noms français de Discord) dans `src/lib/permissions.ts`, `requireMember` dans `src/lib/members.ts`.
- **Permissions réglées dans un salon** : Discord refuse à un bot de régler une permission qu'il n'a pas lui-même sur le serveur. Le vérifier avant, et le dire (`ticketProblem`, `hubProblem`).
- **Date ou heure choisie par un membre** : `parisInstant` et `parisParts` (`src/lib/paris-time.ts`), changement d'heure compris. Enregistrer aussi l'heure voulue pour une répétition : ajouter 24 h la décalerait.
- **Durées, salons, erreurs Discord** : `readDuration`, `assertCanSend`, `isGone` dans `src/lib/`. Pour un salon choisi il y a longtemps, `fetchChannel`, et `wakeThread` avant de modifier un message : c'est peut-être un fil archivé.
- **Texte d'un membre publié par le bot** : `assertAllowedText` (`src/modules/security/blocked-text.ts`) avant de le publier. L'AutoMod de Discord ne filtre pas les messages d'un bot. Passer `maxWaitMs` si la commande n'a pas encore répondu.
- **Sanction** : `sanctionWithNotice` (message privé) autour de `applySanction`. Ajouter sa `note` à la réponse : elle dit au modérateur si le membre n'a pas pu être prévenu.
- **Avertissement donné ou annulé** : finir par `showWarnings` (`src/modules/moderation/warn-summary.ts`), qui montre au modérateur seul le total compté et le prochain palier.
- **Mouvement de coins** : montrer ce qu'il reste au membre avec `walletLine` ou `walletAfter` (`src/modules/economy/wallet.ts`).
- **Message privé** : `sendPrivate` (`src/lib/private-message.ts`), qui n'échoue jamais. Un membre touché par une action du bot sans avoir lancé de commande (expulsé, déconnecté) doit savoir pourquoi, avec une limite pour ne pas écrire à toute une vague.
- **Message publié pour l'équipe** (signalement, candidature) : `fetchPost` pour le retrouver, `canSeeStaffPost` pour vérifier que le membre a accès à son salon (`src/lib/channels.ts`), `notifiedRoleSetting` (`src/lib/settings.ts`) pour afficher le rôle notifié.
- **Archive en fichier texte** : `plainText` (`src/lib/message-content.ts`), car les mentions et les dates de Discord n'y sont que des numéros.
- **Membres dans une liste** : `memberLabels` (`src/lib/members.ts`), qui écrit le nom de ceux qui sont partis. Discord afficherait leur mention comme un simple numéro. Dans le journal, relu longtemps après : `mentionAndName`, ou `describeMember` si seul l'ID est connu.
- **Sanction levée** : `noticeLifted` (`src/modules/moderation/notice.ts`) prévient le membre, qui avait reçu la sanction en privé.
- **Texte d'un membre dans une liste** : `quoteNextLines` (`src/lib/format.ts`), ou une seule ligne. Un retour à la ligne permettrait d'imiter l'entrée d'un autre.
- **Invitation utilisée par un membre** : Discord ne la donne pas. `inviteTracker` (`src/modules/invites/tracker.ts`) la déduit et l'enregistre dans `Arrival` ; `code` vide veut dire inconnue. Ne pas relire les invitations ailleurs pour la deviner.
- **Tous les membres du serveur** : `loadMembers` (`src/lib/members.ts`), jamais `members.cache` seul : il est presque vide après un redémarrage.
- **Annonce programmée** : `createdBy` est le dernier membre qui l'a réglée. Toute modification le met à jour : s'il est banni, l'annonce s'arrête.
- **Site extérieur** : une adresse donnée par un membre ne sert jamais telle quelle. `readAccount` (`src/modules/youtube/feed.ts`) vérifie le site et reconstruit l'adresse ; `download` limite la durée et la taille. Dans un test, remplacer `fetch` avec `vi.stubGlobal`.
- **Module désactivé** : `disabledNote` dans le `BotModule` dit à l'équipe ce qui continue ou se bloque quand elle le coupe avec `/modules disable`.
- **Message d'un membre recopié ailleurs** : `messageText` et `messageFiles` (`src/lib/message-content.ts`), jamais `message.content` seul : il est vide pour un message transféré, un sondage ou un sticker.
- **Refus après un long texte** : le répartiteur rend tout seul au membre les textes d'un formulaire et les options d'au moins 40 caractères (`typedText`, `src/lib/draft.ts`), même si l'anti-spam ou une panne arrête la commande. Après une réponse publique (`deferReply` sans `Ephemeral`), ils arrivent dans un second message, privé.
- **Refus avec un délai à annoncer, ou texte court à rendre** : `keepDraft` (`src/lib/draft.ts`), en lui passant `cooldownSeconds` si la commande en a un : le délai court déjà. Sans `deferReply` : `draftMessage`.
- **Action automatique bloquée** (accueil, rôle, annonce) : `reportBlocked` (`src/modules/logs/blocked.ts`) le dit une fois dans le journal, `clearBlocked` une fois l'action réussie. Un `logger.warn` seul laisserait l'équipe sans explication.
- **Journal du serveur** : `sendLog` de `src/modules/logs/log.service.ts`. Les actions déjà présentes dans le journal d'audit de Discord y arrivent toutes seules. Avant d'y recopier le contenu d'un salon, vérifier `wouldExpose` (`auditWouldExpose` pour une action d'audit) : le journal peut être visible par tous.

## Conventions

- Noms de commandes, sous-commandes et options en anglais, descriptions en français.
- Textes affichés en français, en tutoyant l'utilisateur, avec un emoji en tête.
- Un refus dit ce qui bloque, puis quoi faire : « Ta banque est pleine. Retire des coins avec `/withdraw`. » Une liste vide dit comment la remplir. Une commande citée entre accents graves doit exister (vérifié par `test/design.test.ts`).
- Couleurs : `Colors` donne le sens de chacune. Confirmation courte en texte simple ; liste, profil ou réglages dans un embed. Une information par ligne, sans `|` : l'écran d'un téléphone est étroit.
- Nombres et accords : `formatNumber`, `plural`, `truncate` et `cut` dans `src/lib/format.ts` (jamais `.slice` sur un texte affiché : il coupe les emojis), jamais « message(s) ».
- Pseudo dans un texte ou un titre : `escapeMarkdown`, sinon `_zoe_` perd ses tirets bas. Inutile dans un pied de page.
- Texte écrit par un membre dans un embed du bot : `noMaskedLinks` (`src/lib/format.ts`), pas `escapeMaskedLink` de discord.js, qui se contourne.
- `flags: MessageFlags.Ephemeral` pour une réponse privée (`ephemeral: true` est déprécié).
- Discord exige une réponse sous 3 secondes : `deferReply()` puis `editReply()` pour tout traitement long.
- Journaliser avec `logger`, pas `console`.
- Commande sensible : `setDefaultMemberPermissions`. Un bouton n'hérite pas des permissions de la commande : les vérifier dans son `execute` avec `assertMemberHas` (`src/lib/permissions.ts`), qui refuse aussi un membre exclu temporairement : `member.permissions` de discord.js garde ses pouvoirs. Si un rôle suffit pour agir : `assertNotTimedOut`.
- N'ajouter un intent que dans le module qui s'en sert. `MessageContent`, `GuildMembers` et `GuildPresences` s'activent aussi dans le portail développeur.

## Base de données

- `User.id` (interne) n'est pas `User.userId` (ID Discord). Les services prennent l'ID Discord et le `guildId` ; les relations pointent vers `User.id`.
- Modifier un solde, un inventaire ou de l'XP : `prisma.$transaction`, puis `lockUsers` avec **tous** les profils concernés en un seul appel, puis vérifier et écrire avec `tx`. Lire le solde avant le verrou permettrait de dépenser deux fois les mêmes coins. Exception : ne pas tenir ce verrou pendant un appel à Discord, il bloquerait les autres commandes du membre (voir `useItem`).
- Tout mouvement de coins gagnés, dépensés ou transférés crée une `Transaction` dans la même transaction.
- Changement de schéma : ajouter un dossier dans `prisma/migrations/` et ne jamais modifier une migration existante. Prisma les applique par ordre alphabétique : `10_` passerait avant `1_`, continuer avec `9b_`, `9c_`... Demander avant toute commande qui modifie la base pointée par `.env` (`npm run db:migrate`, `prisma migrate`, `prisma db`).
- Action Discord liée à une écriture (bannir, créer un salon, donner un rôle) : l'appeler en dernier dans la transaction, pour que rien ne soit enregistré si Discord refuse, avec `discordTransaction` au lieu de `prisma.$transaction` (voir `applySanction`). Une action de modération passe `{ moderation: true }`, pour ne pas attendre derrière celles des membres. Ne jamais en imbriquer deux, ni y verrouiller la ligne `GuildConfig` : l'équipe ne pourrait plus rien régler pendant une panne. Prendre `pg_advisory_xact_lock`.
- Les fichiers de test tournent en parallèle sur la même base : ne jamais vider une table entière, filtrer sur un `guildId` unique.
- Toute logique qui touche à des soldes ou à un verrou a un test d'accès simultanés (`race` dans `test/helpers.ts`).

## Limites connues

- Une seule instance du bot : le cache des réglages, l'anti-spam, le délai d'XP et l'anti-raid sont en mémoire.
- Le texte des messages sert au journal et aux archives de tickets, et n'est jamais enregistré en base. Les filtres passent par l'AutoMod de Discord.

## Secrets

Ne jamais lire ni afficher `.env`. Déclarer toute nouvelle variable dans `src/config/env.ts` et `.env.example`, sans sa valeur.
