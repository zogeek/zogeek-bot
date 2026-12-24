import {
  EmbedBuilder,
  roleMention,
  userMention,
  type Client,
  type Guild,
  type GuildMember,
} from 'discord.js';
import { z } from 'zod';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { defineTask } from '../../core/module';
import { scheduleTask } from '../../core/scheduler';
import { discordTransaction } from '../../database/client';
import { sendProblem } from '../../lib/channels';
import { Colors } from '../../lib/colors';
import { isForbidden, isGone } from '../../lib/discord-errors';
import { cut } from '../../lib/format';
import { describeMember } from '../../lib/members';
import { roleProblem } from '../../lib/roles';
import { fillVariables } from '../../lib/template';
import { clearBlocked, reportBlocked } from '../logs/blocked';
import { sendLog } from '../logs/log.service';
import { claimDue, forgetBirthday, getDue, purgeForgotten } from './birthday.service';
import { nextMidnight, today } from './calendar';

export const BIRTHDAYS_MODULE = 'birthdays';
export const DEFAULT_MESSAGE = '🎂 Joyeux anniversaire {membres} ! 🎉';
/** Par message. S'il en reste, le passage suivant s'en charge. */
const MAX_PER_MESSAGE = 20;

/** Utilisables dans l'annonce. */
export const VARIABLES = ['membres', 'serveur'] as const;

export function fillMessage(template: string | null, guild: Guild, userIds: string[]): string {
  const values: Record<(typeof VARIABLES)[number], string> = {
    membres: new Intl.ListFormat('fr').format(userIds.map((id) => userMention(id))),
    serveur: guild.name,
  };
  return cut(fillVariables(template ?? DEFAULT_MESSAGE, values), 2000);
}

/** Retraits refusés par Discord et déjà signalés : l'équipe n'a pas besoin d'un message par essai. */
const reported = new Set<string>();

/** Personne n'a lancé de commande : sans ce message, le membre garderait le rôle en silence. */
async function reportStuck(guild: Guild, userId: string, roleId: string): Promise<void> {
  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(Colors.danger)
      .setTitle("⚠️ Rôle d'anniversaire non retiré")
      .setDescription(
        `**Cible :** ${await describeMember(guild.client, userId)}\n**Rôle :** ${roleMention(roleId)}\n` +
          "La journée est finie, mais Discord refuse que je le retire. Vérifie que mon rôle est au-dessus et que j'ai la permission **Gérer les rôles**. Je réessaie pendant 4 heures au plus ; ensuite, retire-le à la main.",
      ),
  );
}

/** Retire le rôle d'anniversaire à la fin de la journée. */
export const roleEndTask = defineTask({
  type: 'birthdays.role-end',
  schema: z.object({ userId: z.string(), roleId: z.string() }),
  async run({ userId, roleId }, { client, guildId, attempt }) {
    if (!guildId) throw new Error("Rôle d'anniversaire sans serveur");
    let member: GuildMember;
    try {
      const guild = await client.guilds.fetch(guildId);
      // Pendant une panne, ses rôles peuvent manquer : celui-ci semblerait déjà retiré.
      if (!guild.available) throw new Error('Serveur Discord indisponible');
      member = await guild.members.fetch(userId);
    } catch (error) {
      if (isGone(error)) return;
      throw error;
    }
    const key = `${guildId}:${userId}`;
    try {
      if (member.roles.cache.has(roleId)) {
        await member.roles.remove(roleId, "Fin de l'anniversaire");
      }
    } catch (error) {
      // Pas seulement au premier essai : il a pu tomber pendant une panne de Discord.
      if (isForbidden(error) && (attempt === 1 || !reported.has(key))) {
        reported.add(key);
        await reportStuck(member.guild, userId, roleId);
      }
      throw error;
    }
    reported.delete(key);
  },
});

/** Fête les anniversaires du jour, une fois l'heure choisie passée. Peut être relancé sans risque. */
export async function celebrate(guild: Guild, now = new Date()): Promise<void> {
  const { config, disabledModules } = await getGuildSettings(guild.id);
  if (!config.birthdayChannel || disabledModules.has(BIRTHDAYS_MODULE)) return;
  if (today(now).hour < config.birthdayHour) return;
  const channel = guild.channels.cache.get(config.birthdayChannel);
  const blocked = `birthdays:${guild.id}`;
  const title = 'Anniversaires non annoncés';
  if (!channel && guild.available) {
    await reportBlocked(guild, blocked, {
      title,
      reason: "Leur salon n'existe plus. Choisis-en un autre avec `/birthdays settings`.",
    });
  }
  if (!channel?.isSendable()) return;

  const due = await getDue(guild.id, now, MAX_PER_MESSAGE);
  if (due.length === 0) return;
  const members = await guild.members.fetch({ user: due });
  // Partis pendant que le bot était arrêté.
  for (const userId of due) if (!members.has(userId)) await forgetBirthday(guild.id, userId, now);
  if (members.size === 0) return;

  const role = config.birthdayRole ? guild.roles.cache.get(config.birthdayRole) : undefined;
  const problem = role ? roleProblem(role) : null;
  const blockedRole = `birthday-role:${guild.id}`;
  if (problem) {
    await reportBlocked(guild, blockedRole, {
      title: "Rôle d'anniversaire non donné",
      reason: `${problem}\nPour choisir un autre rôle : \`/birthdays role\`.`,
    });
  } else if (role) clearBlocked(blockedRole);
  const giveRole = role && !problem;
  const getsRole = (userId: string) => giveRole && !members.get(userId)?.roles.cache.has(role.id);

  const claimed = await discordTransaction(async (tx) => {
    const userIds = await claimDue(tx, guild.id, [...members.keys()], now);
    if (userIds.length === 0) return userIds;
    // Le retrait est prévu avant de donner le rôle : un arrêt du bot ne le laisse pas pour toujours.
    for (const userId of userIds.filter(getsRole)) {
      if (!role) continue;
      await scheduleTask(
        roleEndTask,
        {
          key: `${guild.id}:${userId}`,
          runAt: nextMidnight(now),
          payload: { userId, roleId: role.id },
          guildId: guild.id,
        },
        tx,
      );
    }
    await channel.send({
      content: fillMessage(config.birthdayMessage, guild, userIds),
      allowedMentions: { users: userIds },
    });
    return userIds;
  }).catch(async (error: unknown) => {
    if (isForbidden(error)) {
      const reason = sendProblem(channel) ?? `Discord refuse que j'écrive dans ${channel}.`;
      await reportBlocked(guild, blocked, {
        title,
        reason: `${reason}\nJe réessaie toute la journée : corrige-le aujourd'hui pour ne pas manquer les fêtes du jour.`,
      });
    }
    throw error;
  });
  clearBlocked(blocked);

  for (const userId of claimed.filter(getsRole)) {
    if (!role) continue;
    try {
      await members.get(userId)?.roles.add(role, 'Anniversaire');
    } catch (error) {
      logger.warn({ err: error, guildId: guild.id }, "Rôle d'anniversaire non donné");
    }
  }
}

export async function celebrateEverywhere(client: Client<true>, now = new Date()): Promise<void> {
  await purgeForgotten(now);
  for (const guild of client.guilds.cache.values()) {
    if (!guild.available) continue;
    try {
      await celebrate(guild, now);
    } catch (error) {
      // Un serveur en échec ne doit pas priver les autres. Le prochain passage réessaiera.
      logger.error({ err: error, guildId: guild.id }, 'Anniversaires non annoncés');
    }
  }
}
