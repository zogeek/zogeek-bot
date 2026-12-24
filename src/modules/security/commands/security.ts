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
import { formatDuration, plural } from '../../../lib/format';
import { missingPermissions } from '../../../lib/permissions';
import { assertAssignableRole } from '../../../lib/roles';
import { settingsMessage } from '../../../lib/settings';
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
            .setDescription('Ce que Discord doit bloquer')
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
            .setDescription(
              'Mots séparés par des virgules (* accepté). Laisse vide pour tout retirer',
            )
            .setMaxLength(4000),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('antiraid')
        .setDescription('Expulse les nouveaux membres quand ils arrivent en masse')
        .addIntegerOption((option) =>
          option
            .setName('joins')
            .setDescription("Nombre d'arrivées qui déclenche l'alerte (0 pour désactiver)")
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
      sub
        .setName('calm')
        .setDescription('Lève une alerte anti-raid, par exemple après une fausse alerte'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('account-age')
        .setDescription('Expulse les comptes Discord trop récents')
        .addIntegerOption((option) =>
          option
            .setName('days')
            .setDescription('Âge minimum du compte en jours (0 pour désactiver)')
            .setRequired(true)
            .setMinValue(0)
            .setMaxValue(90),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('verification')
        .setDescription('Envoie dans ce salon un bouton qui donne le rôle de membre vérifié')
        .addRoleOption((option) =>
          option.setName('role').setDescription('Rôle à donner').setRequired(true),
        ),
    ),
  botPermissions: [PermissionFlagsBits.ManageGuild],

  async execute(interaction) {
    const { guild, guildId, options, member, channel } = interaction;
    const me = guild.members.me;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let done: string | undefined;
    switch (options.getSubcommand()) {
      case 'filter': {
        const filter = options.getString('name', true) as FilterName;
        const enabled = options.getBoolean('enabled', true);
        await setFilter(guild, filter, enabled);
        done = `✅ Filtre **${FILTERS[filter].label}** ${enabled ? 'activé' : 'désactivé'}.`;
        break;
      }
      case 'words': {
        const words = parseWords(options.getString('list') ?? '');
        await setForbiddenWords(guild, words);
        done =
          words.length > 0
            ? `✅ Liste remplacée : ${plural(words.length, 'mot interdit', 'mots interdits')}.`
            : '✅ Liste vidée : plus aucun mot interdit.';
        break;
      }
      case 'antiraid': {
        const raidJoins = options.getInteger('joins', true);
        if (raidJoins === 1)
          throw new UserError(
            'Il faut au moins 2 arrivées pour détecter un raid. Je te conseille `10`, ou `0` pour désactiver.',
          );
        if (raidJoins > 0) assertCanKick(me?.permissions.has(PermissionFlagsBits.KickMembers));
        await updateGuildConfig(guildId, {
          raidJoins,
          raidSeconds: options.getInteger('seconds') ?? 10,
        });
        raidDetector.reset(guildId);
        done = raidJoins > 0 ? '✅ Anti-raid activé.' : '✅ Anti-raid désactivé.';
        break;
      }
      case 'calm':
        raidDetector.reset(guildId);
        done = '✅ Alerte levée : les nouveaux membres peuvent de nouveau entrer.';
        break;
      case 'account-age': {
        const minAccountAgeDays = options.getInteger('days', true);
        if (minAccountAgeDays > 0) {
          assertCanKick(me?.permissions.has(PermissionFlagsBits.KickMembers));
        }
        await updateGuildConfig(guildId, { minAccountAgeDays });
        done =
          minAccountAgeDays > 0
            ? `✅ Les comptes de moins de ${plural(minAccountAgeDays, 'jour')} seront expulsés à leur arrivée.`
            : "✅ L'âge des comptes n'est plus vérifié.";
        break;
      }
      case 'verification': {
        const role = options.getRole('role', true);
        assertAssignableRole(member, role);
        if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
          throw new UserError(missingPermissions(['ManageRoles'], 'serveur'));
        }
        if (!channel) throw new UserError('Lance cette commande dans un salon de texte.');
        assertCanSend(channel, [PermissionFlagsBits.EmbedLinks]);
        await updateGuildConfig(guildId, { verifiedRole: role.id });
        await channel.send({
          embeds: [
            new EmbedBuilder()
              .setColor(Colors.success)
              .setTitle('✅ Vérification')
              .setDescription('Bienvenue ! Clique sur le bouton pour accéder au serveur.'),
          ],
          components: [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setCustomId(customId('security', 'verify'))
                .setLabel('Me vérifier')
                .setEmoji('✅')
                .setStyle(ButtonStyle.Success),
            ),
          ],
        });
        done = `✅ Panneau envoyé. Son bouton donne ${role}.`;
        break;
      }
    }

    const { config } = await getGuildSettings(guildId);
    const filters = await activeFilters(guild);
    await interaction.editReply(
      settingsMessage(
        '🔐 Protections du serveur',
        [
          {
            name: '🧹 Filtres',
            value: filters.join(', ') || 'Aucun. Active le premier avec `/security filter`.',
          },
          {
            name: '🚨 Anti-raid',
            value:
              config.raidJoins > 0
                ? `Dès ${config.raidJoins} arrivées en ${formatDuration(config.raidSeconds * 1000)}`
                : 'Désactivé',
            inline: true,
          },
          {
            name: '📅 Âge minimum du compte',
            value:
              config.minAccountAgeDays > 0 ? plural(config.minAccountAgeDays, 'jour') : 'Désactivé',
            inline: true,
          },
          {
            name: '✅ Rôle vérifié',
            value: config.verifiedRole ? roleMention(config.verifiedRole) : 'Aucun',
            inline: true,
          },
        ],
        { done },
      ),
    );
  },
};

function assertCanKick(allowed: boolean | undefined): void {
  if (!allowed) throw new UserError(missingPermissions(['KickMembers'], 'serveur'));
}
