import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  channelMention,
  inlineCode,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../../core/guild-settings';
import type { Command } from '../../../core/module';
import { DEFAULT_NAME, isMuted } from '../voice.channel';
import { hubProblem } from '../voice.permissions';
import { isTempVoice } from '../voice.service';

export const voicehub: Command = {
  data: new SlashCommandBuilder()
    .setName('voicehub')
    .setDescription('Règle les salons vocaux temporaires')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Choisit le salon à rejoindre pour créer le sien')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Ses permissions et sa catégorie servent aux salons créés')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildVoice),
        )
        .addStringOption((option) =>
          option
            .setName('name')
            .setDescription('Nom des salons créés. {pseudo} : nom du membre')
            .setMaxLength(60),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('disable').setDescription('Arrête la création de salons vocaux'),
    )
    .addSubcommand((sub) => sub.setName('view').setDescription('Affiche les réglages actuels')),

  async execute(interaction) {
    const { guildId, options } = interaction;
    const subcommand = options.getSubcommand();
    let warning = '';

    if (subcommand === 'set') {
      const hub = options.getChannel('channel', true, [ChannelType.GuildVoice]);
      const name = options.getString('name');
      const problem = hubProblem(hub);
      if (problem) throw new UserError(problem);
      if (await isTempVoice(hub.id)) {
        throw new UserError('Ce salon est temporaire. Choisis un salon permanent.');
      }
      await updateGuildConfig(guildId, { voiceHub: hub.id, ...(name && { voiceName: name }) });
      if (isMuted(hub)) {
        warning = `\n⚠️ @everyone ne peut pas parler dans ${hub}, donc pas non plus dans les salons créés.`;
      }
    } else if (subcommand === 'disable') {
      await updateGuildConfig(guildId, { voiceHub: null });
    }

    const { config } = await getGuildSettings(guildId);
    await interaction.reply({
      content: [
        '🔊 **Salons vocaux temporaires**',
        `Salon à rejoindre : ${config.voiceHub ? channelMention(config.voiceHub) : 'aucun, fonction arrêtée'}`,
        `Nom des salons : ${inlineCode(config.voiceName ?? DEFAULT_NAME)}${warning}`,
      ].join('\n'),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  },
};
