import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  channelMention,
  type ChatInputCommandInteraction,
  type SlashCommandChannelOption,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { noMaskedLinks, plural, truncate } from '../../../lib/format';
import { problemFields, settingsMessage } from '../../../lib/settings';
import { STICKY_CHANNELS, assertMayEdit, assertStickyChannel, stickyForm } from '../form';
import { deleteMessage, forgetLost, stickyProblem } from '../publish';
import { MAX_STICKIES, getSticky, listStickies, removeSticky } from '../sticky.service';

type Interaction = ChatInputCommandInteraction<'cached'>;

const channelOption = (option: SlashCommandChannelOption) =>
  option
    .setName('channel')
    .setDescription('Le salon concerné, celui-ci par défaut')
    .addChannelTypes(...STICKY_CHANNELS);

/** Salon choisi, ou celui où la commande est lancée, si le membre peut y gérer les messages. */
function chosenChannel({ options, channel, member }: Interaction) {
  const chosen = options.getChannel('channel') ?? channel;
  assertStickyChannel(chosen);
  assertMayEdit(member, chosen);
  return chosen;
}

async function set(interaction: Interaction): Promise<void> {
  const channel = chosenChannel(interaction);
  // Avant d'écrire le texte, pas après.
  const problem = stickyProblem(channel);
  if (problem) throw new UserError(problem);
  await interaction.showModal(stickyForm(channel.id, await getSticky(channel.id)));
}

async function remove(interaction: Interaction): Promise<void> {
  const channel = chosenChannel(interaction);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const deleted = await removeSticky(interaction.guildId, channel.id, (messageId) =>
    deleteMessage(channel, messageId),
  );
  await interaction.editReply(
    deleted
      ? `🗑️ Message collant retiré de ${channel}.`
      : `🗑️ Le message collant de ${channel} ne redescendra plus. Je n'ai plus accès à ce salon : supprime son dernier exemplaire à la main.`,
  );
}

async function list(interaction: Interaction): Promise<void> {
  const { guild, guildId, member } = interaction;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await forgetLost(guild);
  const rows = await listStickies(guildId);
  const problems: string[] = [];
  // Le texte d'un salon privé ne doit pas être lu par ceux qui n'y ont pas accès.
  const lines = rows.flatMap(({ channelId, content }) => {
    const channel = guild.channels.cache.get(channelId);
    if (!channel?.permissionsFor(member).has(PermissionFlagsBits.ViewChannel)) return [];
    const text = noMaskedLinks(truncate(content.replace(/\s+/g, ' '), 80));
    const problem = stickyProblem(channel);
    if (problem) problems.push(problem);
    return [`${problem ? '⚠️' : '•'} ${channelMention(channelId)} · ${text}`];
  });
  const hidden = rows.length - lines.length;
  if (hidden > 0) lines.push(`🔒 ${plural(hidden, 'autre')} dans des salons que tu ne vois pas.`);
  await interaction.editReply(
    settingsMessage('📍 Messages collants', problemFields('⚠️ Ne redescendent plus', problems), {
      description: lines.join('\n') || 'Aucun pour le moment. Ajoutes-en un avec `/sticky set`.',
      footer: `${rows.length}/${MAX_STICKIES}`,
    }),
  );
}

export const sticky: Command = {
  data: new SlashCommandBuilder()
    .setName('sticky')
    .setDescription("Garde un message en bas d'un salon, pour rappeler ses règles")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Ouvre un formulaire pour écrire ou modifier le message')
        .addChannelOption(channelOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Retire le message du salon')
        .addChannelOption(channelOption),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Affiche les messages collants du serveur'),
    ),

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'set') await set(interaction);
    else if (subcommand === 'remove') await remove(interaction);
    else await list(interaction);
  },
};
