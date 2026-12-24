import { EmbedBuilder, GatewayIntentBits, Partials, TimestampStyles, time } from 'discord.js';

import { defineEvent, type BotModule } from '../../core/module';
import { Colors } from '../../lib/colors';
import { nameOf } from '../../lib/members';
import { describeEntry } from './audit-entry';
import { describeDeletedMessage } from './deleted-message';
import { LOGS_MODULE, auditWouldExpose, getLogChannel, sendLog, wouldExpose } from './log.service';

export const logsModule: BotModule = {
  name: LOGS_MODULE,
  label: 'Journal',
  emoji: '📜',
  description: 'Note dans un salon les sanctions, les départs et les messages supprimés',
  // GuildModeration : journal d'audit. MessageContent : texte des messages supprimés.
  intents: [
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  // Sinon discord.js tait le départ d'un membre absent du cache (après un redémarrage).
  partials: [Partials.GuildMember],
  events: [
    defineEvent({
      // Discord ne l'envoie que si le bot a la permission « Voir les logs du serveur ».
      event: 'guildAuditLogEntryCreate',
      async execute(entry, guild) {
        const hidden = await auditWouldExpose(guild, entry);
        const embed = describeEntry(entry, guild.client.user.id, hidden);
        if (embed) await sendLog(guild, embed);
      },
    }),
    defineEvent({
      event: 'guildMemberAdd',
      async execute(member) {
        await sendLog(
          member.guild,
          new EmbedBuilder()
            .setColor(Colors.success)
            .setTitle('📥 Arrivée')
            .setDescription(
              `${member} · ${nameOf(member.user)} (\`${member.id}\`)\nCompte créé ${time(member.user.createdAt, TimestampStyles.RelativeTime)}`,
            ),
        );
      },
    }),
    defineEvent({
      event: 'guildMemberRemove',
      async execute(member) {
        await sendLog(
          member.guild,
          new EmbedBuilder()
            .setColor(Colors.danger)
            .setTitle('📤 Départ')
            // Après un départ, Discord affiche souvent un numéro à la place de la mention.
            .setDescription(`${member} · ${nameOf(member.user)} (\`${member.id}\`)`),
        );
      },
    }),
    defineEvent({
      event: 'messageDelete',
      async execute(message) {
        // Un message trop ancien n'est pas en mémoire : son auteur est inconnu.
        if (!message.inGuild() || message.partial || message.author.bot) return;
        const journal = await getLogChannel(message.guild);
        if (!journal) return;
        const hidden = await wouldExpose(message.channel, journal);
        await sendLog(message.guild, describeDeletedMessage(message, hidden));
      },
    }),
  ],
};
