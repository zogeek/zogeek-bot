import { randomUUID } from 'node:crypto';

import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  Collection,
  ComponentType,
  ContextMenuCommandBuilder,
  DiscordAPIError,
  HTTPError,
  MessageFlags,
  SlashCommandBuilder,
  type EmbedBuilder,
  type Interaction,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import { customId, parseCustomId } from '../src/core/custom-id';
import { UserError } from '../src/core/errors';
import { findGuildId, runListener } from '../src/core/events';
import {
  getGuildSettings,
  isModuleEnabled,
  setModuleEnabled,
  updateGuildConfig,
} from '../src/core/guild-settings';
import { createInteractionHandler } from '../src/core/interactions';
import { defineEvent, type BotModule, type Command, type MessageAction } from '../src/core/module';
import { BurstLimiter, RateLimiter } from '../src/core/rate-limiter';
import { Registry } from '../src/core/registry';
import { formatDuration } from '../src/lib/format';
import { modules } from '../src/modules';
import { snowflake } from './helpers';

const makeModule = (overrides: Partial<BotModule> = {}): BotModule => ({
  name: 'demo',
  label: 'Démo',
  emoji: '🧪',
  description: 'Test',
  ...overrides,
});
const makeCommand = (execute: Command['execute'], extra: Partial<Command> = {}): Command => ({
  data: new SlashCommandBuilder().setName('demo').setDescription('Test'),
  cooldownSeconds: 0,
  execute,
  ...extra,
});

