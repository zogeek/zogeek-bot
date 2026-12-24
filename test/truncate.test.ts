import { describe, expect, it } from 'vitest';

import { truncate } from '../src/lib/format';
import { fillName } from '../src/modules/voice/voice.channel';

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/;

describe('textes trop longs', () => {
  it('ne coupe jamais un emoji en deux', () => {
    for (const max of [9, 10]) {
      const text = truncate('😀'.repeat(20), max);
      expect(text).not.toMatch(LONE_SURROGATE);
      expect(text.length).toBeLessThanOrEqual(max);
    }
    const member = { displayName: '😀'.repeat(16) } as Parameters<typeof fillName>[1];
    expect(fillName('a{pseudo}{pseudo}{pseudo}{pseudo}', member)).not.toMatch(LONE_SURROGATE);
  });
});
