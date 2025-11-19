import { CooldownType } from '../../generated/prisma/client';
import { PrismaService } from './PrismaService';

export class CooldownService {
  /**
   * Vérifie si un utilisateur est en cooldown pour une action donnée
   * @returns Date d'expiration du cooldown ou null si pas de cooldown actif
   */
  static async checkCooldown(userId: string, guildId: string, type: CooldownType): Promise<Date | null> {
    const prisma = PrismaService.getInstance();
    
    const cooldown = await prisma.cooldown.findUnique({
      where: {
        userId_guildId_type: { userId, guildId, type }
      }
    });

    if (!cooldown || cooldown.expiresAt < new Date()) {
      return null;
    }

    return cooldown.expiresAt;
  }

  /**
   * Définit un cooldown pour un utilisateur
   * @param duration Durée du cooldown en millisecondes
   */
  static async setCooldown(userId: string, guildId: string, type: CooldownType, duration: number) {
    const prisma = PrismaService.getInstance();
    const expiresAt = new Date(Date.now() + duration);

    await prisma.cooldown.upsert({
      where: {
        userId_guildId_type: { userId, guildId, type }
      },
      update: { expiresAt },
      create: { userId, guildId, type, expiresAt }
    });
  }

  /**
   * Vérifie et lance une erreur si l'utilisateur est en cooldown
   */
  static async enforceCooldown(userId: string, guildId: string, type: CooldownType): Promise<void> {
    const cooldownEnd = await this.checkCooldown(userId, guildId, type);
    
    if (cooldownEnd) {
      const remainingTime = cooldownEnd.getTime() - Date.now();
      const remainingMinutes = Math.ceil(remainingTime / (1000 * 60));
      
      throw new Error(`Vous devez attendre encore ${remainingMinutes} minute(s) avant de pouvoir utiliser cette commande.`);
    }
  }

  /**
   * Retire un cooldown spécifique (utile pour les items premium par exemple)
   */
  static async removeCooldown(userId: string, guildId: string, type: CooldownType) {
    const prisma = PrismaService.getInstance();
    
    await prisma.cooldown.deleteMany({
      where: { userId, guildId, type }
    });
  }

  /**
   * Récupère tous les cooldowns actifs d'un utilisateur
   */
  static async getUserCooldowns(userId: string, guildId: string) {
    const prisma = PrismaService.getInstance();
    
    return await prisma.cooldown.findMany({
      where: {
        userId,
        guildId,
        expiresAt: { gt: new Date() }
      },
      orderBy: { expiresAt: 'asc' }
    });
  }

  /**
   * Nettoyage des cooldowns expirés (à exécuter périodiquement)
   */
  static async cleanupExpiredCooldowns() {
    const prisma = PrismaService.getInstance();
    
    const result = await prisma.cooldown.deleteMany({
      where: {
        expiresAt: { lt: new Date() }
      }
    });

    return result.count;
  }

  /**
   * Calcule le temps restant d'un cooldown en format lisible
   */
  static formatTimeRemaining(expiresAt: Date): string {
    const now = new Date();
    const diff = expiresAt.getTime() - now.getTime();

    if (diff <= 0) return '0 seconde';

    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    const parts = [];
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (seconds > 0) parts.push(`${seconds}s`);

    return parts.join(' ');
  }

  // Constantes pour les durées de cooldown courantes
  static readonly DAILY_COOLDOWN = 24 * 60 * 60 * 1000; // 24 heures
  static readonly WORK_COOLDOWN = 60 * 60 * 1000; // 1 heure
  static readonly HOURLY_COOLDOWN = 60 * 60 * 1000; // 1 heure
}