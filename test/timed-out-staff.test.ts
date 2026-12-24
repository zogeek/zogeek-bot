import {
  PermissionFlagsBits,
  PermissionsBitField,
  type ButtonInteraction,
  type GuildMember,
  type ModalSubmitInteraction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import type { Component } from '../src/core/module';
import { updateGuildConfig } from '../src/core/guild-settings';
import { prisma } from '../src/database/client';
import { announcementPages } from '../src/modules/announcements/commands/announce';
import { applicationPages } from '../src/modules/applications/commands/applications';
import { faqForms } from '../src/modules/faq/form';
import { invitedPages } from '../src/modules/invites/commands/invitetracker';
import { notePages } from '../src/modules/moderation/commands/note';
import { sanctionsPages } from '../src/modules/moderation/commands/sanctions';
import { reportPages } from '../src/modules/reports/commands/reports';
import { decisionButtons } from '../src/modules/reports/decision';
import { tempRolePages } from '../src/modules/roles/commands/temprole';
import { ticketComponents } from '../src/modules/tickets/components';
import { realGuild } from './discord';
import { snowflake } from './helpers';

const { Administrator, ViewChannel } = PermissionFlagsBits;
const STAFF = PermissionsBitField.All & ~Administrator;
const HOUR_MS = 3_600_000;

/** Vrai membre discord.js : la bibliothèque ne retire rien à un membre exclu. */
function setup() {
  const { guild, channel } = realGuild();
  const addMember = (permissions: bigint, timeoutMs: number | null) => {
    const [id, roleId] = [snowflake(), snowflake()];
    const roles = guild.roles as unknown as { _add(data: unknown): unknown };
    roles._add({
      ...{ id: roleId, name: 'équipe', position: 1, color: 0, colors: {} },
      permissions: String(permissions),
    });
    const members = guild.members as unknown as { _add(data: unknown): GuildMember };
    return members._add({
      user: { id, username: 'zoe', discriminator: '0' },
      roles: [roleId],
      communication_disabled_until:
        timeoutMs === null ? null : new Date(Date.now() + timeoutMs).toISOString(),
    });
  };
  const interaction = (member: GuildMember, extra: object = {}) => ({
    client: guild.client,
    guild,
    guildId: guild.id,
    channel,
    channelId: channel.id,
    member,
    memberPermissions: member.permissions,
    user: member.user,
    reply: vi.fn(() => Promise.resolve()),
    deferReply: vi.fn(() => Promise.resolve()),
    deferUpdate: vi.fn(() => Promise.resolve()),
    editReply: vi.fn((_message: unknown) => Promise.resolve()),
    ...extra,
  });
  return { guild, channel, addMember, interaction };
}

function click(component: Component | undefined, interaction: object, args: string[] = []) {
  if (component?.kind !== 'button') throw new Error('Bouton attendu');
  return component.execute(interaction as ButtonInteraction<'cached'>, args);
}

const EXCLUDED = /Tu es exclu temporairement/;

describe("membre de l'équipe exclu temporairement", () => {
  const ticketButton = (id: string) => ticketComponents.find((item) => item.id === id);

  async function openTicket(closed: boolean) {
    const context = setup();
    const { guild, channel } = context;
    const ticket = await prisma.ticket.create({
      data: {
        ...{ guildId: guild.id, channelId: channel.id, ownerId: snowflake() },
        ...{ subject: 'aide', number: 1, closedAt: closed ? new Date() : null },
      },
    });
    const remove = vi.fn(() => Promise.resolve(channel));
    channel.delete = remove;
    return { ...context, ticket, remove };
  }

  it('ne supprime ni ne prend en charge un ticket', async () => {
    const closed = await openTicket(true);
    const zoe = closed.addMember(STAFF, HOUR_MS);
    await expect(click(ticketButton('delete'), closed.interaction(zoe))).rejects.toThrow(EXCLUDED);
    expect(closed.remove).not.toHaveBeenCalled();

    const opened = await openTicket(false);
    const max = opened.addMember(STAFF, HOUR_MS);
    await expect(click(ticketButton('claim'), opened.interaction(max))).rejects.toThrow(EXCLUDED);
    const { claimedBy } = await prisma.ticket.findUniqueOrThrow({
      where: { id: opened.ticket.id },
    });
    expect(claimedBy).toBeNull();
  });

  it("n'agit pas non plus grâce au seul rôle de l'équipe des tickets", async () => {
    const { guild, addMember, interaction } = await openTicket(false);
    const zoe = addMember(ViewChannel, HOUR_MS);
    const ticketRole = zoe.roles.highest.id;
    await updateGuildConfig(guild.id, { ticketRole });
    await expect(click(ticketButton('claim'), interaction(zoe))).rejects.toThrow(EXCLUDED);
  });

  it("retrouve ses pouvoirs à la fin de l'exclusion, et un administrateur les garde", async () => {
    for (const [permissions, timeoutMs] of [
      [STAFF, -HOUR_MS],
      [STAFF, null],
      [Administrator, HOUR_MS],
    ] as const) {
      const { addMember, interaction, ticket } = await openTicket(false);
      const zoe = addMember(permissions, timeoutMs);
      await click(ticketButton('claim'), interaction(zoe));
      const { claimedBy } = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
      expect(claimedBy).toBe(zoe.id);
    }
  });

  it('ne répond pas à un signalement', async () => {
    const { guild, channel, addMember, interaction } = setup();
    const report = await prisma.report.create({
      data: { guildId: guild.id, channelId: channel.id, targetId: snowflake(), number: 1 },
    });
    const zoe = addMember(STAFF, HOUR_MS);
    const dismiss = decisionButtons.find(({ id }) => id === 'dismiss');
    await expect(click(dismiss, interaction(zoe), [report.id])).rejects.toThrow(EXCLUDED);
    const { status } = await prisma.report.findUniqueOrThrow({ where: { id: report.id } });
    expect(status).toBe('OPEN');
  });

  it("n'enregistre pas un texte préparé avant son exclusion", async () => {
    const { guild, addMember, interaction } = setup();
    const form = faqForms.find(({ id }) => id === 'create');
    if (form?.kind !== 'modal') throw new Error('Formulaire attendu');
    const submission = interaction(addMember(STAFF, HOUR_MS), {
      fields: { getTextInputValue: () => 'texte' },
    });
    await form.execute(submission as unknown as ModalSubmitInteraction<'cached'>, []);
    expect(await prisma.faqEntry.count({ where: { guildId: guild.id } })).toBe(0);
  });

  it.each([
    ['annonces', announcementPages, []],
    ['signalements', reportPages, []],
    ['rôles temporaires', tempRolePages, []],
    ['invités', invitedPages, ['1']],
    ['sanctions', sanctionsPages, ['1']],
    ['notes', notePages, ['1']],
    ['candidatures', applicationPages, []],
  ])('ne tourne plus les pages : %s', async (_name, pages, args) => {
    const { addMember, interaction } = setup();
    const zoe = addMember(STAFF, HOUR_MS);
    await expect(click(pages, interaction(zoe), [zoe.id, '0', ...args])).rejects.toThrow(EXCLUDED);
  });
});