/** Imite juste assez une interaction Discord pour le répartiteur. */
function fakeInteraction(
  kind: 'command' | 'button' | 'messageAction' | 'modal',
  overrides: Record<string, unknown> = {},
) {
  const fake = {
    commandName: 'demo',
    guildId: snowflake(),
    user: { id: snowflake() },
    appPermissions: { missing: () => [] as string[] },
    deferred: false,
    replied: false,
    ephemeral: null as boolean | null,
    isAutocomplete: () => false,
    isRepliable: () => true,
    inCachedGuild: () => true,
    isChatInputCommand: () => kind === 'command',
    isMessageContextMenuCommand: () => kind === 'messageAction',
    isButton: () => kind === 'button',
    isAnySelectMenu: () => false,
    isModalSubmit: () => kind === 'modal',
    options: { data: [] as unknown[] },
    reply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
    followUp: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
  return { fake, interaction: fake as unknown as Interaction };
}
const handle = (module: BotModule, interaction: Interaction) =>
  createInteractionHandler(new Registry([module]))(interaction);

describe('Registry', () => {
  it('accepte les vrais modules et réserve les commandes aux serveurs', () => {
    const payload = new Registry(modules).commandsPayload();
    expect(payload.map((command) => command.name)).toContain('withdraw');
    expect(payload.every((command) => command.contexts?.join() === '0')).toBe(true);
  });

  it('refuse les doublons', () => {
    const command = makeCommand(() => Promise.resolve());
    expect(() => new Registry([makeModule({ commands: [command, command] })])).toThrow('double');
  });
});

describe('interactions', () => {
  it('lance une action de message avec les mêmes vérifications qu’une commande', async () => {
    const execute = vi.fn(() => Promise.resolve());
    const action: MessageAction = {
      data: new ContextMenuCommandBuilder().setName('demo').setType(ApplicationCommandType.Message),
      description: 'Test',
      cooldownSeconds: 60,
      execute,
    };
    const { fake, interaction } = fakeInteraction('messageAction');
    const run = createInteractionHandler(new Registry([makeModule({ messageActions: [action] })]));
    await run(interaction);
    expect(execute).toHaveBeenCalledOnce();
    await run(interaction);
    expect(execute).toHaveBeenCalledOnce();
    expect(fake.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('Doucement') as string }),
    );

    await setModuleEnabled(fake.guildId, 'demo', false);
    const blocked = fakeInteraction('messageAction', { guildId: fake.guildId });
    await run(blocked.interaction);
    expect(execute).toHaveBeenCalledOnce();
    expect(blocked.fake.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('désactivé') as string }),
    );
  });

  it("montre le message d'une UserError en privé", async () => {
    const command = makeCommand(() => Promise.reject(new UserError('Pas assez')));
    const { fake, interaction } = fakeInteraction('command');
    await handle(makeModule({ commands: [command] }), interaction);
    expect(fake.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: '❌ Pas assez', flags: MessageFlags.Ephemeral }),
    );
  });

  it("cache le détail d'une erreur imprévue", async () => {
    const command = makeCommand(() => Promise.reject(new Error('mot de passe SQL')));
    const { fake, interaction } = fakeInteraction('command', { deferred: true, ephemeral: false });
    await handle(makeModule({ commands: [command] }), interaction);
    expect(fake.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringMatching(/Référence : `[0-9a-f]{8}`$/) as string,
      }),
    );
  });

  it('explique un refus de Discord au lieu de parler d’une erreur du bot', async () => {
    const refusal = (code: number, status: number) =>
      new DiscordAPIError({ code, message: 'détail' }, code, status, 'POST', '', {});
    const shown = async (error: Error) => {
      const command = makeCommand(() => Promise.reject(error));
      const { fake, interaction } = fakeInteraction('command');
      await handle(makeModule({ commands: [command] }), interaction);
      const [message] = fake.reply.mock.calls[0] as unknown as [{ content: string }];
      expect(message.content).toMatch(/Référence : `[0-9a-f]{8}`$/);
      expect(message.content).not.toContain('détail');
      return message.content;
    };
    expect(await shown(refusal(50013, 403))).toContain('mon rôle est trop bas');
    expect(await shown(refusal(10003, 404))).toContain('ne trouve plus le salon');
    expect(await shown(refusal(30013, 400))).toContain('nombre maximum de salons');
    expect(await shown(refusal(60003, 401))).toContain('deux facteurs');
    expect(await shown(refusal(30035, 400))).toContain('maximum de bannissements');
    expect(await shown(refusal(0, 503))).toContain('Discord a un problème');
    expect(await shown(new HTTPError(502, 'Bad Gateway', 'POST', '', {}))).toContain(
      'Discord a un problème',
    );
    // Requête mal formée : c'est bien un défaut du bot.
    expect(await shown(refusal(50035, 400))).toContain('erreur est survenue de mon côté');
  });

  it("n'écrase pas le message d'origine après un deferUpdate", async () => {
    const execute = () => Promise.reject(new UserError('Terminé'));
    const module = makeModule({ components: [{ kind: 'button', id: 'join', execute }] });
    const { fake, interaction } = fakeInteraction('button', {
      customId: 'demo:join:42',
      deferred: true,
    });
    await handle(module, interaction);
    expect(fake.editReply).not.toHaveBeenCalled();
    expect(fake.followUp).toHaveBeenCalledOnce();
  });

  it('transmet les arguments du customId et ignore les composants temporaires', async () => {
    const execute = vi.fn(() => Promise.resolve());
    const module = makeModule({ components: [{ kind: 'button', id: 'join', execute }] });
    const known = fakeInteraction('button', { customId: customId('demo', 'join', 42, 'x') });
    await handle(module, known.interaction);
    expect(execute).toHaveBeenCalledWith(known.fake, ['42', 'x']);

    const temporary = fakeInteraction('button', { customId: 'page-suivante' });
    await handle(module, temporary.interaction);
    expect(temporary.fake.reply).not.toHaveBeenCalled();
  });

  it('limite les clics répétés sur les boutons, membre par membre', async () => {
    const execute = vi.fn(() => Promise.resolve());
    const module = makeModule({ components: [{ kind: 'button', id: 'join', execute }] });
    const handler = createInteractionHandler(new Registry([module]));
    const guildId = snowflake();
    const spammer = { id: snowflake() };
    const click = (user: { id: string }, target: number) =>
      fakeInteraction('button', { customId: `demo:join:${target}`, guildId, user });

    // Changer de bouton ne suffit pas à contourner la limite.
    const clicks = Array.from({ length: 20 }, (_, i) => click(spammer, i));
    for (const { interaction } of clicks) await handler(interaction);
    expect(execute).toHaveBeenCalledTimes(5);
    expect(clicks.at(-1)?.fake.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('Doucement') as string }),
    );
    await handler(click({ id: snowflake() }, 1).interaction);
    expect(execute).toHaveBeenCalledTimes(6);
  });

  it('bloque un module désactivé, le spam et les permissions manquantes', async () => {
    const execute = vi.fn(() => Promise.resolve());
    const module = makeModule({ commands: [makeCommand(execute, { cooldownSeconds: 60 })] });
    const handler = createInteractionHandler(new Registry([module]));

    const off = fakeInteraction('command');
    await setModuleEnabled(off.fake.guildId, 'demo', false);
    await handler(off.interaction);
    expect(off.fake.reply).toHaveBeenCalledOnce();

    const denied = fakeInteraction('command', {
      appPermissions: { missing: () => ['BanMembers'] },
    });
    await handler(denied.interaction);
    expect(execute).not.toHaveBeenCalled();

    const user = fakeInteraction('command');
    await handler(user.interaction);
    await handler(user.interaction);
    expect(execute).toHaveBeenCalledOnce();
  });
});

