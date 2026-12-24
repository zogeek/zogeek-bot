/** Laisse passer `slots` actions à la fois. Les autres attendent leur tour, dans l'ordre. */
export class Semaphore {
  private readonly waiting: (() => void)[] = [];

  constructor(private slots: number) {}

  async run<T>(action: () => Promise<T>): Promise<T> {
    if (this.slots > 0) this.slots--;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await action();
    } finally {
      // Donner la place directement au suivant : personne ne peut la prendre entre-temps.
      const next = this.waiting.shift();
      if (next) next();
      else this.slots++;
    }
  }
}
