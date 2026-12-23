import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { SlashCommandSubcommandBuilder } from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { TransactionType } from '../../../generated/prisma/client';
import { formatCoins } from '../../../lib/format';
import { MAX_AMOUNT, moveCoins } from '../economy.service';

const withOptions = (sub: SlashCommandSubcommandBuilder) =>
  sub
    .addUserOption((option) =>
      option.setName('utilisateur').setDescription('Le membre concerné').setRequired(true),
    )
    .addIntegerOption((option) =>
      option
        .setName('montant')
        .setDescription('Nombre de coins')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(MAX_AMOUNT),
    );

export const coins: Command = {
  data: new SlashCommandBuilder()
    .setName('coins')
    .setDescription('Ajoute ou retire des coins à un membre')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      withOptions(sub.setName('ajouter').setDescription('Donne des coins à un membre')),
    )
    .addSubcommand((sub) =>
      withOptions(
        sub.setName('retirer').setDescription("Retire des coins du portefeuille d'un membre"),
      ),
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('utilisateur', true);
    const amount = interaction.options.getInteger('montant', true);
    if (target.bot) throw new UserError("Les bots n'ont pas de portefeuille !");
    const add = interaction.options.getSubcommand() === 'ajouter';

    const user = await moveCoins(
      target.id,
      interaction.guildId,
      add ? amount : -amount,
      TransactionType.ADMIN,
      `Par ${interaction.user.id}`,
    ).catch((error: unknown) => {
      // Le message d'origine parle du solde de celui qui lance la commande.
      if (error instanceof UserError) {
        throw new UserError('Le solde de ce membre ne permet pas ce mouvement.');
      }
      throw error;
    });
    await interaction.reply({
      content: `✅ Portefeuille de ${target} : **${formatCoins(user.coins)}**.`,
      flags: MessageFlags.Ephemeral,
    });
  },
};
