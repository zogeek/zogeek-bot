const SWEEP_THRESHOLD = 5_000;

/** Anti-spam en mémoire. Les délais liés au jeu (daily, work) sont en base. */
export class RateLimiter {
  private readonly expirations = new Map<string, number>();

  /** Renvoie 0 si l'action est acceptée, sinon le temps d'attente en ms. */
  hit(key: string, durationMs: number, now = Date.now()): number {
    const expiresAt = this.expirations.get(key) ?? 0;
    if (expiresAt > now) return expiresAt - now;

    if (this.expirations.size >= SWEEP_THRESHOLD) this.sweep(now);
    this.expirations.set(key, now + durationMs);
    return 0;
  }

  private sweep(now: number): void {
    for (const [key, expiresAt] of this.expirations) {
      if (expiresAt <= now) this.expirations.delete(key);
    }
  }
}

/** Accepte une rafale de `limit` actions par période, pour les clics sur les boutons. */
export class BurstLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Renvoie 0 si l'action est acceptée, sinon le temps d'attente en ms. */
  hit(key: string, now = Date.now()): number {
    const recent = (this.hits.get(key) ?? []).filter((at) => at + this.windowMs > now);
    const [oldest] = recent;
    if (oldest !== undefined && recent.length >= this.limit) return oldest + this.windowMs - now;

    if (this.hits.size >= SWEEP_THRESHOLD) this.sweep(now);
    this.hits.set(key, [...recent, now]);
    return 0;
  }

  private sweep(now: number): void {
    for (const [key, times] of this.hits) {
      if ((times.at(-1) ?? 0) + this.windowMs <= now) this.hits.delete(key);
    }
  }
}
