import {
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type EmbedBuilder,
  type GuildMember,
  type Message,
  type Role,
  type TextChannel,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { getGuildSettings, updateGuildConfig } from '../src/core/guild-settings';
import { roleProblem } from '../src/lib/roles';
import { saveBirthday } from '../src/modules/birthdays/birthday.service';
import { celebrate, roleEndTask } from '../src/modules/birthdays/celebrate';
import { createXpListener } from '../src/modules/levels/message-xp';
import { giveRewards, setReward } from '../src/modules/levels/reward.service';
import { reportBlocked } from '../src/modules/logs/blocked';
import { runAutoSanction } from '../src/modules/moderation/auto-sanction';
import { timeout } from '../src/modules/moderation/commands/timeout';
import { securityModule } from '../src/modules/security';
import { guardJoin } from '../src/modules/security/join-guard';
import { giveAutoRole, sendWelcome } from '../src/modules/welcome/welcome.service';
import { realGuild } from './discord';
import { snowflake } from './helpers';

const { Administrator, KickMembers, ManageRoles, ModerateMembers, SendMessages, ViewChannel } =
  PermissionFlagsBits;
const WRITE = ViewChannel | SendMessages;
const NOW = new Date('2027-03-10T09:00:00Z');

const forbidden = () =>
  new DiscordAPIError(
    { code: RESTJSONErrorCodes.MissingPermissions, message: 'refus' },
    RESTJSONErrorCodes.MissingPermissions,
    403,
    'POST',
    '',
    {},
  );

/** Vrai serveur discord.js, avec un journal. `powers` : permissions du rôle du bot, de rang 5. */
async function setup(powers: bigint) {
  const { client, guild, channel } = realGuild();
  const add = (manager: unknown, data: unknown) =>
    (manager as { _add(data: unknown): unknown })._add(data);
  const addRole = (position: number, permissions = 0n) => {
    const id = snowflake();
    const data = { id, name: `rôle ${position}`, position, color: 0, colors: {} };
    return add(guild.roles, { ...data, permissions: String(permissions) }) as Role;
  };
  const addMember = (roles: Role[] = [], id = snowflake()) =>
    add(guild.members, {
      user: { id, username: 'zoe', discriminator: '0' },
      roles: roles.map((role) => role.id),
      joined_at: new Date().toISOString(),
    }) as GuildMember;
  const botRole = addRole(5, powers);
  addMember([botRole], client.user?.id);

  const journal = client.channels as unknown as {
    _add(data: unknown, guild: unknown): TextChannel;
  };
  const logs = journal._add(
    { id: snowflake(), name: 'journal', type: ChannelType.GuildText, permission_overwrites: [] },
    guild,
  );
  const log = vi.fn((_message: { embeds: EmbedBuilder[] }) => Promise.resolve({}));
  logs.send = log as unknown as typeof logs.send;
  const send = vi.fn((_message: unknown) => Promise.resolve({}));
  channel.send = send as unknown as typeof channel.send;
  await updateGuildConfig(guild.id, { logsChannel: logs.id });
  /** Titre et texte des messages du journal. `toJSON` applique les limites de Discord. */
  const read = () =>
    log.mock.calls.map(([{ embeds }]) => {
      const { title = '', description = '' } = embeds[0]?.toJSON() ?? {};
      return `${title}\n${description}`;
    });
  return { client, guild, channel, send, log, read, addRole, addMember, botRole };
}

describe('action automatique bloquée', () => {
  it('le dit une seule fois, puis de nouveau après une reprise : accueil', async () => {
    const { guild, channel, send, read, addMember } = await setup(ViewChannel);
    await updateGuildConfig(guild.id, { welcomeChannel: channel.id, welcomeMessage: 'Salut' });
    const arrive = () => sendWelcome(addMember(), 'welcomeMessage').catch(() => undefined);
    send.mockRejectedValue(forbidden());
    await Promise.all([arrive(), arrive(), arrive()]);
    expect(read()).toHaveLength(1);
    expect(read()[0]).toContain('Accueil bloqué');
    expect(read()[0]).toContain('Envoyer des messages');

    send.mockResolvedValueOnce({});
    await arrive();
    await arrive();
    expect(read()).toHaveLength(2);
  });

  it('signale un salon d’accueil supprimé, mais pas pendant une panne', async () => {
    const { guild, read, addMember } = await setup(WRITE);
    await updateGuildConfig(guild.id, { welcomeChannel: snowflake(), welcomeMessage: 'Salut' });
    guild.available = false;
    await sendWelcome(addMember(), 'welcomeMessage');
    expect(read()).toEqual([]);
    guild.available = true;
    await sendWelcome(addMember(), 'welcomeMessage');
    expect(read()[0]).toContain('`/welcome message`');
  });

  it('ne signale pas une simple panne de Discord', async () => {
    const { guild, channel, send, read, addMember } = await setup(WRITE);
    await updateGuildConfig(guild.id, { welcomeChannel: channel.id, welcomeMessage: 'Salut' });
    send.mockRejectedValue(new Error('panne'));
    await expect(sendWelcome(addMember(), 'welcomeMessage')).rejects.toThrow('panne');
    expect(read()).toEqual([]);
  });

  it('le redit une fois le journal réglé, si personne ne pouvait le lire', async () => {
    const { guild, read } = await setup(WRITE);
    const { logsChannel } = (await getGuildSettings(guild.id)).config;
    const report = () =>
      reportBlocked(guild, `test:${guild.id}`, { title: 'Essai', reason: 'Raison' });
    await updateGuildConfig(guild.id, { logsChannel: null });
    await report();
    await updateGuildConfig(guild.id, { logsChannel });
    await report();
    await report();
    expect(read()).toEqual(['⚠️ Essai\nRaison']);
  });

  it('rôle automatique : nomme la permission qui manque, ou le rôle trop haut', async () => {
    const without = await setup(WRITE);
    const role = without.addRole(1);
    await updateGuildConfig(without.guild.id, { autoRole: role.id });
    await giveAutoRole(without.addMember());
    expect(without.read()[0]).toContain('Gérer les rôles');
    expect(without.read()[0]).not.toContain('trop bas');

    const low = await setup(WRITE | ManageRoles);
    await updateGuildConfig(low.guild.id, { autoRole: low.addRole(9).id });
    await giveAutoRole(low.addMember());
    expect(low.read()[0]).toContain('trop bas');
  });

  it('niveaux : signale le salon choisi par l’équipe, pas celui d’un membre', async () => {
    const { guild, channel, send, read, addMember } = await setup(ViewChannel);
    await updateGuildConfig(guild.id, { xpCooldown: 0, xpMin: 1000, xpMax: 1000 });
    send.mockRejectedValue(forbidden());
    const listener = createXpListener();
    const write = () => {
      const member = addMember();
      return listener({
        ...{ guildId: guild.id, guild, channel, member, author: member.user },
        ...{ webhookId: null, system: false, inGuild: () => true },
      } as unknown as Message);
    };
    await write();
    expect(read()).toEqual([]);
    await updateGuildConfig(guild.id, { levelUpChannel: channel.id });
    await write();
    await write();
    expect(read()).toHaveLength(1);
    expect(read()[0]).toContain('`/config announcements`');
  });

  it('niveaux : signale une récompense impossible et donne les autres', async () => {
    const { guild, read, addRole, addMember } = await setup(ManageRoles);
    const [high, fine] = [addRole(9), addRole(1)];
    await setReward(guild.id, 1, high.id);
    await setReward(guild.id, 2, fine.id);
    expect((await giveRewards(addMember(), 2)).map(({ id }) => id)).toEqual([fine.id]);
    await giveRewards(addMember(), 2);
    expect(read()).toHaveLength(1);
    expect(read()[0]).toContain(`<@&${high.id}>`);
  });

  it('anniversaires : signale une seule fois le rôle impossible à retirer', async () => {
    const { client, guild, addRole, addMember, log } = await setup(ManageRoles);
    const role = addRole(7);
    const member = addMember([role]);
    const remove = vi.fn().mockRejectedValue(new Error('panne'));
    client.rest.delete = remove;
    const end = (attempt: number) =>
      roleEndTask.run(
        { userId: member.id, roleId: role.id },
        { client: client as Client<true>, guildId: guild.id, attempt },
      );

    // Une panne se répare seule : rien à dire à l'équipe.
    await expect(end(1)).rejects.toThrow('panne');
    expect(log).not.toHaveBeenCalled();

    remove.mockRejectedValue(forbidden());
    // L'erreur remonte : le planificateur doit réessayer.
    await expect(end(2)).rejects.toThrow('refus');
    await expect(end(3)).rejects.toThrow('refus');
    expect(log).toHaveBeenCalledOnce();
    const { title, description } = log.mock.calls[0]?.[0].embeds[0]?.data ?? {};
    expect(title).toBe("⚠️ Rôle d'anniversaire non retiré");
    expect(description).toContain(member.id);
    expect(description).toContain(role.id);

    remove.mockResolvedValue({});
    await end(4);
    // L'année suivante, un nouveau blocage est de nouveau signalé.
    remove.mockRejectedValue(forbidden());
    await expect(end(1)).rejects.toThrow('refus');
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('anniversaires : signale le salon fermé et le rôle impossible à donner', async () => {
    const { guild, channel, send, read, addRole, addMember } = await setup(ViewChannel);
    const member = addMember();
    await updateGuildConfig(guild.id, {
      birthdayChannel: channel.id,
      birthdayRole: addRole(1).id,
    });
    await saveBirthday(guild.id, member.id, { day: 10, month: 3 }, NOW);
    guild.members.fetch = (() =>
      Promise.resolve(new Map([[member.id, member]]))) as unknown as typeof guild.members.fetch;
    send.mockRejectedValue(forbidden());
    for (let i = 0; i < 2; i++) await expect(celebrate(guild, NOW)).rejects.toThrow('refus');
    expect(read().map((text) => text.split('\n')[0])).toEqual([
      "⚠️ Rôle d'anniversaire non donné",
      '⚠️ Anniversaires non annoncés',
    ]);
  });

  it('anti-raid : signale une expulsion refusée, une seule fois pour la vague', async () => {
    const { guild, read, addMember } = await setup(WRITE);
    guild.members.kick = () => Promise.reject(forbidden());
    await updateGuildConfig(guild.id, { raidJoins: 2, raidSeconds: 60 });
    for (let i = 0; i < 4; i++) await guardJoin(addMember());
    await vi.waitFor(() => expect(read()).toHaveLength(2));
    const report = read().find((text) => text.includes('Protection en panne'));
    expect(report).toContain('Expulser des membres');
  });

  it('vérification : prévient l’équipe, et dit au nouveau venu à qui parler', async () => {
    const { guild, read, addRole, addMember } = await setup(WRITE | KickMembers);
    await updateGuildConfig(guild.id, { verifiedRole: addRole(1).id });
    const verify = securityModule.components?.find(({ id }) => id === 'verify');
    if (verify?.kind !== 'button') throw new Error('Bouton introuvable');
    const click = verify.execute(
      { guild, guildId: guild.id, member: addMember() } as unknown as ButtonInteraction<'cached'>,
      [],
    );
    await expect(click).rejects.toThrow("Montre ce message à l'équipe du serveur.");
    await vi.waitFor(() => expect(read()[0]).toContain('Vérification bloquée'));
  });
});

describe('refus avec la vraie raison', () => {
  it('ne parle du rang du rôle que si la permission est là', async () => {
    const without = await setup(WRITE);
    expect(roleProblem(without.addRole(1))).toContain('Gérer les rôles');
    const allowed = await setup(ManageRoles);
    expect(roleProblem(allowed.addRole(1))).toBeNull();
    expect(roleProblem(allowed.addRole(9))).toContain('trop bas');
  });

  it('dit que Discord interdit d’exclure un administrateur', async () => {
    const { client, guild, addRole, addMember } = await setup(ModerateMembers);
    const admin = addMember([addRole(1, Administrator)]);
    const moderator = addMember([addRole(3, ModerateMembers)]);
    const deferReply = vi.fn(() => Promise.resolve());
    const run = timeout.execute({
      ...{ client, guild, guildId: guild.id, member: moderator, user: moderator.user, deferReply },
      options: { getMember: () => admin, getString: () => null },
    } as unknown as ChatInputCommandInteraction<'cached'>);
    await expect(run).rejects.toThrow('exclure temporairement un administrateur');
    expect(deferReply).not.toHaveBeenCalled();

    const rule = {
      ...{ guildId: guild.id, warns: 3 },
      ...{ action: 'TIMEOUT' as const, durationSeconds: 3600 },
    };
    const warning = { moderatorTag: 'modo', reason: 'spam' };
    expect(await runAutoSanction(admin, rule, warning)).toContain('un administrateur');
  });
});
