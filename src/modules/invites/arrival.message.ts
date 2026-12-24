import { EmbedBuilder, inlineCode, userMention, type Guild } from 'discord.js';

import { Colors } from '../../lib/colors';
import { plural } from '../../lib/format';
import { describeMember } from '../../lib/members';
import { getLogChannel, isPublic, sendLog } from '../logs/log.service';
import { countInvited, isRecent, type NewArrival } from './arrival.service';
import type { Link } from './resolve';

/** Pendant une vague d'arrivées, le journal ne nomme que les premières. */
const MAX_SHOWN = 15;

/** Écrit dans le journal par quelle invitation ces membres, arrivés ensemble, sont venus. */
export async function logArrivals(
  guild: Guild,
  arrivals: NewArrival[],
  link: Link | null,
): Promise<void> {
  const [first] = arrivals;
  const journal = await getLogChannel(guild);
  if (!first || !journal) return;
  const { code, inviterId } = first;
  // Le code ouvre le serveur : ne pas le montrer à tous.
  const shown = code && !(await isPublic(journal)) ? ` ${inlineCode(code)}` : '';

  let origin = "❔ Invitation inconnue : je n'ai pas pu la reconnaître avec certitude.";
  if (link?.vanity) origin = '🌐 Venu par le lien personnalisé du serveur.';
  else if (inviterId) {
    const { present } = await countInvited(guild.id, inviterId);
    origin =
      `👤 Lien${shown} de ${await describeMember(guild.client, inviterId)} (\`${inviterId}\`)\n` +
      `📊 ${plural(present, 'invité présent', 'invités présents')} au total`;
  } else if (code) origin = `🔗 Lien${shown} sans membre associé.`;

  const names = arrivals
    .slice(0, MAX_SHOWN)
    .map(
      (arrival) => userMention(arrival.userId) + (isRecent(arrival) ? ' · 🐣 compte récent' : ''),
    );
  const hidden = arrivals.length - names.length;
  if (hidden > 0) names.push(`et ${plural(hidden, 'autre')}`);
  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle("🔗 Origine d'une arrivée")
      .setDescription(`${names.join('\n')}\n\n${origin}`),
  );
}
