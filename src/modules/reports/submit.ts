import {
  PermissionFlagsBits,
  roleMention,
  type APIEmbed,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildBasedChannel,
  type ModalSubmitInteraction,
  type SendableChannels,
  type User,
} from 'discord.js';

import { UserError } from '../../core/errors';
import { getGuildSettings } from '../../core/guild-settings';
import { sendProblem } from '../../lib/channels';
import { keepDraft } from '../../lib/draft';
import { isPublic } from '../logs/log.service';
import { countWarnings } from '../moderation/warn.service';
import { refreshReport, reportMessage } from './report.message';
import { addReport, getDetails } from './report.service';

/** Ce qui empêche ce salon de recevoir les signalements, ou `null`. */
export async function reportsProblem(channel: GuildBasedChannel): Promise<string | null> {
  if (await isPublic(channel)) {
    return "Ce salon est visible par tous, et montrerait qui a signalé qui. Choisis un salon réservé à l'équipe.";
  }
  return sendProblem(channel, [
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory,
  ]);
}

/** Refuse un signalement impossible. À appeler aussi avant de faire remplir un formulaire. */
export async function assertCanReport(
  guild: Guild,
  reporterId: string,
  target: Pick<User, 'id' | 'bot'>,
): Promise<GuildBasedChannel & SendableChannels> {
  const { config } = await getGuildSettings(guild.id);
  if (!config.reportsChannel) {
    throw new UserError(
      "Les signalements ne sont pas ouverts sur ce serveur. L'équipe peut choisir leur salon avec `/reports settings`.",
    );
  }
  if (target.id === reporterId) {
    throw new UserError('Tu ne peux pas te signaler toi-même. Choisis un autre membre.');
  }
  if (target.bot) {
    throw new UserError("Un bot ne se signale pas ici. Écris directement à l'équipe.");
  }
  const channel = guild.channels.cache.get(config.reportsChannel);
  if (!channel?.isSendable() || (await reportsProblem(channel))) {
    throw new UserError(
      "Je ne peux pas transmettre ton signalement : leur salon est mal réglé. Écris directement à l'équipe, qui verra le problème avec `/reports view`.",
    );
  }
  return channel;
}

export interface Submission {
  target: Pick<User, 'id' | 'bot'>;
  reason: string | null;
  message?: { id: string; channelId: string; quote: APIEmbed };
}

/** Transmet le signalement à l'équipe. À appeler après un `deferReply` privé. */
export async function submitReport(
  interaction: ChatInputCommandInteraction<'cached'> | ModalSubmitInteraction<'cached'>,
  { target, reason, message }: Submission,
): Promise<void> {
  const { guild, guildId, user } = interaction;
  const run = async () => {
    const channel = await assertCanReport(guild, user.id, target);
    const { config } = await getGuildSettings(guildId);
    const role = config.reportsRole;
    const quote = message?.quote;
    // Avant la transaction, qui n'a pas à prendre une seconde connexion.
    const warnings = await countWarnings(guildId, target.id);
    const { report, joined } = await addReport(
      {
        guildId,
        channelId: channel.id,
        reporterId: user.id,
        targetId: target.id,
        reason,
        message: message && { id: message.id, channelId: message.channelId },
      },
      async (id, tx) => {
        const details = await getDetails(id, tx);
        if (!details) throw new Error('Signalement introuvable');
        return channel.send({
          ...reportMessage(details, warnings, quote),
          ...(role && { content: roleMention(role), allowedMentions: { roles: [role] } }),
        });
      },
    );
    if (joined) await refreshReport(guild, report.id, { channel, quote });
    await interaction.editReply(
      `🚩 Merci, l'équipe a reçu ton signalement n°${report.number}. Le membre signalé n'est pas prévenu.\nTu recevras la réponse en message privé, si les tiens sont ouverts.`,
    );
  };
  // Un texte vide ne peut pas être rendu.
  await (reason ? keepDraft(interaction, reason, run) : run());
}
