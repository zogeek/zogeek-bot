import { PermissionsBitField, type ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { UserError } from '../src/core/errors';
import { getGuildSettings } from '../src/core/guild-settings';
import { configCommand } from '../src/modules/admin/commands/config';
import { updateEconomySettings, updateXpSettings } from '../src/modules/admin/config.service';
import { snowflake } from './helpers';

const configOf = async (guildId: string) => (await getGuildSettings(guildId)).config;

describe("réglages d'XP", () => {
  it('ne modifie que les réglages donnés', async () => {
    const guildId = snowflake();
    await updateXpSettings(guildId, { max: 40 });
    await updateXpSettings(guildId, { cooldownMs: 0 });
    expect(await configOf(guildId)).toMatchObject({ xpMin: 15, xpMax: 40, xpCooldown: 0 });
  });

  it('refuse un minimum au-dessus du maximum déjà enregistré', async () => {
    const guildId = snowflake();
    await expect(updateXpSettings(guildId, { min: 26 })).rejects.toThrow(UserError);
    await expect(updateXpSettings(guildId, { max: 14 })).rejects.toThrow(UserError);
    expect(await configOf(guildId)).toMatchObject({ xpMin: 15, xpMax: 25 });
  });
});

describe("réglages de l'économie", () => {
  it('garde des bornes cohérentes pour /work', async () => {
    const guildId = snowflake();
    await expect(updateEconomySettings(guildId, { workMin: 301 })).rejects.toThrow(UserError);
    await updateEconomySettings(guildId, { workMin: 400, workMax: 500 });
    expect(await configOf(guildId)).toMatchObject({
      dailyAmount: 500,
      workMinAmount: 400,
      workMaxAmount: 500,
    });
  });
});

describe('/config announcements', () => {
  function run(guildId: string, channel: { id: string; canSend: boolean } | null) {
    const reply = vi.fn(() => Promise.resolve());
    const interaction = {
      guildId,
      guild: { channels: { cache: new Map() } },
      options: {
        getSubcommand: () => 'announcements',
        getChannel: () =>
          channel && {
            id: channel.id,
            guild: { members: { me: {} } },
            isThread: () => false,
            permissionsFor: () =>
              new PermissionsBitField(channel.canSend ? PermissionsBitField.All : 0n),
          },
      },
      reply,
    } as unknown as ChatInputCommandInteraction<'cached'>;
    return configCommand.execute(interaction);
  }

  it('enregistre le salon, refuse un salon interdit au bot, puis revient au défaut', async () => {
    const guildId = snowflake();
    const id = snowflake();
    await run(guildId, { id, canSend: true });
    expect((await configOf(guildId)).levelUpChannel).toBe(id);

    await expect(run(guildId, { id: snowflake(), canSend: false })).rejects.toThrow(UserError);
    expect((await configOf(guildId)).levelUpChannel).toBe(id);

    await run(guildId, null);
    expect((await configOf(guildId)).levelUpChannel).toBeNull();
  });
});
