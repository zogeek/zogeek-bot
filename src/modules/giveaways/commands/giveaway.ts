import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TimestampStyles,
  time,
  type Message,
  type SlashCommandStringOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { logger } from '../../../core/logger';
import type { Command } from '../../../core/module';
import { cancelTask, scheduleTask } from '../../../core/scheduler';
import { discordTransaction, prisma } from '../../../database/client';
import type { Giveaway } from '../../../generated/prisma/client';
import { assertCanSend, fetchChannel, sendProblem, wakeThread } from '../../../lib/channels';
import { isGone } from '../../../lib/discord-errors';
import { DAY_MS, MINUTE_MS, readDuration } from '../../../lib/duration';
import { formatDateTime, formatDelay, truncate } from '../../../lib/format';
import { matches } from '../../../lib/search';
import { eligibility, endTask } from '../end.task';
import { giveawayMessage, mentions, refreshGiveaway, resultMessage } from '../giveaway.message';
import { getGiveaway, getGiveaways, isRunning, rerollGiveaway } from '../giveaway.service';

const ALREADY_ENDED =
  'Ce giveaway est déjà terminé. Pour changer les gagnants : `/giveaway reroll`.';

const giveawayOption = (option: SlashCommandStringOption) =>
  option
    .setName('giveaway')
    .setDescription('Le giveaway, à choisir dans la liste')
    .setRequired(true)
    .setAutocomplete(true);

/** Distingue deux giveaways qui offrent la même chose. */
const endLabel = (row: Giveaway) =>
  isRunning(row) ? `fin ${formatDelay(row.endsAt)}` : `terminé le ${formatDateTime(row.endsAt)}`;

