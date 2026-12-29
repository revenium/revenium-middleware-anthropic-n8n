const KEY_PARTS = {
  'first characters': 'plainly-',
  'part before': 'invented-value',
  'part after': 'nothing-real-here',
};

export const fakeKey = (separator: string): string =>
  `${KEY_PARTS['first characters']}${KEY_PARTS['part before']}${separator}${KEY_PARTS['part after']}`;

export const leakedKeyParts = (text: string): string[] =>
  Object.entries(KEY_PARTS)
    .filter(([, part]) => text.includes(part))
    .map(([name]) => name);

export const refusalOf = (keyType: string): string =>
  `Invalid ${keyType}: it is blank, or it contains a line break or another character that cannot be sent. Copy the key again.`;

export const UNRECORDED_USAGE_WARNING =
  'Revenium usage is not being recorded: the Revenium API key is blank or holds a character that cannot be sent. Copy the key again.';

export const hidingFailure = async <T>(run: () => T): Promise<Awaited<T>> => {
  try {
    return await run();
  } catch {
    throw new Error('refused');
  }
};
