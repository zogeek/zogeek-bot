import { roleMention, type Guild } from 'discord.js';

import { CounterType, type Counter } from '../../generated/prisma/client';
import { cut, formatNumber } from '../../lib/format';
import { loadMembers } from '../../lib/members';
import { fillVariables } from '../../lib/template';

export const VARIABLES = ['nombre'] as const;
/** Limite de Discord. */
const MAX_NAME = 100;

export const LABELS: Record<CounterType, string> = {
  MEMBERS: 'Tous les membres',
  HUMANS: 'Membres, sans les bots',
  BOTS: 'Bots',
  BOOSTS: 'Boosts du serveur',
  ROLE: "Membres d'un rôle",
};

const DEFAULT_TEMPLATES: Record<Exclude<CounterType, 'ROLE'>, string> = {
  MEMBERS: '👥 Membres : {nombre}',
  HUMANS: '👥 Humains : {nombre}',
  BOTS: '🤖 Bots : {nombre}',
  BOOSTS: '🚀 Boosts : {nombre}',
};

export function defaultTemplate(type: CounterType, roleName = ''): string {
  return type === CounterType.ROLE ? `🎭 ${cut(roleName, 60)} : {nombre}` : DEFAULT_TEMPLATES[type];
}

export function counterName(template: string, count: number): string {
  // Le séparateur de milliers français est une espace spéciale, que Discord pourrait remplacer.
  const nombre = formatNumber(count).replace(/\s/g, ' ');
  return cut(fillVariables(template, { nombre }).replace(/\s+/g, ' ').trim(), MAX_NAME);
}

export function describeCounter({ type, roleId }: Pick<Counter, 'type' | 'roleId'>): string {
  return roleId ? `Membres avec le rôle ${roleMention(roleId)}` : LABELS[type];
}

type Counted = Pick<Counter, 'type' | 'roleId'>;

/**
 * Donne le nombre de chaque compteur, `null` s'il est inconnu (liste des membres refusée par
 * Discord, rôle supprimé). La liste des membres n'est chargée qu'une fois, et seulement au besoin.
 */
export async function countAll(
  guild: Guild,
  counters: readonly Counted[],
): Promise<(counter: Counted) => number | null> {
  const needsMembers = counters.some(
    ({ type }) => type !== CounterType.MEMBERS && type !== CounterType.BOOSTS,
  );
  const members = needsMembers ? await loadMembers(guild) : null;
  return ({ type, roleId }) => {
    if (type === CounterType.MEMBERS) return guild.memberCount;
    if (type === CounterType.BOOSTS) return guild.premiumSubscriptionCount ?? 0;
    if (!members) return null;
    if (type === CounterType.ROLE) {
      if (!roleId || !guild.roles.cache.has(roleId)) return null;
      return members.filter((member) => member.roles.cache.has(roleId)).size;
    }
    const bots = members.filter((member) => member.user.bot).size;
    return type === CounterType.BOTS ? bots : members.size - bots;
  };
}
