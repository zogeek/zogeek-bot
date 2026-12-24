import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  OverwriteType,
  SlashCommandBuilder,
  escapeMarkdown,
  type ChatInputCommandInteraction,
  type GuildMember,
  type SlashCommandUserOption,
  type VoiceChannel,
} from 'discord.js';

import { UserError } from '../../../core/errors';
import type { Command } from '../../../core/module';
import { BurstLimiter } from '../../../core/rate-limiter';
import { Colors } from '../../../lib/colors';
import { MINUTE_MS } from '../../../lib/duration';
import { formatDuration, noMaskedLinks } from '../../../lib/format';
import { mentionAndName, requireMember } from '../../../lib/members';
import { sendLog } from '../../logs/log.service';
import {
  MEMBER_ACCESS,
  STAFF,
  grantable,
  lockedOverwrites,
  readOverwrites,
  staffRoles,
  unlockedOverwrites,
} from '../voice.permissions';
import { explain } from '../voice.channel';
import { claimVoice, getOwnedVoice } from '../voice.service';

type Interaction = ChatInputCommandInteraction<'cached'>;

/** Limite de Discord. Au-delà, la demande resterait bloquée jusqu'à 10 minutes. */
const renames = new BurstLimiter(2, 10 * MINUTE_MS);

const userOption = (option: SlashCommandUserOption) =>
  option.setName('user').setDescription('Le membre à inviter ou à exclure').setRequired(true);

const giveAccess = (channel: VoiceChannel, userId: string) =>
  channel.permissionOverwrites.edit(
    userId,
    { ViewChannel: true, Connect: true },
    { type: OverwriteType.Member },
  );

async function ownedChannel({ guild, guildId, user }: Interaction) {
  const { channelId, hubId } = await getOwnedVoice(guildId, user.id);
  const channel = guild.channels.cache.get(channelId);
  if (channel?.type !== ChannelType.GuildVoice)
    throw new UserError(
      "Ton salon n'existe plus. Rejoins le salon vocal de création pour en avoir un autre.",
    );
  const hub = guild.channels.cache.get(hubId);
  return { channel, hub: hub?.type === ChannelType.GuildVoice ? hub : null };
}

function getTarget(interaction: Interaction): GuildMember {
  const target = requireMember(interaction.options.getMember('user'));
  if (target.id === interaction.user.id) throw new UserError('Choisis un autre membre que toi.');
  if (target.id === interaction.client.user.id) {
    throw new UserError("J'ai besoin de mon accès pour gérer ton salon. Choisis un autre membre.");
  }
  return target;
}

async function rename(interaction: Interaction, channel: VoiceChannel): Promise<string> {
  const name = interaction.options.getString('name', true);
  const waitMs = renames.hit(channel.id);
  if (waitMs > 0) {
    throw new UserError(
      `Discord limite les changements de nom. Réessaie dans **${formatDuration(waitMs)}**.`,
      '⏰',
    );
  }
  const old = channel.name;
  await channel.setName(name, `Demandé par ${interaction.user.tag}`);
  // Le journal d'audit ne montrerait que le bot, sans dire qui a choisi ce nom.
  await sendLog(
    interaction.guild,
    new EmbedBuilder()
      .setColor(Colors.warning)
      .setTitle('🔊 Salon vocal renommé')
      .setDescription(
        `**Par :** ${mentionAndName(interaction.user)}\n${noMaskedLinks(`${escapeMarkdown(old)} → ${escapeMarkdown(name)}`)}`,
      ),
  );
  return `✏️ Ton salon s'appelle maintenant **${escapeMarkdown(name)}**.`;
}

async function allow(
  interaction: Interaction,
  channel: VoiceChannel,
  hub: VoiceChannel | null,
): Promise<string> {
  const target = getTarget(interaction);
  // Sinon un salon réservé à certains rôles pourrait être ouvert à n'importe qui.
  if (!hub?.permissionsFor(target).has(MEMBER_ACCESS)) {
    throw new UserError(
      `${target} n'a pas accès aux salons vocaux temporaires de ce serveur. Demande à l'équipe de lui donner le bon rôle.`,
    );
  }
  await giveAccess(channel, target.id);
  return `✅ ${target} peut entrer dans ${channel}. Préviens ce membre : je ne lui écris pas.`;
}

