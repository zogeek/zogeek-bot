import type { User } from '../../generated/prisma/client';
import { formatCoins } from '../../lib/format';

/** Une information par ligne : sur téléphone, une longue ligne est coupée n'importe où. */
export const walletLine = ({ coins }: Pick<User, 'coins'>) =>
  `💵 Portefeuille : ${formatCoins(coins)}`;

export const bankLine = ({ bank, bankLimit }: Pick<User, 'bank' | 'bankLimit'>) =>
  `🏦 Banque : ${formatCoins(bank)} sur ${formatCoins(bankLimit)}`;
