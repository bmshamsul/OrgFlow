/**
 * Which edits are still unsaved. Every edit in a form field takes the next number; every
 * successful change sent to the server (anything but a read) records one too. A form screen is
 * dirty while its last edit is newer than the last save, so no screen has to say "saved".
 */
let counter = 0;
let saved = 0;
const listeners = new Set<() => void>();

export const nextEdit = (): number => ++counter;
export const markSaved = (): void => {
  saved = ++counter;
  listeners.forEach((listener) => listener());
};
export const lastSaved = (): number => saved;
export const onSaved = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