describe('texte rendu après un refus', () => {
  const { String: Text, Subcommand } = ApplicationCommandOptionType;
  const long = 'Bienvenue {membre} ! Lis les règles, puis choisis tes rôles.';
  const message = { name: 'text', type: Text, value: long };
  /** Texte rendu, ou `undefined`. */
  const returned = (mock: { mock: { calls: unknown[][] } }) => {
    const [reply] = mock.mock.calls.at(-1) as [{ embeds?: EmbedBuilder[] }];
    return reply.embeds?.[0]?.data.description;
  };

  it('rend la longue option d’une sous-commande, sans les choix de liste', async () => {
    const command = makeCommand(() => Promise.reject(new UserError('Salon fermé')));
    const id = { name: 'item', type: Text, value: randomUUID() };
    const data = [{ name: 'message', type: Subcommand, options: [id, message] }];
    const { fake, interaction } = fakeInteraction('command', { options: { data } });
    await handle(makeModule({ commands: [command] }), interaction);
    expect(returned(fake.reply)).toBe(long);

    const short = fakeInteraction('command', { options: { data: [id] } });
    await handle(makeModule({ commands: [command] }), short.interaction);
    expect(returned(short.fake.reply)).toBeUndefined();
  });

  it('le rend aussi quand l’anti-spam arrête la commande', async () => {
    const command = makeCommand(() => Promise.resolve(), { cooldownSeconds: 60 });
    const handler = createInteractionHandler(new Registry([makeModule({ commands: [command] })]));
    const { fake, interaction } = fakeInteraction('command', { options: { data: [message] } });
    await handler(interaction);
    expect(fake.reply).not.toHaveBeenCalled();
    await handler(interaction);
    expect(returned(fake.reply)).toBe(long);
  });

  it('rend un formulaire si le module est désactivé ou si Discord est en panne', async () => {
    const fields = new Collection<string, unknown>([
      ['name', { type: ComponentType.TextInput, value: 'Règles' }],
      ['vide', { type: ComponentType.TextInput, value: '' }],
      ['content', { type: ComponentType.TextInput, value: 'é'.repeat(4000) }],
    ]);
    const form = { customId: 'demo:create', fields: { fields } };
    const execute = () => Promise.reject(new HTTPError(503, 'Panne', 'POST', '', {}));
    const module = makeModule({ components: [{ kind: 'modal', id: 'create', execute }] });
    const down = fakeInteraction('modal', { ...form, deferred: true, ephemeral: true });
    await handle(module, down.interaction);
    expect(returned(down.fake.editReply)).toBe(`Règles\n\n${'é'.repeat(4000)}`);

    const off = fakeInteraction('modal', form);
    await setModuleEnabled(off.fake.guildId, 'demo', false);
    await handle(module, off.interaction);
    expect(returned(off.fake.reply)).toContain('Règles');
  });

  it('ne le montre pas à tous, ni après une réponse déjà donnée', async () => {
    const command = makeCommand(() => Promise.reject(new UserError('Refusé')));
    const options = { data: [message] };
    const open = fakeInteraction('command', { options, deferred: true, ephemeral: false });
    await handle(makeModule({ commands: [command] }), open.interaction);
    expect(returned(open.fake.editReply)).toBeUndefined();
    // La raison d'un /ban refusé au dernier moment : rendue à son auteur seul.
    expect(returned(open.fake.followUp)).toBe(long);
    expect(open.fake.followUp).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ flags: MessageFlags.Ephemeral }),
    );
    const done = fakeInteraction('command', { options, replied: true, ephemeral: true });
    await handle(makeModule({ commands: [command] }), done.interaction);
    expect(returned(done.fake.followUp)).toBeUndefined();
  });
});

