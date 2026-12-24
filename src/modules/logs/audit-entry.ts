import {
  AuditLogEvent,
  EmbedBuilder,
  channelMention,
  roleMention,
  userMention,
  TimestampStyles,
  time,
  type AuditLogChange,
  type GuildAuditLogsEntry,
} from 'discord.js';

import { Colors } from '../../lib/colors';
import { cut, formatDuration, formatNumber, noMaskedLinks, plural } from '../../lib/format';
import { mentionAndName } from '../../lib/members';
import { permissionChanges } from '../../lib/permissions';

/** Actions du journal d'audit de Discord recopiées dans le salon. */
const ACTIONS: Partial<Record<AuditLogEvent, { label: string; color: number }>> = {
  [AuditLogEvent.GuildUpdate]: { label: '🏠 Serveur modifié', color: Colors.warning },
  [AuditLogEvent.ChannelCreate]: { label: '➕ Salon créé', color: Colors.success },
  [AuditLogEvent.ChannelUpdate]: { label: '✏️ Salon modifié', color: Colors.warning },
  [AuditLogEvent.ChannelDelete]: { label: '🗑️ Salon supprimé', color: Colors.danger },
  [AuditLogEvent.MemberKick]: { label: '👢 Membre expulsé', color: Colors.danger },
  [AuditLogEvent.MemberBanAdd]: { label: '🔨 Membre banni', color: Colors.danger },
  [AuditLogEvent.MemberBanRemove]: { label: '🔓 Membre débanni', color: Colors.success },
  [AuditLogEvent.MemberUpdate]: { label: '👤 Membre modifié', color: Colors.warning },
  [AuditLogEvent.MemberRoleUpdate]: { label: '🎭 Rôles modifiés', color: Colors.warning },
  [AuditLogEvent.BotAdd]: { label: '🤖 Bot ajouté', color: Colors.warning },
  [AuditLogEvent.RoleCreate]: { label: '➕ Rôle créé', color: Colors.success },
  [AuditLogEvent.RoleUpdate]: { label: '✏️ Rôle modifié', color: Colors.warning },
  [AuditLogEvent.RoleDelete]: { label: '🗑️ Rôle supprimé', color: Colors.danger },
  [AuditLogEvent.WebhookCreate]: { label: '🪝 Webhook créé', color: Colors.warning },
  [AuditLogEvent.MessageDelete]: {
    label: '🧹 Message supprimé par un modérateur',
    color: Colors.warning,
  },
  [AuditLogEvent.MessageBulkDelete]: {
    label: '🧹 Messages supprimés en masse',
    color: Colors.warning,
  },
};
/** Actions que le bot fait souvent lui-même (tickets, rôles automatiques). */
const IGNORED_FROM_BOT = new Set<AuditLogEvent>([
  AuditLogEvent.ChannelCreate,
  AuditLogEvent.ChannelUpdate,
  AuditLogEvent.ChannelDelete,
  AuditLogEvent.MemberRoleUpdate,
]);
const MAX_CHANGES = 5;

/** Noms des changements les plus courants. Les autres gardent leur nom technique. */
const CHANGES: Record<string, string> = {
  name: 'Nom',
  nick: 'Pseudo',
  topic: 'Sujet',
  type: 'Type',
  color: 'Couleur',
  colors: 'Couleurs',
  hoist: 'Affiché à part',
  mentionable: 'Mentionnable',
  position: 'Position',
  nsfw: "Limite d'âge",
  bitrate: 'Débit audio',
  user_limit: 'Nombre de places',
  rate_limit_per_user: 'Mode lent',
  permissions: 'Permissions',
  allow: 'Permissions accordées',
  deny: 'Permissions refusées',
  permission_overwrites: 'Permissions du salon',
  communication_disabled_until: "Exclusion jusqu'au",
  mute: 'Micro coupé par le serveur',
  deaf: 'Casque coupé par le serveur',
  owner_id: 'Propriétaire',
  description: 'Description',
  vanity_url_code: "Lien d'invitation personnalisé",
  verification_level: 'Niveau de vérification',
  explicit_content_filter: 'Filtre des images sensibles',
  default_message_notifications: 'Notifications par défaut',
  system_channel_id: 'Salon des messages du système',
  rules_channel_id: 'Salon des règles',
  public_updates_channel_id: 'Salon des nouvelles de Discord',
  afk_channel_id: 'Salon des inactifs',
  afk_timeout: "Délai d'inactivité",
  icon_hash: 'Icône',
  avatar_hash: 'Avatar',
  banner_hash: 'Bannière',
  splash_hash: "Image d'invitation",
  $add: 'Rôles ajoutés',
  $remove: 'Rôles retirés',
};
const LEVELS = ['aucun', 'faible', 'moyen', 'élevé', 'maximum'];
/** Discord donne des codes et des identifiants : les montrer comme dans ses paramètres. */
const VALUES: Record<string, (value: string | number) => string> = {
  color: (value) =>
    Number(value) === 0 ? 'aucune' : `#${Number(value).toString(16).padStart(6, '0')}`,
  rate_limit_per_user: seconds,
  afk_timeout: seconds,
  user_limit: (value) => (Number(value) === 0 ? 'sans limite' : String(value)),
  bitrate: (value) => `${Math.round(Number(value) / 1000)} kbit/s`,
  owner_id: (value) => userMention(String(value)),
  system_channel_id: (value) => channelMention(String(value)),
  rules_channel_id: (value) => channelMention(String(value)),
  public_updates_channel_id: (value) => channelMention(String(value)),
  afk_channel_id: (value) => channelMention(String(value)),
  verification_level: (value) => LEVELS[Number(value)] ?? String(value),
  explicit_content_filter: (value) =>
    ['désactivé', 'membres sans rôle', 'tous les membres'][Number(value)] ?? String(value),
  default_message_notifications: (value) =>
    Number(value) === 0 ? 'tous les messages' : 'mentions seulement',
};
function seconds(value: string | number): string {
  return Number(value) === 0 ? 'aucun' : formatDuration(Number(value) * 1000);
}
const PERMISSIONS = new Set(['permissions', 'allow', 'deny']);
const isBits = (value: unknown): value is string | undefined =>
  value === undefined || (typeof value === 'string' && /^\d+$/.test(value));

