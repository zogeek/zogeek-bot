import { User } from '../../generated/prisma/client';
import { PrismaService } from './PrismaService';

export class LevelService {
  /**
   * Ajoute de l'XP à un utilisateur et vérifie s'il monte de niveau
   */
  static async addXP(userId: string, guildId: string, xp: number) {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);
    
    const newXP = user.xp + xp;
    const newLevel = Math.floor(Math.sqrt(newXP / 100));
    const levelUp = newLevel > user.level;

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        xp: newXP,
        level: newLevel,
        messages: { increment: 1 },
        lastMessage: new Date()
      }
    });

    return { user: updated, levelUp, oldLevel: user.level };
  }

  /**
   * Récupère le classement des utilisateurs par XP
   */
  static async getLeaderboard(guildId: string, limit: number = 10) {
    const prisma = PrismaService.getInstance();
    
    return await prisma.user.findMany({
      where: { guildId },
      orderBy: { xp: 'desc' },
      take: limit,
      select: {
        userId: true,
        xp: true,
        level: true,
        messages: true
      }
    });
  }

  /**
   * Récupère le rang d'un utilisateur dans le classement
   */
  static async getUserRank(userId: string, guildId: string): Promise<number> {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);
    
    const higherUsers = await prisma.user.count({
      where: {
        guildId,
        xp: { gt: user.xp }
      }
    });
    
    return higherUsers + 1;
  }

  /**
   * Calcule l'XP nécessaire pour le prochain niveau
   */
  static getXPForLevel(level: number): number {
    return (level + 1) ** 2 * 100;
  }

  /**
   * Calcule l'XP nécessaire pour atteindre le prochain niveau
   */
  static getXPToNextLevel(currentXP: number, currentLevel: number): number {
    const nextLevelXP = this.getXPForLevel(currentLevel);
    return nextLevelXP - currentXP;
  }
}