const SEPARATOR = ':';
const MAX_LENGTH = 100;

/** Construit le customId d'un composant : `module:id:arg1:arg2`. */
export function customId(module: string, id: string, ...args: (string | number)[]): string {
  const parts = [module, id, ...args.map(String)];
  if (parts.some((part) => part.includes(SEPARATOR))) {
    throw new Error(
      `Un customId ne peut pas contenir « ${SEPARATOR} » dans ses parties : ${parts}`,
    );
  }
  const value = parts.join(SEPARATOR);
  if (value.length > MAX_LENGTH) {
    throw new Error(`customId trop long (${value.length}/${MAX_LENGTH}) : ${value}`);
  }
  return value;
}

export function parseCustomId(value: string): { module: string; id: string; args: string[] } {
  const [module = '', id = '', ...args] = value.split(SEPARATOR);
  return { module, id, args };
}
