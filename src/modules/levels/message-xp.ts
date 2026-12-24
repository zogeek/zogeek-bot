import { randomInt } from 'node:crypto';

import type { Message, Role } from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { RateLimiter } from '../../core/rate-limiter';
import { sendProblem } from '../../lib/channels';
import { isForbidden } from '../../lib/discord-errors';
import { clearBlocked, reportBlocked } from '../logs/blocked';
import { addXp } from './level.service';
import { giveRewards } from './reward.service';

/** Donne de l'XP pour un message, au plus une fois par `xpCooldown` et par membre. */
export function createXpListener(): (message: Message) => Promise<void> {
  // En mémoire pour ne pas écrire en base à chaque message.
  const rateLimiter = new RateLimiter();

  return async (message) => {
    if (!message.inGuild() || message.author.bot || message.webhookId || message.system) return;

    const { guildId, author } = message;
    const { config } = await getGuildSettings(guildId);
    if (rateLimiter.hit(`${guildId}:${author.id}`, config.xpCooldown) > 0) return;

    const xp = randomInt(config.xpMin, config.xpMax + 1);
    const { user, levelUp } = await addXp(author.id, guildId, xp);
    if (!levelUp) return;
    const roles = message.member ? await giveRewards(message.member, user.level) : [];
    await announce(message, user.level, roles, config.levelUpChannel);
  };
}

async function announce(
  message: Message<true>,
  level: number,
  roles: Role[],
  channelId: string | null,
): Promise<void> {
  const configured = channelId ? message.guild.channels.cache.get(channelId) : undefined;
  const channel = configured?.isSendable() ? configured : message.channel;
  const blocked = `level-up:${message.guildId}`;
  try {
    const reward = roles.length > 0 ? `\n🎁 Tu reçois ${roles.join(', ')}.` : '';
    await channel.send({
      content: `🎉 Bravo ${message.author}, tu passes au niveau **${level}** !${reward}`,
      // Ne pas notifier tous ceux qui ont déjà le rôle.
      allowedMentions: { users: [message.author.id] },
    });
    if (channel === configured) clearBlocked(blocked);
  } catch (error) {
    // Souvent un salon où le bot ne peut pas écrire : l'XP est déjà enregistrée.
    logger.warn(
      { err: error, guildId: message.guildId, channelId: channel.id },
      "Impossible d'annoncer un niveau",
    );
    // Le salon choisi par l'équipe, pas celui où un membre a écrit : le bot n'a pas à y parler.
    if (configured && channel === configured && isForbidden(error)) {
      const problem = sendProblem(configured) ?? `Discord refuse que j'écrive dans ${configured}.`;
      await reportBlocked(message.guild, blocked, {
        title: 'Niveaux non annoncés',
        reason: `${problem}\nL'XP est bien comptée. Pour choisir un autre salon : \`/config announcements\`.`,
      });
    }
  }
}
