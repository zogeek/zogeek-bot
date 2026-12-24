import {
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleKeywordPresetType,
  AutoModerationRuleTriggerType,
  escapeMarkdown,
  type AutoModerationRuleCreateOptions,
  type Guild,
} from 'discord.js';

import { UserError } from '../../core/errors';
import { plural, truncate } from '../../lib/format';

/** Liens d'invitation, dans une écriture commune à Discord et à JavaScript. */
export const INVITE_PATTERN = '(discord\\.gg|discord(app)?\\.com/invite)/[a-z0-9-]+';
/** Telle qu'enregistrée chez Discord : `(?i)` ignore les majuscules. */
export const INVITE_RULE_REGEX = `(?i)${INVITE_PATTERN}`;

type Trigger = Pick<AutoModerationRuleCreateOptions, 'triggerType' | 'triggerMetadata'>;

/** Filtres appliqués par Discord lui-même : le bot n'a pas besoin de lire les messages. */
export const FILTERS = {
  spam: {
    label: 'Spam',
    trigger: { triggerType: AutoModerationRuleTriggerType.Spam },
  },
  mentions: {
    label: 'Mentions en masse',
    trigger: {
      triggerType: AutoModerationRuleTriggerType.MentionSpam,
      triggerMetadata: { mentionTotalLimit: 6, mentionRaidProtectionEnabled: true },
    },
  },
  insultes: {
    label: 'Insultes et contenu sexuel',
    trigger: {
      triggerType: AutoModerationRuleTriggerType.KeywordPreset,
      triggerMetadata: {
        presets: [
          AutoModerationRuleKeywordPresetType.Profanity,
          AutoModerationRuleKeywordPresetType.SexualContent,
          AutoModerationRuleKeywordPresetType.Slurs,
        ],
      },
    },
  },
  invitations: {
    label: 'Invitations Discord',
    trigger: {
      triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata: {
        regexPatterns: [INVITE_RULE_REGEX],
      },
    },
  },
} satisfies Record<string, { label: string; trigger: Trigger }>;

export type FilterName = keyof typeof FILTERS;
export const WORDS_RULE = 'Zogeek · Mots interdits';
const ruleName = (filter: FilterName) => `Zogeek · ${FILTERS[filter].label}`;

/** Un filtre se reconnaît à son nom et à son auteur : rien à garder en base. */
async function findRule(guild: Guild, name: string) {
  const rules = await guild.autoModerationRules.fetch();
  const own = rules.find((rule) => rule.name === name && rule.creatorId === guild.client.user.id);
  return { rules, own };
}

export async function setFilter(guild: Guild, filter: FilterName, on: boolean): Promise<void> {
  const { rules, own } = await findRule(guild, ruleName(filter));
  if (!on) {
    await own?.delete('Filtre désactivé');
    return;
  }
  if (own) {
    if (!own.enabled) await own.setEnabled(true);
    return;
  }
  const { trigger } = FILTERS[filter];
  // Discord n'accepte qu'une règle de ces types par serveur.
  const unique = trigger.triggerType !== AutoModerationRuleTriggerType.Keyword;
  if (unique && rules.some((rule) => rule.triggerType === trigger.triggerType)) {
    throw new UserError(
      'Une règle AutoMod de ce type existe déjà. Gère-la dans Paramètres du serveur > AutoMod.',
    );
  }
  await createRule(guild, ruleName(filter), trigger);
}

/**
 * Remplace la liste des mots interdits. Une liste vide supprime le filtre.
 * Renvoie les mots qui ne sont plus interdits.
 */
export async function setForbiddenWords(guild: Guild, words: string[]): Promise<string[]> {
  const { own } = await findRule(guild, WORDS_RULE);
  // Avant de modifier la règle : discord.js change `own` sur place.
  const removed = (own?.triggerMetadata.keywordFilter ?? []).filter(
    (word) => !words.includes(word),
  );
  if (words.length === 0) {
    await own?.delete('Liste vidée');
  } else if (own) {
    // La règle a pu être désactivée dans les paramètres du serveur.
    await own.edit({
      enabled: true,
      triggerMetadata: { ...own.triggerMetadata, keywordFilter: words },
    });
  } else {
    await createRule(guild, WORDS_RULE, {
      triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata: { keywordFilter: words },
    });
  }
  return removed;
}

/** Noms des filtres du bot actifs sur le serveur, et mots interdits. */
export async function activeFilters(
  guild: Guild,
): Promise<{ filters: string[]; words: readonly string[] }> {
  const rules = (await guild.autoModerationRules.fetch()).filter(
    (rule) => rule.creatorId === guild.client.user.id && rule.enabled,
  );
  return {
    filters: rules.map((rule) => rule.name.replace('Zogeek · ', '')),
    words: rules.find((rule) => rule.name === WORDS_RULE)?.triggerMetadata.keywordFilter ?? [],
  };
}

/** Limites de Discord : 60 caractères par mot, 1000 mots. */
export function parseWords(text: string): string[] {
  const words = [...new Set(text.split(',').map((word) => word.trim().toLowerCase()))].filter(
    Boolean,
  );
  // Il manque souvent une virgule : dire où, la liste peut compter des centaines de mots.
  const tooLong = words.filter((word) => word.length > 60);
  const [first] = tooLong;
  if (first) {
    const others = tooLong.length > 1 ? `, comme ${plural(tooLong.length - 1, 'autre')}` : '';
    throw new UserError(
      `Ce passage dépasse 60 caractères${others} : ||${escapeMarkdown(truncate(first, 60))}||. Vérifie qu'une virgule sépare chaque mot.`,
    );
  }
  return words.slice(0, 1000);
}

async function createRule(guild: Guild, name: string, trigger: Trigger): Promise<void> {
  await guild.autoModerationRules.create({
    name,
    enabled: true,
    eventType: AutoModerationRuleEventType.MessageSend,
    actions: [{ type: AutoModerationActionType.BlockMessage }],
    ...trigger,
  });
}
