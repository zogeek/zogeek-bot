import { InventoryItem } from '../../generated/prisma/client';
import { PrismaService } from './PrismaService';

export class ItemService {
  /**
   * Ajoute un item à l'inventaire d'un utilisateur
   */
  static async addItem(userId: string, guildId: string, itemId: string, quantity: number = 1) {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    return await prisma.inventoryItem.upsert({
      where: {
        userId_itemId: { userId: user.id, itemId }
      },
      update: {
        quantity: { increment: quantity }
      },
      create: {
        userId: user.id,
        itemId,
        quantity
      },
      include: { item: true }
    });
  }

  /**
   * Retire un item de l'inventaire d'un utilisateur
   */
  static async removeItem(userId: string, guildId: string, itemId: string, quantity: number = 1) {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    const inventoryItem = await prisma.inventoryItem.findUnique({
      where: {
        userId_itemId: { userId: user.id, itemId }
      }
    });

    if (!inventoryItem || inventoryItem.quantity < quantity) {
      throw new Error('Item insuffisant');
    }

    if (inventoryItem.quantity === quantity) {
      return await prisma.inventoryItem.delete({
        where: { id: inventoryItem.id }
      });
    }

    return await prisma.inventoryItem.update({
      where: { id: inventoryItem.id },
      data: { quantity: { decrement: quantity } }
    });
  }

  /**
   * Récupère l'inventaire complet d'un utilisateur
   */
  static async getInventory(userId: string, guildId: string) {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    return await prisma.inventoryItem.findMany({
      where: { userId: user.id },
      include: { item: true },
      orderBy: { acquiredAt: 'desc' }
    });
  }

  /**
   * Vérifie si un utilisateur possède un item spécifique
   */
  static async hasItem(userId: string, guildId: string, itemId: string, requiredQuantity: number = 1): Promise<boolean> {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    const inventoryItem = await prisma.inventoryItem.findUnique({
      where: {
        userId_itemId: { userId: user.id, itemId }
      }
    });

    return inventoryItem ? inventoryItem.quantity >= requiredQuantity : false;
  }

  /**
   * Récupère la quantité d'un item spécifique dans l'inventaire
   */
  static async getItemQuantity(userId: string, guildId: string, itemId: string): Promise<number> {
    const prisma = PrismaService.getInstance();
    const user = await PrismaService.getOrCreateUser(userId, guildId);

    const inventoryItem = await prisma.inventoryItem.findUnique({
      where: {
        userId_itemId: { userId: user.id, itemId }
      }
    });

    return inventoryItem?.quantity || 0;
  }

  /**
   * Utilise un item (le retire de l'inventaire)
   */
  static async useItem(userId: string, guildId: string, itemId: string, quantity: number = 1) {
    const prisma = PrismaService.getInstance();
    
    // Vérifier d'abord si l'utilisateur a l'item
    const hasRequiredItem = await this.hasItem(userId, guildId, itemId, quantity);
    if (!hasRequiredItem) {
      throw new Error(`Vous n'avez pas assez de cet item (${itemId})`);
    }

    // Retirer l'item
    return await this.removeItem(userId, guildId, itemId, quantity);
  }

  /**
   * Transfère un item entre deux utilisateurs
   */
  static async transferItem(
    senderId: string, 
    recipientId: string, 
    guildId: string, 
    itemId: string, 
    quantity: number = 1
  ) {
    const prisma = PrismaService.getInstance();

    // Vérifier que l'expéditeur a l'item
    const hasItem = await this.hasItem(senderId, guildId, itemId, quantity);
    if (!hasItem) {
      throw new Error('Item insuffisant pour le transfert');
    }

    // Transaction pour retirer de l'expéditeur et ajouter au destinataire
    await prisma.$transaction(async (tx) => {
      // Retirer de l'expéditeur
      await this.removeItem(senderId, guildId, itemId, quantity);
      // Ajouter au destinataire
      await this.addItem(recipientId, guildId, itemId, quantity);
    });

    return { success: true };
  }
}