export const giveaway: Command = {
  data: new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Organise des tirages au sort')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Lance un giveaway dans ce salon')
        .addStringOption((option) =>
          option
            .setName('prize')
            .setDescription('Ce qui est à gagner')
            .setRequired(true)
            .setMaxLength(200),
        )
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('Durée du giveaway. Exemples : 30m, 12h, 7j (60 jours au maximum)')
            .setRequired(true)
            .setMaxLength(30),
        )
        .addIntegerOption((option) =>
          option
            .setName('winners')
            .setDescription('Nombre de gagnants (1 par défaut)')
            .setMinValue(1)
            .setMaxValue(20),
        )
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle requis pour participer (aucun par défaut)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('end')
        .setDescription('Termine un giveaway maintenant et tire les gagnants')
        .addStringOption(giveawayOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reroll')
        .setDescription("Remplace les gagnants d'un giveaway terminé")
        .addStringOption(giveawayOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('cancel')
        .setDescription('Annule un giveaway en cours, sans gagnant')
        .addStringOption(giveawayOption),
    ),

  async execute(interaction) {
    const { guild, guildId, channel, options, user } = interaction;
    const subcommand = options.getSubcommand();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (subcommand === 'create') {
      if (!channel) throw new UserError('Lance cette commande dans un salon de texte.');
      assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
      const duration = readDuration(options.getString('duration', true), MINUTE_MS, 60 * DAY_MS);
      const role = options.getRole('role');
      const endsAt = new Date(Date.now() + duration);

      // Si l'envoi échoue, ni le giveaway ni sa fin ne sont enregistrés.
      let message: Message | undefined;
      await discordTransaction(async (tx) => {
        const created = await tx.giveaway.create({
          data: {
            guildId,
            channelId: channel.id,
            hostId: user.id,
            prize: options.getString('prize', true),
            winnerCount: options.getInteger('winners') ?? 1,
            requiredRole: role && role.id !== guildId ? role.id : null,
            endsAt,
          },
        });
        await scheduleTask(
          endTask,
          { key: created.id, runAt: endsAt, payload: { giveawayId: created.id }, guildId },
          tx,
        );
        message = await channel.send(giveawayMessage(created, 0));
        await tx.giveaway.update({ where: { id: created.id }, data: { messageId: message.id } });
      }).catch(async (error: unknown) => {
        // Ne pas laisser un message dont le bouton ne marcherait pas.
        await message?.delete().catch((deleteError: unknown) => {
          logger.warn({ err: deleteError, guildId }, 'Message de giveaway orphelin');
        });
        throw error;
      });
      await interaction.editReply(
        `✅ Giveaway lancé ! Fin ${time(endsAt, TimestampStyles.RelativeTime)}. Pour l'arrêter avant : \`/giveaway end\` ou \`/giveaway cancel\`.`,
      );
      return;
    }

    const current = await getGiveaway(guildId, options.getString('giveaway', true));
    if (subcommand === 'reroll') {
      const winners = await rerollGiveaway(current, eligibility(guild, current));
      const target = await fetchChannel(guild, current.channelId);
      // Les gagnants sont déjà remplacés : si l'annonce est impossible, les donner ici.
      if (!target?.isSendable() || sendProblem(target)) {
        await interaction.editReply(
          `✅ Nouveaux gagnants : ${mentions(winners)}.\n⚠️ Je ne peux plus écrire dans le salon du giveaway : préviens-les toi-même.`,
        );
        return;
      }
      await target.send(resultMessage({ ...current, winnerIds: winners }, { reroll: true }));
      // Son message affiche encore les anciens gagnants. L'envoi a rouvert un fil archivé.
      const { messageId } = current;
      if (messageId) {
        await refreshGiveaway(current.id, (message) =>
          target.messages.edit(messageId, message),
        ).catch((error: unknown) => {
          // Déjà annoncé : une erreur ici ferait relancer un tirage pour rien.
          logger.warn({ err: error, giveawayId: current.id }, 'Message de giveaway non mis à jour');
        });
      }
      await interaction.editReply(`✅ Nouveau tirage annoncé : ${mentions(winners)}.`);
      return;
    }

    // Se fier au résultat, pas à la date : si la fin programmée a été abandonnée après une
    // longue panne, `end` la relance et `cancel` reste possible.
    if (subcommand === 'end') {
      if (current.announcedAt) throw new UserError(ALREADY_ENDED);
      await prisma.$transaction(async (tx) => {
        const endsAt = new Date();
        await tx.giveaway.update({ where: { id: current.id }, data: { endsAt } });
        await scheduleTask(
          endTask,
          { key: current.id, runAt: endsAt, payload: { giveawayId: current.id }, guildId },
          tx,
        );
      });
      await interaction.editReply('✅ Tirage en cours, le résultat arrive dans quelques secondes.');
      return;
    }

    await prisma.$transaction(async (tx) => {
      await cancelTask(endTask, current.id, tx);
      const { count } = await tx.giveaway.deleteMany({ where: { id: current.id, drawnAt: null } });
      if (count === 0) throw new UserError(ALREADY_ENDED);
    });
    const target = await fetchChannel(guild, current.channelId);
    if (current.messageId && target?.isTextBased()) {
      try {
        await wakeThread(target);
        await target.messages.delete(current.messageId);
      } catch (error) {
        if (!isGone(error)) throw error;
      }
    }
    await interaction.editReply('✅ Giveaway annulé, sans gagnant. Son message est supprimé.');
  },

  async autocomplete(interaction) {
    const subcommand = interaction.options.getSubcommand();
    const search = interaction.options.getFocused();
    const giveaways = await getGiveaways(interaction.guildId, 100);
    await interaction.respond(
      giveaways
        .filter((row) => {
          if (subcommand === 'reroll') return row.drawnAt !== null;
          return (subcommand === 'end' ? row.announcedAt : row.drawnAt) === null;
        })
        .filter((row) => matches(row.prize, search))
        .slice(0, 25)
        .map((row) => ({ name: `${truncate(row.prize, 60)} · ${endLabel(row)}`, value: row.id })),
    );
  },
};
