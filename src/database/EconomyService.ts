import { User, TransactionType } from '../../generated/prisma/client';
import { PrismaService } from './PrismaService';

export class EconomyService {
  /**
   * Ajoute des coins à un utilisateur et enregistre la transaction
   */
  static async addCoins(
    userId: string, 
    guildId: string, 
    amount: number, 
    type: TransactionType,
    description?: string
  ) {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    const [updated] = await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { coins: { increment: amount } }
      }),
      prisma.transaction.create({
        data: {
          userId: user.id,
          type,
          amount,
          description
        }
      })
    ]);

    return updated;
  }

  /**
   * Retire des coins à un utilisateur et enregistre la transaction
   */
  static async removeCoins(
    userId: string,
    guildId: string,
    amount: number,
    type: TransactionType,
    description?: string
  ) {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    if (user.coins < amount) {
      throw new Error('Pas assez de coins');
    }

    const [updated] = await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { coins: { decrement: amount } }
      }),
      prisma.transaction.create({
        data: {
          userId: user.id,
          type,
          amount: -amount,
          description
        }
      })
    ]);

    return updated;
  }

  /**
   * Transfère des coins entre deux utilisateurs
   */
  static async transferCoins(
    senderId: string,
    recipientId: string,
    guildId: string,
    amount: number
  ) {
    const prisma = PrismaService.getInstance();
    const sender = await PrismaService.getOrCreateUser(senderId, guildId);
    const recipient = await PrismaService.getOrCreateUser(recipientId, guildId);

    if (sender.coins < amount) {
      throw new Error('Pas assez de coins');
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: sender.id },
        data: { coins: { decrement: amount } }
      }),
      prisma.user.update({
        where: { id: recipient.id },
        data: { coins: { increment: amount } }
      }),
      prisma.transaction.create({
        data: {
          userId: sender.id,
          type: TransactionType.TRANSFER_SEND,
          amount: -amount,
          recipientId: recipient.userId
        }
      }),
      prisma.transaction.create({
        data: {
          userId: recipient.id,
          type: TransactionType.TRANSFER_RECEIVE,
          amount,
          recipientId: sender.userId
        }
      })
    ]);

    return { sender, recipient };
  }

  /**
   * Dépose des coins en banque
   */
  static async deposit(userId: string, guildId: string, amount: number) {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    if (user.coins < amount) {
      throw new Error('Pas assez de coins');
    }

    if (user.bank + amount > user.bankLimit) {
      throw new Error('Limite de banque atteinte');
    }

    return await prisma.user.update({
      where: { id: user.id },
      data: {
        coins: { decrement: amount },
        bank: { increment: amount }
      }
    });
  }

  /**
   * Retire des coins de la banque
   */
  static async withdraw(userId: string, guildId: string, amount: number) {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    if (user.bank < amount) {
      throw new Error('Pas assez de coins en banque');
    }

    return await prisma.user.update({
      where: { id: user.id },
      data: {
        bank: { decrement: amount },
        coins: { increment: amount }
      }
    });
  }

  /**
   * Récupère l'historique des transactions d'un utilisateur
   */
  static async getTransactionHistory(userId: string, guildId: string, limit: number = 10) {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    return await prisma.transaction.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: limit
    });
  }

  /**
   * Calcule le total des coins (portefeuille + banque)
   */
  static getTotalWealth(user: User): number {
    return user.coins + user.bank;
  }
}