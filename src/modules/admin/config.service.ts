import { UserError } from '../../core/errors';
import { getGuildSettings, updateGuildConfig } from '../../core/guild-settings';

/** Modifie les réglages d'XP donnés et garde les autres. */
export async function updateXpSettings(
  guildId: string,
  changes: { min?: number; max?: number; cooldownMs?: number },
): Promise<void> {
  const { config } = await getGuildSettings(guildId);
  const xpMin = changes.min ?? config.xpMin;
  const xpMax = changes.max ?? config.xpMax;
  if (xpMin > xpMax) {
    throw new UserError(
      `Le minimum (${xpMin} XP) ne peut pas dépasser le maximum (${xpMax} XP). Règle \`min\` et \`max\` ensemble.`,
    );
  }
  // Toujours écrire les deux bornes ensemble : elles restent cohérentes entre elles.
  await updateGuildConfig(guildId, {
    xpMin,
    xpMax,
    xpCooldown: changes.cooldownMs ?? config.xpCooldown,
  });
}

export async function updateEconomySettings(
  guildId: string,
  changes: { daily?: number; workMin?: number; workMax?: number },
): Promise<void> {
  const { config } = await getGuildSettings(guildId);
  const workMinAmount = changes.workMin ?? config.workMinAmount;
  const workMaxAmount = changes.workMax ?? config.workMaxAmount;
  if (workMinAmount > workMaxAmount) {
    throw new UserError(
      `Le minimum de /work (${workMinAmount}) ne peut pas dépasser le maximum (${workMaxAmount}). Règle \`work-min\` et \`work-max\` ensemble.`,
    );
  }
  await updateGuildConfig(guildId, {
    dailyAmount: changes.daily ?? config.dailyAmount,
    workMinAmount,
    workMaxAmount,
  });
}
