import { logger } from '../../core/logger';
import type { BotModule } from '../../core/module';
import { balance } from './commands/balance';
import { buy } from './commands/buy';
import { coinflip } from './commands/coinflip';
import { coins } from './commands/coins';
import { crime } from './commands/crime';
import { daily } from './commands/daily';
import { deposit } from './commands/deposit';
import { history, historyPages } from './commands/history';
import { inventory, inventoryPages } from './commands/inventory';
import { item } from './commands/item';
import { richest, richestPages } from './commands/richest';
import { rob } from './commands/rob';
import { sell } from './commands/sell';
import { shop, shopPages } from './commands/shop';
import { slots } from './commands/slots';
import { transfer } from './commands/transfer';
import { use } from './commands/use';
import { withdraw } from './commands/withdraw';
import { work } from './commands/work';
import { deleteExpiredCooldowns } from './cooldown.service';

export const economyModule: BotModule = {
  name: 'economy',
  label: 'Économie',
  emoji: '💰',
  description: 'Gagne des coins, dépense-les à la boutique ou joue-les',
  commands: [
    balance,
    daily,
    work,
    deposit,
    withdraw,
    transfer,
    history,
    richest,
    shop,
    buy,
    sell,
    use,
    inventory,
    coinflip,
    slots,
    crime,
    rob,
    item,
    coins,
  ],
  components: [historyPages, inventoryPages, richestPages, shopPages],
  jobs: [
    {
      name: 'nettoyage des délais expirés',
      everyMs: 60 * 60 * 1000,
      async run() {
        const count = await deleteExpiredCooldowns();
        if (count > 0) logger.debug({ count }, 'Délais expirés supprimés');
      },
    },
  ],
};
