import {
  AuditLogEvent,
  EmbedBuilder,
  channelMention,
  roleMention,
  userMention,
  type GuildAuditLogsEntry,
} from 'discord.js';

import { Colors } from '../../lib/colors';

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

export function describeEntry(entry: GuildAuditLogsEntry, botId: string): EmbedBuilder | null {
  const action = ACTIONS[entry.action];
  if (!action) return null;
  if (entry.executorId === botId && IGNORED_FROM_BOT.has(entry.action)) return null;

  const lines = [`**Cible :** ${describeTarget(entry)}`];
  if (entry.executorId) lines.push(`**Par :** ${userMention(entry.executorId)}`);
  if (entry.reason) lines.push(`**Raison :** ${entry.reason}`);
  for (const change of entry.changes.slice(0, MAX_CHANGES)) {
    lines.push(`• ${change.key} : ${show(change.old)} → ${show(change.new)}`);
  }
  if (entry.changes.length > MAX_CHANGES) {
    lines.push(`• ... et ${entry.changes.length - MAX_CHANGES} autres changements`);
  }
  return new EmbedBuilder()
    .setColor(action.color)
    .setTitle(action.label)
    .setDescription(lines.join('\n').slice(0, 4096));
}

function describeTarget(entry: GuildAuditLogsEntry): string {
  const id = entry.targetId;
  if (!id) return 'inconnue';
  const named = entry.changes.find((change) => change.key === 'name');
  const deletedName = named?.old && !named.new ? `**${show(named.old)}**` : null;
  const { targetType } = entry;
  // discord.js annonce un message, mais Discord donne ici l'ID du salon.
  if (entry.action === AuditLogEvent.MessageBulkDelete) return channelMention(id);
  if (targetType === 'User' || targetType === 'Message') return userMention(id);
  if (targetType === 'Channel') return deletedName ?? channelMention(id);
  if (targetType === 'Role') return deletedName ?? roleMention(id);
  return `\`${id}\``;
}

function show(value: unknown): string {
  if (value === undefined || value === null || value === '') return '*rien*';
  if (Array.isArray(value)) {
    return value
      .map((item: unknown) =>
        typeof item === 'object' && item !== null && 'name' in item
          ? String(item.name)
          : show(item),
      )
      .join(', ')
      .slice(0, 200);
  }
  return typeof value === 'object' ? '(détails)' : String(value).slice(0, 200);
}
