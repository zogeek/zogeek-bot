import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type SlashCommandStringOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { cancelTask, scheduleTask } from '../../../core/scheduler';
import { DISCORD_TRANSACTION, prisma } from '../../../database/client';
import { assertCanSend } from '../../../lib/channels';
import { isGone } from '../../../lib/discord-errors';
import { DAY_MS, MINUTE_MS, readDuration } from '../../../lib/duration';
import { eligibility, endTask } from '../end.task';
import { giveawayMessage, mentions } from '../giveaway.message';
import { getGiveaway, getGiveaways, rerollGiveaway } from '../giveaway.service';

const giveawayOption = (option: SlashCommandStringOption) =>
  option
    .setName('giveaway')
    .setDescription('Le giveaway concerné')
    .setRequired(true)
    .setAutocomplete(true);

export const giveaway: Command = {
  data: new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Organise des giveaways')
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
            .setDescription('Exemples : 30m, 12h, 7j')
            .setRequired(true)
            .setMaxLength(30),
        )
        .addIntegerOption((option) =>
          option.setName('winners').setDescription('1 par défaut').setMinValue(1).setMaxValue(20),
        )
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle requis pour participer'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('end')
        .setDescription('Termine un giveaway maintenant')
        .addStringOption(giveawayOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reroll')
        .setDescription('Tire de nouveaux gagnants')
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
      if (!channel) throw new UserError('Lance cette commande dans un salon.');
      assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
      const duration = readDuration(options.getString('duration', true), MINUTE_MS, 60 * DAY_MS);
      const role = options.getRole('role');
      const endsAt = new Date(Date.now() + duration);

      // Si l'envoi échoue, ni le giveaway ni sa fin ne sont enregistrés.
      await prisma.$transaction(async (tx) => {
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
        const message = await channel.send(giveawayMessage(created, 0));
        await tx.giveaway.update({ where: { id: created.id }, data: { messageId: message.id } });
      }, DISCORD_TRANSACTION);
      await interaction.editReply('✅ Giveaway lancé !');
      return;
    }

    const current = await getGiveaway(guildId, options.getString('giveaway', true));
    if (subcommand === 'reroll') {
      const winners = await rerollGiveaway(current, eligibility(guild, current));
      const target = guild.channels.cache.get(current.channelId);
      if (target?.isSendable()) {
        await target.send({
          content: `🎲 Nouveau tirage pour **${current.prize}** : bravo ${mentions(winners)} !`,
          allowedMentions: { users: winners },
        });
      }
      await interaction.editReply(`✅ Nouveaux gagnants : ${mentions(winners)}.`);
      return;
    }

    // Se fier au résultat, pas à la date : si la fin programmée a été abandonnée après une
    // longue panne, `end` la relance et `cancel` reste possible.
    if (subcommand === 'end') {
      if (current.announcedAt) throw new UserError('Ce giveaway est déjà terminé.');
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
      if (count === 0) throw new UserError('Ce giveaway est déjà terminé.');
    });
    const target = guild.channels.cache.get(current.channelId);
    if (current.messageId && target?.isTextBased()) {
      await target.messages.delete(current.messageId).catch((error: unknown) => {
        if (!isGone(error)) throw error;
      });
    }
    await interaction.editReply('✅ Giveaway annulé.');
  },

  async autocomplete(interaction) {
    const subcommand = interaction.options.getSubcommand();
    const search = interaction.options.getFocused().toLowerCase();
    const giveaways = await getGiveaways(interaction.guildId, 100);
    await interaction.respond(
      giveaways
        .filter((row) => {
          if (subcommand === 'reroll') return row.drawnAt !== null;
          return (subcommand === 'end' ? row.announcedAt : row.drawnAt) === null;
        })
        .filter((row) => row.prize.toLowerCase().includes(search))
        .slice(0, 25)
        .map((row) => ({ name: row.prize.slice(0, 100), value: row.id })),
    );
  },
};
