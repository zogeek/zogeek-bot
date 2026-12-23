/**
 * Erreur prévue, dont le message (en français) est montré tel quel à l'utilisateur.
 * Toute autre erreur est journalisée et remplacée par un message générique.
 */
export class UserError extends Error {
  constructor(
    message: string,
    readonly emoji = '❌',
  ) {
    super(message);
    this.name = 'UserError';
  }
}
