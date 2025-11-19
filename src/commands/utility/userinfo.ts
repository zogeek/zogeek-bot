import { 
  SlashCommandBuilder, 
  ChatInputCommandInteraction, 
  EmbedBuilder,
  GuildMember 
} from 'discord.js';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription('Affiche les informations d\'un utilisateur')
    .addUserOption(option =>
      option
        .setName('utilisateur')
        .setDescription('L\'utilisateur dont voir les informations')
        .setRequired(false)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    // Récupérer l'utilisateur (ou l'utilisateur qui a lancé la commande)
    const targetUser = interaction.options.getUser('utilisateur') || interaction.user;
    const member = interaction.guild?.members.cache.get(targetUser.id) as GuildMember;

    if (!member) {
      await interaction.reply({
        content: '❌ Impossible de trouver cet utilisateur sur ce serveur.',
        ephemeral: true,
      });
      return;
    }

    // Calculer depuis combien de temps sur Discord
    const accountAge = Math.floor((Date.now() - targetUser.createdTimestamp) / (1000 * 60 * 60 * 24));
    
    // Calculer depuis combien de temps sur le serveur
    const joinedAge = member.joinedTimestamp 
      ? Math.floor((Date.now() - member.joinedTimestamp) / (1000 * 60 * 60 * 24))
      : 'Inconnu';

    // Récupérer les rôles (sans @everyone)
    const roles = member.roles.cache
      .filter(role => role.id !== interaction.guildId)
      .sort((a, b) => b.position - a.position)
      .map(role => role.toString())
      .slice(0, 10); // Limiter à 10 rôles

    const rolesDisplay = roles.length > 0 
      ? roles.join(', ') + (member.roles.cache.size > 11 ? ` et ${member.roles.cache.size - 11} autres...` : '')
      : 'Aucun rôle';

    // Déterminer les badges
    const badges = [];
    if (targetUser.bot) badges.push('🤖 Bot');
    if (member.premiumSince) badges.push('💎 Booster');
    if (member.permissions.has('Administrator')) badges.push('👑 Administrateur');
    if (member.permissions.has('ModerateMembers')) badges.push('🛡️ Modérateur');

    // Créer l'embed
    const embed = new EmbedBuilder()
      .setColor(member.displayHexColor || '#5865F2')
      .setTitle(`📋 Informations sur ${targetUser.tag}`)
      .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
      .addFields(
        {
          name: '👤 Utilisateur',
          value: [
            `**Pseudo:** ${targetUser.tag}`,
            `**ID:** \`${targetUser.id}\``,
            `**Mention:** ${targetUser}`,
            `**Badges:** ${badges.length > 0 ? badges.join(' ') : 'Aucun'}`,
          ].join('\n'),
          inline: false,
        },
        {
          name: '📅 Dates',
          value: [
            `**Compte créé:** <t:${Math.floor(targetUser.createdTimestamp / 1000)}:R>`,
            `*Il y a ${accountAge} jours*`,
            `**A rejoint:** ${member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : 'Inconnu'}`,
            typeof joinedAge === 'number' ? `*Il y a ${joinedAge} jours*` : '',
          ].join('\n'),
          inline: false,
        },
        {
          name: `🎭 Rôles [${member.roles.cache.size - 1}]`,
          value: rolesDisplay,
          inline: false,
        }
      )
      .setFooter({ text: `Demandé par ${interaction.user.tag}` })
      .setTimestamp();

    // Ajouter l'avatar en grand si possible
    if (member.avatar) {
      embed.setImage(member.displayAvatarURL({ size: 512 }));
    }

    await interaction.reply({ embeds: [embed] });
  },
};