import { PrismaClient, User } from '../../generated/prisma/client';

export class PrismaService {
  private static instance: PrismaClient;

  /**
   * Récupère l'instance unique de PrismaClient (Singleton)
   */
  static getInstance(): PrismaClient {
    if (!PrismaService.instance) {
      PrismaService.instance = new PrismaClient({
        log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
      });
    }
    return PrismaService.instance;
  }

  /**
   * Récupère un utilisateur ou le crée s'il n'existe pas
   * Cette méthode est utilisée par tous les autres services
   */
  static async getOrCreateUser(userId: string, guildId: string): Promise<User> {
    const prisma = this.getInstance();
    
    return await prisma.user.upsert({
      where: {
        userId_guildId: { userId, guildId }
      },
      update: {},
      create: { userId, guildId }
    });
  }

  /**
   * Ferme proprement la connexion à la base de données
   */
  static async disconnect(): Promise<void> {
    if (PrismaService.instance) {
      await PrismaService.instance.$disconnect();
    }
  }

  /**
   * Vérifie la connexion à la base de données
   */
  static async healthCheck(): Promise<boolean> {
    try {
      const prisma = this.getInstance();
      await prisma.$queryRaw`SELECT 1`;
      return true;
    } catch (error) {
      console.error('Database health check failed:', error);
      return false;
    }
  }
}
