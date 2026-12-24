import { DiscordAPIError } from 'discord.js';
import pino from 'pino';
import { describe, expect, it } from 'vitest';

import { serializers } from '../src/core/logger';

function write(err: unknown): string {
  let output = '';
  pino({ serializers }, { write: (line: string) => (output += line) }).error({ err }, 'Échec');
  return output;
}
const discordError = (url: string) =>
  new DiscordAPIError({ code: 10062, message: 'Unknown interaction' }, 10062, 404, 'POST', url, {
    files: [{ name: 'ticket.txt', data: Buffer.from('fichier-prive') }],
    body: { content: 'message-prive' },
  });

describe('logs', () => {
  it.each([
    'https://discord.com/api/v10/interactions/123/jeton-secret/callback?with_response=false',
    'https://discord.com/api/v10/webhooks/123/jeton-secret/messages/@original',
    'https://discord.com/api/v10/webhooks/123/jeton-secret',
  ])("n'écrit ni jeton d'interaction ni contenu de message (%s)", (url) => {
    for (const error of [discordError(url), new AggregateError([discordError(url)])]) {
      const output = write(error);
      expect(output).toContain('Unknown interaction');
      expect(output).not.toContain('jeton-secret');
      expect(output).not.toContain('message-prive');
      expect(output).not.toContain('requestBody');
    }
  });

  it('garde ce qui sert à comprendre une erreur', () => {
    const output = write(discordError('https://discord.com/api/v10/channels/42/messages'));
    expect(output).toContain('channels/42/messages');
    expect(output).toContain('10062');
    expect(write(new Error('base injoignable'))).toContain('base injoignable');
    expect(write('texte')).toContain('texte');
  });
});
