import type { GuildMember } from 'discord.js';

import { logger } from '../../core/logger';
import { SanctionType, type WarnRule } from '../../generated/prisma/client';
import { formatDuration, truncate } from '../../lib/format';
import { ADMIN_TIMEOUT, isAdmin } from './checks';
import { sanctionWithNotice } from './notice';
import { applySanction } from './sanction.service';

/** Sanctions qu'un palier peut déclencher, avec la permission et la durée qu'elles demandent. */
export const AUTO_ACTIONS = {
  [SanctionType.TIMEOUT]: { label: '🔇 Exclusion temporaire', permission: 'ModerateMembers' },
  [SanctionType.KICK]: { label: '👢 Expulsion', permission: 'KickMembers' },
  [SanctionType.BAN]: { label: '🔨 Bannissement', permission: 'BanMembers' },
} as const;
export type AutoAction = keyof typeof AUTO_ACTIONS;
const isAutoAction = (action: SanctionType): action is AutoAction => action in AUTO_ACTIONS;

/** « 🔇 Exclusion temporaire pendant **1h** », « 🔨 Bannissement définitif ». */
export function describeRule({ action, durationSeconds }: WarnRule): string {
  const label = isAutoAction(action) ? AUTO_ACTIONS[action].label : action;
  if (durationSeconds) return `${label} pendant **${formatDuration(durationSeconds * 1000)}**`;
  return action === SanctionType.BAN ? `${label} définitif` : label;
}

/**
 * Applique la sanction prévue par le palier atteint et décrit le résultat pour le modérateur.
 * Ne lève jamais d'erreur : l'avertissement est déjà enregistré, il ne faut pas le redonner.
 */
export async function runAutoSanction(
  member: GuildMember,
  rule: WarnRule,
  warning: { moderatorTag: string; reason: string },
): Promise<string> {
  const { action, durationSeconds, warns } = rule;
  const { guild } = member;
  const failed = (why: string) =>
    `⚠️ **${warns} avertissements** : la sanction automatique n'a pas été appliquée. ${why}`;
  if (!isAutoAction(action)) return failed('Règle de nouveau ce palier avec `/autosanction set`.');

  const allowed = {
    [SanctionType.TIMEOUT]: member.moderatable,
    [SanctionType.KICK]: member.kickable,
    [SanctionType.BAN]: member.bannable,
  }[action];
  if (!allowed) {
    return failed(
      action === SanctionType.TIMEOUT && isAdmin(member)
        ? ADMIN_TIMEOUT
        : 'Mon rôle est trop bas ou il me manque une permission. Sanctionne ce membre à la main.',
    );
  }

  const durationMs = (durationSeconds ?? 0) * 1000;
  const expiresAt = durationMs > 0 ? new Date(Date.now() + durationMs) : undefined;
  const until = member.communicationDisabledUntil;
  if (action === SanctionType.TIMEOUT && expiresAt && until && until >= expiresAt) {
    return `ℹ️ **${warns} avertissements** : ce membre est déjà exclu pour plus longtemps, je n'y touche pas.`;
  }

  const reason = truncate(
    `Sanction automatique : ${warns} avertissements. Dernier : ${warning.reason}`,
    400,
  );
  const auditReason = `${warning.moderatorTag} : ${reason}`;
  let note: string;
  try {
    ({ note } = await sanctionWithNotice(member, { type: action, reason, expiresAt }, () =>
      applySanction(
        {
          guildId: guild.id,
          userId: member.id,
          moderatorId: member.client.user.id,
          type: action,
          reason,
          expiresAt,
        },
        () => {
          if (action === SanctionType.TIMEOUT) return member.timeout(durationMs, auditReason);
          if (action === SanctionType.KICK) return member.kick(auditReason);
          return guild.bans.create(member.id, { reason: auditReason });
        },
      ),
    ));
  } catch (error) {
    logger.error({ err: error, guildId: guild.id, action }, 'Sanction automatique échouée');
    return failed('Discord a refusé. Vérifie son état, puis sanctionne ce membre à la main.');
  }
  return `🤖 **${warns} avertissements**, sanction automatique : ${describeRule(rule)}.${note}`;
}
