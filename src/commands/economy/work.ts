import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { EconomyService, CooldownService, CooldownType, TransactionType } from '../../database';

const WORK_MIN = 100;
const WORK_MAX = 300;

const WORK_MESSAGES = [
  'Tu as travaillé en tant que développeur et gagné',
  'Tu as fait des livraisons et reçu',
  'Tu as vendu des memes et obtenu',
  'Tu as streamé sur Twitch et gagné',
  'Tu as créé du contenu et reçu',
  'Tu as fait du freelancing et obtenu'
];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('work')
    .setDescription('Travaille pour gagner des coins'),

  async execute(interaction: ChatInputCommandInteraction) {
    const cooldown = await CooldownService.checkCooldown(
      interaction.user.id,
      interaction.guildId!,
      CooldownType.WORK
    );

    if (cooldown) {
      const timeRemaining = CooldownService.formatTimeRemaining(cooldown);
      
      await interaction.reply({
        content: `⏰ Tu es fatigué ! Repose-toi encore **${timeRemaining}**`,
        ephemeral: true
      });
      return;
    }

    const amount = Math.floor(Math.random() * (WORK_MAX - WORK_MIN + 1)) + WORK_MIN;
    const message = WORK_MESSAGES[Math.floor(Math.random() * WORK_MESSAGES.length)];

    await EconomyService.addCoins(
      interaction.user.id,
      interaction.guildId!,
      amount,
      TransactionType.EARN_WORK,
      'Work reward'
    );

    await CooldownService.setCooldown(
      interaction.user.id,
      interaction.guildId!,
      CooldownType.WORK,
      CooldownService.WORK_COOLDOWN
    );

    await interaction.reply(`💼 ${message} **${amount} coins** !`);
  },
};