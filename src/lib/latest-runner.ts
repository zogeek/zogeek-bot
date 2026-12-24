/**
 * Lance une action à la fois par clé. Les demandes faites pendant qu'elle tourne sont regroupées
 * en une seule exécution suivante : la dernière voit donc toujours l'état le plus récent.
 */
export class LatestRunner {
  private readonly current = new Map<string, Promise<void>>();
  private readonly next = new Map<string, Promise<void>>();

  run(key: string, action: () => Promise<void>): Promise<void> {
    const waiting = this.next.get(key);
    if (waiting) return waiting;
    const running = this.current.get(key);
    if (!running) return this.start(key, action);

    const follow = () => {
      this.next.delete(key);
      return this.start(key, action);
    };
    const queued = running.then(follow, follow);
    this.next.set(key, queued);
    return queued;
  }

  private start(key: string, action: () => Promise<void>): Promise<void> {
    const execution = action().finally(() => this.current.delete(key));
    this.current.set(key, execution);
    return execution;
  }
}
