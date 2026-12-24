/** Durée pendant laquelle les arrivées restent bloquées après la dernière alerte. */
export const RAID_LOCK_MS = 5 * 60_000;

interface State {
  recent: { userId: string; at: number }[];
  lockedUntil: number;
  /** Comptes déjà expulsés pendant ce blocage. */
  kicked: Set<string>;
}

/** Repère les arrivées en masse, en mémoire et par serveur. */
export class RaidDetector {
  private readonly guilds = new Map<string, State>();

  /**
   * Note une arrivée. Renvoie les membres à expulser : personne en temps normal,
   * tous ceux de la vague quand le seuil est atteint, puis chaque nouvel arrivant.
   */
  join(
    guildId: string,
    userId: string,
    limit: { joins: number; seconds: number },
    now = Date.now(),
  ): { started: boolean; kick: string[] } {
    const state = this.guilds.get(guildId) ?? {
      recent: [],
      lockedUntil: 0,
      kicked: new Set<string>(),
    };
    this.guilds.set(guildId, state);

    if (state.lockedUntil > now) {
      // Sinon, un seul compte qui revient sans cesse fermerait le serveur aux autres.
      if (!state.kicked.has(userId)) state.lockedUntil = now + RAID_LOCK_MS;
      state.kicked.add(userId);
      return { started: false, kick: [userId] };
    }
    const since = now - limit.seconds * 1000;
    // Un membre qui part et revient ne compte qu'une fois.
    state.recent = state.recent.filter((entry) => entry.at > since && entry.userId !== userId);
    state.recent.push({ userId, at: now });
    if (state.recent.length < limit.joins) return { started: false, kick: [] };

    const kick = state.recent.map((entry) => entry.userId);
    state.recent = [];
    state.kicked = new Set(kick);
    state.lockedUntil = now + RAID_LOCK_MS;
    return { started: true, kick };
  }

  /** Lève le blocage, par exemple après une fausse alerte. */
  reset(guildId: string): void {
    this.guilds.delete(guildId);
  }
}