describe('réglages par serveur', () => {
  it('désactive et réactive un module, sauf les modules essentiels', async () => {
    const guildId = snowflake();
    const module = makeModule();
    expect(await isModuleEnabled(guildId, module)).toBe(true);
    await setModuleEnabled(guildId, 'demo', false);
    expect(await isModuleEnabled(guildId, module)).toBe(false);
    expect(await isModuleEnabled(guildId, { ...module, core: true })).toBe(true);
    await setModuleEnabled(guildId, 'demo', true);
    expect(await isModuleEnabled(guildId, module)).toBe(true);
  });

  it('voit tout de suite une modification de la configuration', async () => {
    const guildId = snowflake();
    expect((await getGuildSettings(guildId)).config.dailyAmount).toBe(500);
    await updateGuildConfig(guildId, { dailyAmount: 42 });
    expect((await getGuildSettings(guildId)).config.dailyAmount).toBe(42);
  });
});

describe('événements', () => {
  it('ignore un serveur où le module est désactivé et absorbe les erreurs', async () => {
    const guildId = snowflake();
    const execute = vi.fn(() => Promise.reject(new Error('boum')));
    const listener = defineEvent({ event: 'messageCreate', execute });
    await runListener(makeModule(), listener, [{ guildId }]);
    expect(execute).toHaveBeenCalledOnce();

    await setModuleEnabled(guildId, 'demo', false);
    await runListener(makeModule(), listener, [{ guildId }]);
    expect(execute).toHaveBeenCalledOnce();
  });

  it('retrouve le serveur selon la forme des arguments', () => {
    expect(findGuildId([{ guildId: 'a' }])).toBe('a');
    expect(findGuildId([{ guild: { id: 'b' } }])).toBe('b');
    expect(findGuildId([{ message: { guildId: 'c' } }, {}])).toBe('c');
    expect(findGuildId([{ id: 'd', memberCount: 3 }])).toBe('d');
    expect(findGuildId([{ id: 'message-prive', guildId: null }])).toBeNull();
  });
});

describe('outils', () => {
  it('construit et relit les customId', () => {
    expect(parseCustomId(customId('tickets', 'close', 7))).toEqual({
      module: 'tickets',
      id: 'close',
      args: ['7'],
    });
    expect(() => customId('a', 'b', 'c:d')).toThrow();
    expect(() => customId('a', 'b', 'x'.repeat(100))).toThrow('trop long');
  });

  it('limite le spam puis laisse repasser', () => {
    const limiter = new RateLimiter();
    expect(limiter.hit('k', 1000, 0)).toBe(0);
    expect(limiter.hit('k', 1000, 400)).toBe(600);
    expect(limiter.hit('k', 1000, 1000)).toBe(0);
  });

  it('autorise une rafale, puis laisse repasser quand elle est ancienne', () => {
    const limiter = new BurstLimiter(2, 1000);
    expect(limiter.hit('k', 0)).toBe(0);
    expect(limiter.hit('k', 300)).toBe(0);
    expect(limiter.hit('k', 400)).toBe(600);
    expect(limiter.hit('autre', 400)).toBe(0);
    expect(limiter.hit('k', 1000)).toBe(0);
    expect(limiter.hit('k', 1100)).toBe(200);
  });

  it('formate les durées', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(400)).toBe('1s');
    expect(formatDuration(((25 * 60 + 5) * 60 + 3) * 1000)).toBe('1j 1h 5m 3s');
  });
});
