import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';

import { logger } from '../../core/logger';
import { plural } from '../../lib/format';
import { describeRule } from './auto-sanction';
import { countWarnings, getWarnRules } from './warn.service';

/**
 * Dit au modérateur seul où en est le membre : combien d'avertissements comptent encore, et ce
 * que le prochain palier déclenchera. À appeler en dernier. Ne lève jamais d'erreur :
 * l'avertissement est déjà enregistré, il ne faut pas le redonner.
 */
export async function showWarnings(
  interaction: ChatInputCommandInteraction<'cached'>,
  userId: string,
): Promise<void> {
  const { guildId } = interaction;
  try {
    const total = await countWarnings(guildId, userId);
    const next = (await getWarnRules(guildId)).find(({ warns }) => warns > total);
    const lines = [
      `📊 <@${userId}> a **${plural(total, 'avertissement compté', 'avertissements comptés')}**. Le détail est dans \`/sanctions\`.`,
    ];
    if (next) lines.push(`🤖 À **${next.warns} avertissements** : ${describeRule(next)}.`);
    await interaction.followUp({
      content: lines.join('\n'),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logger.warn({ err: error, guildId }, "Total d'avertissements non affiché");
  }
}
