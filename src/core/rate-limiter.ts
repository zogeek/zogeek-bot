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
