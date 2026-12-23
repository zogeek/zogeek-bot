import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  roleMention,
} from 'discord.js';

import { customId } from '../../../core/custom-id';
import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { assertCanSend } from '../../../lib/channels';
import { Colors } from '../../../lib/colors';
import { assertAssignableRole } from '../../../lib/roles';
import {
  FILTERS,
  activeFilters,
  parseWords,
  setFilter,
  setForbiddenWords,
  type FilterName,
} from '../automod';
import { raidDetector } from '../join-guard';

export const security: Command = {
  data: new SlashCommandBuilder()
    .setName('security')
    .setDescription('Protège le serveur contre le spam et les raids')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub.setName('view').setDescription('Affiche les protections actives'))
    .addSubcommand((sub) =>
      sub
        .setName('filter')
        .setDescription("Active ou désactive un filtre de l'AutoMod de Discord")
        .addStringOption((option) =>
          option
            .setName('name')
            .setDescription('Le filtre')
            .setRequired(true)
            .addChoices(
              Object.entries(FILTERS).map(([value, { label }]) => ({ name: label, value })),
            ),
        )
        .addBooleanOption((option) =>
          option.setName('enabled').setDescription('Activer le filtre ?').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('words')
        .setDescription('Remplace la liste des mots interdits')
        .addStringOption((option) =>
          option
            .setName('list')
            .setDescription('Séparés par des virgules, * accepté. Laisse vide pour tout retirer')
            .setMaxLength(4000),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('antiraid')
        .setDescription('Expulse les vagues de nouveaux membres')
        .addIntegerOption((option) =>
          option
            .setName('joins')
            .setDescription("Nombre d'arrivées qui déclenche l'alerte, 0 pour désactiver")
            .setRequired(true)
            .setMinValue(0)
            .setMaxValue(100),
        )
        .addIntegerOption((option) =>
          option
            .setName('seconds')
            .setDescription('Sur combien de secondes (10 par défaut)')
            .setMinValue(2)
            .setMaxValue(300),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('calm').setDescription('Arrête une alerte anti-raid en cours'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('account-age')
        .setDescription('Expulse les comptes Discord trop récents')
        .addIntegerOption((option) =>
          option
            .setName('days')
            .setDescription('Âge minimum du compte, 0 pour désactiver')
            .setRequired(true)
            .setMinValue(0)
            .setMaxValue(90),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('verification')
        .setDescription('Envoie ici un bouton qui donne le rôle de membre vérifié')
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle à donner').setRequired(true),
        ),
    ),
  botPermissions: [PermissionFlagsBits.ManageGuild],

  async execute(interaction) {
    const { guild, guildId, options, member, channel } = interaction;
    const me = guild.members.me;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    switch (options.getSubcommand()) {
      case 'filter':
        await setFilter(
          guild,
          options.getString('name', true) as FilterName,
          options.getBoolean('enabled', true),
        );
        break;
      case 'words':
        await setForbiddenWords(guild, parseWords(options.getString('list') ?? ''));
        break;
      case 'antiraid': {
        const raidJoins = options.getInteger('joins', true);
        if (raidJoins === 1) throw new UserError('Il faut au moins 2 arrivées pour un raid.');
        if (raidJoins > 0) assertCanKick(me?.permissions.has(PermissionFlagsBits.KickMembers));
        await updateGuildConfig(guildId, {
          raidJoins,
          raidSeconds: options.getInteger('seconds') ?? 10,
        });
        raidDetector.reset(guildId);
        break;
      }
      case 'calm':
        raidDetector.reset(guildId);
        break;
      case 'account-age': {
        const minAccountAgeDays = options.getInteger('days', true);
        if (minAccountAgeDays > 0) {
          assertCanKick(me?.permissions.has(PermissionFlagsBits.KickMembers));
        }
        await updateGuildConfig(guildId, { minAccountAgeDays });
        break;
      }
      case 'verification': {
        const role = options.getRole('role', true);
        assertAssignableRole(member, role);
        if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
          throw new UserError('Il me manque la permission de gérer les rôles.');
        }
        if (!channel) throw new UserError('Lance cette commande dans un salon.');
        assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
        await updateGuildConfig(guildId, { verifiedRole: role.id });
        await channel.send({
          embeds: [
            new EmbedBuilder()
              .setColor(Colors.success)
              .setTitle('✅ Vérification')
              .setDescription('Clique sur le bouton pour accéder au serveur.'),
          ],
          components: [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setCustomId(customId('security', 'verify'))
                .setLabel('Me vérifier')
                .setStyle(ButtonStyle.Success),
            ),
          ],
        });
        break;
      }
    }

    const { config } = await getGuildSettings(guildId);
    const filters = await activeFilters(guild);
    const embed = new EmbedBuilder()
      .setColor(Colors.primary)
      .setTitle('🔐 Protections du serveur')
      .addFields(
        { name: '🧹 Filtres', value: filters.join(', ') || 'Aucun' },
        {
          name: '🚨 Anti-raid',
          value:
            config.raidJoins > 0
              ? `${config.raidJoins} arrivées en ${config.raidSeconds} s`
              : 'Désactivé',
          inline: true,
        },
        {
          name: '📅 Âge minimum du compte',
          value: config.minAccountAgeDays > 0 ? `${config.minAccountAgeDays} jours` : 'Désactivé',
          inline: true,
        },
        {
          name: '✅ Rôle vérifié',
          value: config.verifiedRole ? roleMention(config.verifiedRole) : 'Aucun',
          inline: true,
        },
      );
    await interaction.editReply({ embeds: [embed] });
  },
};

function assertCanKick(allowed: boolean | undefined): void {
  if (!allowed) throw new UserError("Il me manque la permission d'expulser des membres.");
}
