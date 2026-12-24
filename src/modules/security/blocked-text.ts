import {
  AutoModerationActionType,
  AutoModerationRuleTriggerType,
  PermissionFlagsBits,
  type AutoModerationRule,
  type GuildBasedChannel,
  type GuildMember,
} from 'discord.js';

import { UserError } from '../../core/errors';
import { logger } from '../../core/logger';
import { INVITE_PATTERN, INVITE_RULE_REGEX } from './automod';

const INVITE = new RegExp(INVITE_PATTERN, 'i');
const isWordCharacter = (character: string | undefined) =>
  character !== undefined && /[\p{L}\p{N}_]/u.test(character);

/**
 * Remplace chaque passage reconnu par un espace. Comme Discord : `mot` est un mot entier, `mot*`
 * un début, `*mot` une fin et `*mot*` n'importe quel morceau, sans tenir compte des majuscules.
 */
function removeKeyword(keyword: string, text: string): string {
  const needle = keyword.toLowerCase().replace(/^\*|\*$/g, '');
  if (!needle.trim()) return text;
  const [openStart, openEnd] = [keyword.startsWith('*'), keyword.endsWith('*')];
  let rest = '';
  let from = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
    if (at < from) continue;
    const end = at + needle.length;
    if (!openStart && isWordCharacter(text[at - 1])) continue;
    if (!openEnd && isWordCharacter(text[end])) continue;
    rest += `${text.slice(from, at)} `;
    from = end;
  }
  return rest + text.slice(from);
}

export function matchesKeyword(keyword: string, text: string): boolean {
  const lower = text.toLowerCase();
  return removeKeyword(keyword, lower) !== lower;
}

function blocks(rule: AutoModerationRule, text: string): boolean {
  const { keywordFilter, regexPatterns, allowList } = rule.triggerMetadata;
  const checked = allowList.reduce((rest, word) => removeKeyword(word, rest), text.toLowerCase());
  return (
    keywordFilter.some((keyword) => matchesKeyword(keyword, checked)) ||
    // Les autres expressions sont écrites pour Discord : ici, elles pourraient bloquer le bot.
    (regexPatterns.includes(INVITE_RULE_REGEX) && INVITE.test(checked))
  );
}

function concerns(rule: AutoModerationRule, member: GuildMember, channel: GuildBasedChannel) {
  return (
    rule.enabled &&
    rule.triggerType === AutoModerationRuleTriggerType.Keyword &&
    rule.actions.some(({ type }) => type === AutoModerationActionType.BlockMessage) &&
    !rule.exemptRoles.some((_role, id) => member.roles.cache.has(id)) &&
    !rule.exemptChannels.has(channel.id) &&
    !(channel.isThread() && channel.parentId && rule.exemptChannels.has(channel.parentId))
  );
}

/** Attend `work`, mais refuse la commande au bout de `ms`. */
async function before<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new UserError('Discord met trop de temps à vérifier ton texte. Réessaie dans un instant.'),
      );
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Refuse un texte de membre que l'AutoMod du serveur bloquerait dans ce salon. À appeler avant de
 * le publier au nom du bot : Discord ne filtre pas les messages d'un bot. Seuls les mots
 * interdits et les invitations sont vérifiés, Discord garde pour lui ses listes d'insultes.
 * `maxWaitMs` : pour une commande qui n'a pas encore répondu, et expirerait après 3 secondes.
 */
export async function assertAllowedText(
  member: GuildMember,
  channel: GuildBasedChannel,
  texts: string[],
  { maxWaitMs }: { maxWaitMs?: number } = {},
): Promise<void> {
  const { guild } = member;
  // Comme Discord, qui ne filtre pas ceux qui gèrent le serveur.
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return;
  // Nécessaire pour lire les règles.
  if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild)) return;
  let rules: AutoModerationRule[];
  try {
    const reading = guild.autoModerationRules.fetch();
    rules = [...(await (maxWaitMs ? before(maxWaitMs, reading) : reading)).values()];
  } catch (error) {
    if (error instanceof UserError) throw error;
    // Une panne ne doit pas couper les commandes des membres.
    logger.warn({ err: error, guildId: guild.id }, 'Règles AutoMod non lues');
    return;
  }
  const active = rules.filter((rule) => concerns(rule, member, channel));
  if (active.some((rule) => texts.some((text) => blocks(rule, text)))) {
    throw new UserError(
      'Ton texte contient un mot ou un lien interdit sur ce serveur. Modifie-le, puis réessaie.',
    );
  }
}
