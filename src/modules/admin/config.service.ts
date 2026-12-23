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
    throw new UserError(`Le minimum (${xpMin} XP) ne peut pas dépasser le maximum (${xpMax} XP).`);
  }
  // Toujours écrire les deux bornes ensemble : elles restent cohérentes entre elles.
  await updateGuildConfig(guildId, {
    xpMin,
    xpMax,
    xpCooldown: changes.cooldownMs ?? config.xpCooldown,
  });
}
