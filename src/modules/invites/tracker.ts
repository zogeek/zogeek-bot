import { setTimeout as sleep } from 'node:timers/promises';

import type { Client, Guild, GuildMember, Invite } from 'discord.js';

import { getGuildSettings } from '../../core/guild-settings';
import { logger } from '../../core/logger';
import { recordArrivals, type NewArrival } from './arrival.service';
import { logArrivals } from './arrival.message';
import { refreshSnapshot, resolveArrivals, type Link, type Links, type Snapshot } from './resolve';

export const INVITES_MODULE = 'invites';

interface GuildState {
  snapshot?: Snapshot;
  /** Arrivées à expliquer ensemble au prochain passage. */
  joins: { member: GuildMember; at: number }[];
  batch?: Promise<void>;
  /** Un seul passage à la fois par serveur : deux lectures croisées fausseraient la comparaison. */
  queue: Promise<unknown>;
}

const toLink = ({ uses, maxUses, inviterId, inviter, expiresTimestamp }: Invite): Link => ({
  uses: uses ?? 0,
  maxUses: maxUses ?? 0,
  // Un lien créé par un bot (widget, site) n'est l'invitation de personne.
  inviterId: inviter?.bot ? null : inviterId,
  expiresAt: expiresTimestamp,
  vanity: false,
});

export async function isTracking(guildId: string): Promise<boolean> {
  const { config, disabledModules } = await getGuildSettings(guildId);
  return config.inviteTracking && !disabledModules.has(INVITES_MODULE);
}

/** Garde en mémoire les invitations de chaque serveur et explique les arrivées. */
export class InviteTracker {
  private readonly states = new Map<string, GuildState>();

  /**
   * `waitMs` : attente avant de lire les invitations. Une vague d'arrivées ne coûte ainsi qu'un
   * appel à Discord, au lieu d'un par membre.
   */
  constructor(private readonly waitMs = 1500) {}

  /** Explique et enregistre l'arrivée d'un membre. */
  async join(member: GuildMember): Promise<void> {
    // Un bot est ajouté par un administrateur, sans invitation.
    if (member.user.bot) return;
    const at = Date.now();
    const { guild } = member;
    if (!(await isTracking(guild.id))) {
      // Le relevé ne connaît pas cette arrivée : elle serait attribuée au prochain membre.
      this.forget(guild.id);
      return;
    }
    const state = this.state(guild.id);
    state.joins.push({ member, at });
    state.batch ??= this.enqueue(state, async () => {
      await sleep(this.waitMs);
      const joins = state.joins.splice(0);
      state.batch = undefined;
      await this.explain(guild, state, joins);
    });
    await state.batch;
  }

  /** Lit les invitations. Lève une erreur si Discord refuse. */
  async refresh(guild: Guild): Promise<void> {
    const state = this.state(guild.id);
    await this.enqueue(state, async () => {
      const links = await this.read(guild, state);
      state.snapshot = refreshSnapshot(state.snapshot, links, Date.now());
    });
  }

  /**
   * Relit régulièrement les invitations de tous les serveurs suivis. Sans cela, des arrivées
   * manquées (coupure, module désactivé) seraient prises pour celles des membres suivants.
   */
  async refreshAll({ guilds }: Client<true>): Promise<void> {
    for (const guildId of this.states.keys()) {
      if (!guilds.cache.has(guildId)) this.forget(guildId);
    }
    for (const guild of guilds.cache.values()) {
      try {
        if (!(await isTracking(guild.id))) this.forget(guild.id);
        else if (guild.available) await this.refresh(guild);
      } catch (error) {
        logger.warn({ err: error, guildId: guild.id }, 'Invitations impossibles à lire');
      }
    }
  }

  created(guildId: string, invite: Invite): void {
    this.change(guildId, (links) => {
      if (!links.has(invite.code)) links.set(invite.code, toLink(invite));
    });
  }

  /** Garde l'invitation : elle a peut-être disparu parce qu'un membre a pris la dernière place. */
  deleted(guildId: string, code: string): void {
    const deletedAt = Date.now();
    this.change(guildId, (links) => {
      const link = links.get(code);
      if (link) links.set(code, { ...link, deletedAt });
    });
  }

  forget(guildId: string): void {
    this.states.delete(guildId);
  }

  private state(guildId: string): GuildState {
    let state = this.states.get(guildId);
    if (!state) {
      state = { joins: [], queue: Promise.resolve() };
      this.states.set(guildId, state);
    }
    return state;
  }

  private enqueue(state: GuildState, run: () => Promise<void>): Promise<void> {
    const result = state.queue.then(run);
    state.queue = result.catch(() => {});
    return result;
  }

  private change(guildId: string, edit: (links: Map<string, Link>) => void): void {
    const state = this.states.get(guildId);
    if (!state?.snapshot) return;
    const edited = (links: Links): Links => {
      const copy = new Map(links);
      edit(copy);
      return copy;
    };
    const { settled, latest, latestAt } = state.snapshot;
    state.snapshot = { settled: edited(settled), latest: edited(latest), latestAt };
  }

  private async read(guild: Guild, state: GuildState): Promise<Links> {
    const invites = await guild.invites.fetch({ cache: false });
    const links = new Map(invites.map((invite) => [invite.code, toLink(invite)]));
    if (!guild.vanityURLCode) return links;
    try {
      const { code, uses } = await guild.fetchVanityData();
      if (code) {
        links.set(code, { uses, maxUses: 0, inviterId: null, expiresAt: null, vanity: true });
      }
    } catch (error) {
      logger.debug({ err: error, guildId: guild.id }, 'Lien personnalisé impossible à lire');
      // Garder l'ancien total : la prochaine lecture serait sinon comparée à rien.
      const old = state.snapshot?.latest.get(guild.vanityURLCode);
      if (old) links.set(guild.vanityURLCode, old);
    }
    return links;
  }

  private async explain(guild: Guild, state: GuildState, joins: GuildState['joins']) {
    let found: { code: string | null; link: Link | null } = { code: null, link: null };
    try {
      const links = await this.read(guild, state);
      const now = Date.now();
      // Lu seulement ici : une invitation a pu être créée ou supprimée pendant l'attente.
      if (state.snapshot) {
        const at = Math.min(...joins.map((join) => join.at));
        const { next, ...result } = resolveArrivals(state.snapshot, links, {
          count: joins.length,
          at,
          now,
        });
        found = result;
        state.snapshot = next;
      } else {
        state.snapshot = refreshSnapshot(undefined, links, now);
      }
    } catch (error) {
      logger.warn({ err: error, guildId: guild.id }, 'Invitations impossibles à lire');
      // Ces arrivées resteraient sinon à expliquer, et seraient attribuées aux suivantes.
      state.snapshot = undefined;
    }

    // Un membre reparti et revenu pendant l'attente n'a qu'une arrivée.
    const members = [...new Map(joins.map(({ member }) => [member.id, member])).values()];
    const arrivals = members.map((member): NewArrival => ({
      userId: member.id,
      createdAt: member.user.createdAt,
      joinedAt: member.joinedAt ?? new Date(),
      code: found.code,
      inviterId: found.link?.inviterId ?? null,
    }));
    await recordArrivals(guild.id, arrivals, (userId) => guild.members.cache.has(userId));
    await logArrivals(guild, arrivals, found.link);
  }
}

export const inviteTracker = new InviteTracker();
