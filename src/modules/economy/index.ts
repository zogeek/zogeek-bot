import { logger } from '../../core/logger';
import type { BotModule } from '../../core/module';
import { balance } from './commands/balance';
import { daily } from './commands/daily';
import { deposit } from './commands/deposit';
import { transfer } from './commands/transfer';
import { withdraw } from './commands/withdraw';
import { work } from './commands/work';
import { deleteExpiredCooldowns } from './cooldown.service';

export const economyModule: BotModule = {
  name: 'economy',
  label: 'Économie',
  emoji: '💰',
  description: 'Coins, banque et récompenses',
  commands: [balance, daily, work, deposit, withdraw, transfer],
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