function describeChange({ key, old, new: current }: AuditLogChange): string {
  const label = CHANGES[key] ?? key;
  if (key === '$add' || key === '$remove') return `• ${label} : ${show(current)}`;
  if (PERMISSIONS.has(key) && isBits(old) && isBits(current)) {
    return `• ${label} : ${permissionChanges(old ?? '0', current ?? '0')}`;
  }
  if (key === 'communication_disabled_until') return `• ${label} : ${showDate(current)}`;
  // Une empreinte d'image ne dit rien à personne.
  if (key.endsWith('_hash')) return `• ${label} : ${current ? 'image changée' : 'image retirée'}`;
  const read = (value: unknown) =>
    (typeof value === 'string' && value !== '') || typeof value === 'number'
      ? (VALUES[key]?.(value) ?? show(value))
      : show(value);
  return `• ${label} : ${read(old)} → ${read(current)}`;
}

function showDate(value: unknown): string {
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? time(date, TimestampStyles.ShortDateTime)
    : 'exclusion levée';
}

/** `hidden` : l'action touche un salon privé et le journal est public, taire son nom et son sujet. */
export function describeEntry(
  entry: GuildAuditLogsEntry,
  botId: string,
  hidden = false,
): EmbedBuilder | null {
  const action = ACTIONS[entry.action];
  if (!action) return null;
  if (entry.executorId === botId && IGNORED_FROM_BOT.has(entry.action)) return null;

  if (hidden) {
    const by = entry.executorId ? `\n**Par :** ${describeExecutor(entry.executorId, entry)}` : '';
    return new EmbedBuilder()
      .setColor(action.color)
      .setTitle(action.label)
      .setDescription(
        `**Cible :** ${entry.targetId ? channelMention(entry.targetId) : 'inconnue'}${by}\n` +
          '*Détails masqués : ce salon est privé et le journal est visible par tous.*',
      );
  }

  const lines = [`**Cible :** ${describeTarget(entry)}`];
  lines.push(...describeDeletion(entry));
  if (entry.executorId) lines.push(`**Par :** ${describeExecutor(entry.executorId, entry)}`);
  if (entry.reason) lines.push(`**Raison :** ${entry.reason}`);
  for (const change of entry.changes.slice(0, MAX_CHANGES)) {
    lines.push(describeChange(change));
  }
  if (entry.changes.length > MAX_CHANGES) {
    lines.push(
      `• … et ${plural(entry.changes.length - MAX_CHANGES, 'autre changement', 'autres changements')}`,
    );
  }
  return new EmbedBuilder()
    .setColor(action.color)
    .setTitle(action.label)
    .setDescription(cut(lines.join('\n'), 4096));
}

/** Où un modérateur a supprimé des messages, et combien : la cible n'est que leur auteur. */
function describeDeletion({ action, extra }: GuildAuditLogsEntry): string[] {
  if (action !== AuditLogEvent.MessageDelete && action !== AuditLogEvent.MessageBulkDelete) {
    return [];
  }
  const { channel, count } = (extra ?? {}) as { channel?: { id: string }; count?: number };
  return [
    channel && `**Salon :** ${channelMention(channel.id)}`,
    count && `**Messages :** ${formatNumber(count)}`,
  ].filter((line) => typeof line === 'string');
}

/** Le nom manque quand Discord n'a donné que l'identifiant. */
const describeUser = (id: string, username: unknown): string =>
  typeof username === 'string' ? mentionAndName({ id, username }) : userMention(id);

const describeExecutor = (id: string, { executor }: GuildAuditLogsEntry): string =>
  describeUser(id, executor?.username);

function describeTarget(entry: GuildAuditLogsEntry): string {
  const id = entry.targetId;
  if (!id) return 'inconnue';
  const named = entry.changes.find((change) => change.key === 'name');
  const deletedName = named?.old && !named.new ? `**${show(named.old)}**` : null;
  const { targetType } = entry;
  // discord.js annonce un message, mais Discord donne ici l'ID du salon.
  if (entry.action === AuditLogEvent.MessageBulkDelete) return channelMention(id);
  if (targetType === 'User' || targetType === 'Message') {
    const { target } = entry;
    return describeUser(id, target && 'username' in target ? target.username : null);
  }
  if (targetType === 'Channel') return deletedName ?? channelMention(id);
  if (targetType === 'Role') return deletedName ?? roleMention(id);
  return `\`${id}\``;
}

function show(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'oui' : 'non';
  if (value === undefined || value === null || value === '') return '*rien*';
  if (Array.isArray(value)) {
    const names = value
      .map((item: unknown) =>
        typeof item === 'object' && item !== null && 'name' in item
          ? String(item.name)
          : show(item),
      )
      .join(', ');
    return cut(names, 200);
  }
  return typeof value === 'object' ? '(détails)' : noMaskedLinks(cut(String(value), 200));
}