async function kick(interaction: Interaction, channel: VoiceChannel): Promise<string> {
  const target = getTarget(interaction);
  if (target.permissions.any(STAFF)) {
    throw new UserError(
      "Tu ne peux pas exclure un membre de l'équipe. En cas de problème, parles-en à un administrateur.",
    );
  }
  await channel.permissionOverwrites.edit(
    target.id,
    { Connect: false },
    { type: OverwriteType.Member },
  );
  if (target.voice.channelId === channel.id) {
    await target.voice.disconnect(`Exclu du salon par ${interaction.user.tag}`);
    // La réponse n'est visible que du propriétaire : lui croirait à une coupure de Discord.
    await explain(
      target,
      `👢 ${interaction.user} t'a sorti de son salon vocal. Pour y revenir, demande-lui de t'inviter avec \`/voice allow\`.`,
    );
  }
  return `👢 ${target} ne peut plus entrer dans ${channel}. Pour revenir en arrière : \`/voice allow\`.`;
}

async function claim({ guild, guildId, member, user }: Interaction): Promise<string> {
  const { channel } = member.voice;
  if (channel?.type !== ChannelType.GuildVoice) {
    throw new UserError(
      "Rejoins d'abord le salon vocal que tu veux reprendre, puis relance la commande.",
    );
  }
  const isPresent = (id: string) => guild.voiceStates.cache.get(id)?.channelId === channel.id;
  await claimVoice({ guildId, channelId: channel.id, userId: user.id, isPresent }, () =>
    giveAccess(channel, user.id),
  );
  return `👑 ${channel} est maintenant à toi. Règle-le avec \`/voice\`.`;
}

async function run(interaction: Interaction): Promise<string> {
  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'claim') return claim(interaction);

  const { guild, user } = interaction;
  const { channel, hub } = await ownedChannel(interaction);
  const reason = `Demandé par ${user.tag}`;
  switch (subcommand) {
    case 'rename':
      return rename(interaction, channel);
    case 'limit': {
      const count = interaction.options.getInteger('count', true);
      await channel.setUserLimit(count, reason);
      return count > 0
        ? `👥 Ton salon est limité à **${count}** ${count > 1 ? 'membres' : 'membre'}.`
        : "👥 Ton salon n'a plus de limite.";
    }
    case 'lock':
      await channel.permissionOverwrites.set(
        lockedOverwrites(readOverwrites(channel), guild.id, staffRoles(guild)),
        reason,
      );
      return "🔒 Salon verrouillé. Invite quelqu'un avec `/voice allow`, ou rouvre-le avec `/voice unlock`.";
    case 'unlock':
      // Ses permissions disent à qui rouvrir : sans lui, le salon pourrait s'ouvrir à tous.
      if (!hub)
        throw new UserError(
          "Le salon vocal de création n'existe plus, je ne sais plus à qui ouvrir le tien. Préviens l'équipe, et invite des membres avec `/voice allow`.",
        );
      await channel.permissionOverwrites.set(
        unlockedOverwrites(readOverwrites(channel), readOverwrites(hub), grantable(guild)),
        reason,
      );
      return '🔓 Salon déverrouillé : on peut de nouveau y entrer sans invitation.';
    case 'allow':
      return allow(interaction, channel, hub);
    case 'kick':
      return kick(interaction, channel);
    default:
      throw new Error(`Sous-commande inconnue : ${subcommand}`);
  }
}

export const voice: Command = {
  data: new SlashCommandBuilder()
    .setName('voice')
    .setDescription('Règle ton salon vocal temporaire : nom, places et accès')
    .addSubcommand((sub) =>
      sub
        .setName('rename')
        .setDescription('Change le nom de ton salon')
        .addStringOption((option) =>
          option
            .setName('name')
            .setDescription('Nouveau nom (2 changements par 10 minutes au maximum)')
            .setRequired(true)
            .setMaxLength(100),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('limit')
        .setDescription('Limite le nombre de places de ton salon')
        .addIntegerOption((option) =>
          option
            .setName('count')
            .setDescription('Nombre de places (0 pour enlever la limite)')
            .setRequired(true)
            .setMinValue(0)
            .setMaxValue(99),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('lock').setDescription("Ferme ton salon à ceux que tu n'as pas invités"),
    )
    .addSubcommand((sub) =>
      sub.setName('unlock').setDescription('Rouvre ton salon à tous ceux qui y avaient accès'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('allow')
        .setDescription('Laisse entrer un membre, même si le salon est verrouillé')
        .addUserOption(userOption),
    )
    .addSubcommand((sub) =>
      sub
        .setName('kick')
        .setDescription("Sort un membre et l'empêche de revenir")
        .addUserOption(userOption),
    )
    .addSubcommand((sub) =>
      sub.setName('claim').setDescription('Reprend le salon que son propriétaire a quitté'),
    ),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply(await run(interaction));
  },
};
