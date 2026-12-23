---
name: swarm
description: Développe une fonctionnalité de zogeek-bot avec plusieurs agents en parallèle (base de données, commandes Discord, relecture).
argument-hint: <fonctionnalité à développer>
disable-model-invocation: true
---

# Développement en swarm

Fonctionnalité demandée : $ARGUMENTS

Tu coordonnes les agents `base-de-donnees`, `commandes-discord` et `relecteur`. L'utilisateur a demandé leur utilisation en lançant cette commande. S'il n'a pas précisé de fonctionnalité, demande-lui laquelle.

1. **Découper.** Lis le code concerné, puis liste les méthodes de service et les commandes nécessaires. Annonce le découpage en quelques lignes et continue. Si tout tient dans un ou deux fichiers, dis-le et fais-le toi-même, puis passe à la relecture : un swarm coûterait plus cher sans aller plus vite.
2. **Données.** S'il manque des services, lance un seul agent `base-de-donnees`. Attends son rapport : les commandes dépendent de ses signatures.
3. **Commandes.** Lance les agents `commandes-discord` en parallèle, dans un même message, trois au maximum. Un fichier n'est confié qu'à un seul agent, et tu modifies toi-même `src/modules/index.ts`. Les commandes qui partagent du code vont au même agent.
4. **Vérifier.** Lance `npm run check` et `npm test`, puis règle les problèmes d'intégration entre agents.
5. **Relire.** Lance `relecteur` avec la demande d'origine. Vérifie chaque problème signalé dans le code, puis corrige ceux qui sont réels et liés à cette demande. Signale les bugs préexistants sans les corriger. Relance une relecture seulement si les corrections sont importantes.

Les agents ne voient pas cette conversation. Donne à chacun : l'objectif, les fichiers qui lui sont confiés, les signatures exactes à utiliser et les décisions déjà prises.

Pour finir, résume ce qui a été fait, ce que le relecteur a trouvé, et ce que l'utilisateur doit lancer lui-même (`npm run deploy`, `npm run db:migrate`). Ne commite pas et ne déploie pas sans son accord.
