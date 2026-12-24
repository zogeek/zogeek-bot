import {
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type PermissionsString,
} from 'discord.js';

import { UserError } from '../core/errors';

/** Noms affichés par Discord en français, pour retrouver la permission dans les paramètres. */
const LABELS: Partial<Record<PermissionsString, string>> = {
  Administrator: 'Administrateur',
  ViewAuditLog: 'Voir les logs du serveur',
  ManageGuild: 'Gérer le serveur',
  ManageRoles: 'Gérer les rôles',
  ManageChannels: 'Gérer les salons',
  ManageMessages: 'Gérer les messages',
  ManageWebhooks: 'Gérer les webhooks',
  ManageNicknames: 'Gérer les pseudos',
  ManageThreads: 'Gérer les fils',
  KickMembers: 'Expulser des membres',
  BanMembers: 'Bannir des membres',
  ModerateMembers: 'Exclure temporairement des membres',
  MentionEveryone: 'Mentionner @everyone, @here et tous les rôles',
  ViewChannel: 'Voir les salons',
  SendMessages: 'Envoyer des messages',
  SendMessagesInThreads: 'Envoyer des messages dans les fils',
  SendPolls: 'Créer des sondages',
  EmbedLinks: 'Intégrer des liens',
  AttachFiles: 'Joindre des fichiers',
  AddReactions: 'Ajouter des réactions',
  ReadMessageHistory: "Voir l'historique des messages",
  Connect: 'Se connecter',
  Speak: 'Parler',
  Stream: 'Vidéo',
  MuteMembers: 'Rendre les membres muets',
  DeafenMembers: 'Mettre en sourdine des membres',
  MoveMembers: 'Déplacer des membres',
};

/** « **Gérer les rôles**, **Parler** ». Une permission sans traduction garde son nom technique. */
export function permissionNames(permissions: readonly PermissionsString[]): string {
  return permissions.map((name) => `**${LABELS[name] ?? name}**`).join(', ');
}

/** Ce qui change entre deux ensembles de permissions, tels que Discord les donne (« 1024 »). */
export function permissionChanges(before: string, after: string): string {
  const [old, current] = [BigInt(before), BigInt(after)];
  const names = (bits: bigint) => permissionNames(new PermissionsBitField(bits).toArray());
  const [added, removed] = [names(current & ~old), names(old & ~current)];
  return (
    [added && `➕ ${added}`, removed && `➖ ${removed}`].filter(Boolean).join(' ') ||
    'aucun changement connu'
  );
}

/** Refus quand il manque des permissions au bot, avec la marche à suivre. */
export function missingPermissions(
  permissions: readonly PermissionsString[],
  scope: 'salon' | 'serveur' = 'salon',
): string {
  const [where, check] =
    scope === 'salon'
      ? ['dans ce salon', ', et vérifier les permissions du salon']
      : ['sur le serveur', ''];
  return (
    `Il me manque des permissions ${where} : ${permissionNames(permissions)}. ` +
    `Un administrateur peut les donner à mon rôle dans Paramètres du serveur > Rôles${check}.`
  );
}

/**
 * Pour une commande dont l'effet dépasse le salon : avoir la permission dans un seul salon suffit
 * à voir la commande, mais pas à la lancer. Sans la permission nulle part, la commande a été
 * ouverte exprès dans Paramètres du serveur > Intégrations.
 */
export function assertServerWide(
  { member, memberPermissions }: ChatInputCommandInteraction<'cached'>,
  permission: PermissionsString,
): void {
  if (memberPermissions.has(permission) && !member.permissions.has(permission)) {
    throw new UserError(
      `Il te faut la permission ${permissionNames([permission])} sur tout le serveur, pas seulement dans ce salon. Demande à un administrateur.`,
    );
  }
}
