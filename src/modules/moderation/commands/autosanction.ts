import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type SlashCommandIntegerOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { SanctionType } from '../../../generated/prisma/client';
import { DAY_MS, MINUTE_MS, readDuration } from '../../../lib/duration';
import { plural } from '../../../lib/format';
import { missingPermissions, permissionNames } from '../../../lib/permissions';
import { settingsMessage } from '../../../lib/settings';
import { AUTO_ACTIONS, describeRule, type AutoAction } from '../auto-sanction';
import { MAX_WARNS, MIN_WARNS, getWarnRules, removeWarnRule, setWarnRule } from '../warn.service';

/** Durées maximales : 28 jours pour Discord, un an comme `/ban`. */
const MAX_DAYS = { [SanctionType.TIMEOUT]: 28, [SanctionType.BAN]: 365 };

const warnsOption = (option: SlashCommandIntegerOption) =>
  option
    .setName('warns')
    .setDescription("Nombre d'avertissements qui déclenche la sanction")
    .setRequired(true)
    .setMinValue(MIN_WARNS)
    .setMaxValue(MAX_WARNS);

function readRuleDuration(action: AutoAction, text: string | null): number | null {
  if (action === SanctionType.KICK) {
    if (text) throw new UserError("Une expulsion n'a pas de durée. Retire l'option `duration`.");
    return null;
  }
  if (text) return readDuration(text, MINUTE_MS, MAX_DAYS[action] * DAY_MS) / 1000;
  if (action === SanctionType.TIMEOUT) {
    throw new UserError(
      "Une exclusion temporaire a besoin d'une durée. Ajoute l'option `duration`, par exemple `1h`.",
    );
  }
  return null;
}

async function run(
  interaction: ChatInputCommandInteraction<'cached'>,
): Promise<string | undefined> {
  const { guild, guildId, member, options } = interaction;
  const subcommand = options.getSubcommand();
  if (subcommand === 'set') {
    const warns = options.getInteger('warns', true);
    const action = options.getString('action', true) as AutoAction;
    const { permission } = AUTO_ACTIONS[action];
    // Sinon, régler un palier permettrait de bannir sans en avoir le droit.
    if (!member.permissions.has(permission)) {
      throw new UserError(
        `Il te faut la permission ${permissionNames([permission])} pour prévoir cette sanction. Demande à un administrateur.`,
      );
    }
    if (!guild.members.me?.permissions.has(permission)) {
      throw new UserError(missingPermissions([permission], 'serveur'));
    }
    const durationSeconds = readRuleDuration(action, options.getString('duration'));
    const rule = { guildId, warns, action, durationSeconds };
    await setWarnRule(rule);
    return `✅ À **${warns} avertissements** : ${describeRule(rule)}.`;
  }
  if (subcommand === 'remove') {
    const warns = options.getInteger('warns', true);
    await removeWarnRule(guildId, warns);
    return `✅ Plus rien n'est prévu à **${warns} avertissements**.`;
  }
  if (subcommand === 'expiry') {
    const warnExpiryDays = options.getInteger('days') ?? 0;
    await updateGuildConfig(guildId, { warnExpiryDays });
    return warnExpiryDays > 0
      ? `✅ Un avertissement ne compte plus après **${plural(warnExpiryDays, 'jour')}**.`
      : '✅ Les avertissements comptent maintenant sans limite de temps.';
  }
  return undefined;
}

export const autosanction: Command = {
  data: new SlashCommandBuilder()
    .setName('autosanction')
    .setDescription('Sanctionne tout seul un membre qui cumule des avertissements')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription("Choisit la sanction donnée à un nombre d'avertissements")
        .addIntegerOption(warnsOption)
        .addStringOption((option) =>
          option
            .setName('action')
            .setDescription('Sanction à appliquer')
            .setRequired(true)
            .addChoices(
              Object.entries(AUTO_ACTIONS).map(([value, { label }]) => ({ name: label, value })),
            ),
        )
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('Exemples : 1h, 7j. Laisse vide pour un bannissement définitif')
            .setMaxLength(30),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription("Retire la sanction prévue à un nombre d'avertissements")
        .addIntegerOption(warnsOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('expiry')
        .setDescription('Choisit au bout de combien de temps un avertissement ne compte plus')
        .addIntegerOption((option) =>
          option
            .setName('days')
            .setDescription('Nombre de jours. Laisse vide pour toujours tout compter')
            .setMinValue(1)
            .setMaxValue(3650),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('Affiche les sanctions automatiques prévues'),
    ),

  async execute(interaction) {
    const done = await run(interaction);
    const rules = await getWarnRules(interaction.guildId);
    const { warnExpiryDays } = (await getGuildSettings(interaction.guildId)).config;
    // Un palier dont la permission a été retirée au bot échouerait le jour venu.
    const me = interaction.guild.members.me;
    const missing = Object.entries(AUTO_ACTIONS)
      .filter(([type]) => rules.some(({ action }) => action === type))
      .map(([, { permission }]) => permission)
      .filter((permission) => me && !me.permissions.has(permission));
    await interaction.reply({
      ...settingsMessage(
        '🤖 Sanctions automatiques',
        [
          ...(missing.length > 0
            ? [{ name: '⚠️ Paliers sans effet', value: missingPermissions(missing, 'serveur') }]
            : []),
          {
            name: '⏳ Avertissements comptés',
            value:
              warnExpiryDays > 0
                ? `Ceux des ${plural(warnExpiryDays, 'dernier jour', 'derniers jours')}`
                : 'Tous, sans limite de temps',
          },
        ],
        {
          done,
          // Dans la description : 19 paliers dépassent la limite d'un champ.
          description:
            '**📈 Paliers**\n' +
            (rules
              .map((rule) => `**${rule.warns} avertissements** · ${describeRule(rule)}`)
              .join('\n') ||
              'Aucun : rien ne se déclenche. Ajoute-en un avec `/autosanction set`.'),
          footer: 'Un avertissement annulé avec /unwarn ne compte plus.',
        },
      ),
      flags: MessageFlags.Ephemeral,
    });
  },
};
