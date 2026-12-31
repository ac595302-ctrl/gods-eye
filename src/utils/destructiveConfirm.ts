export const DESTRUCTIVE_CONFIRM_PHRASE = 'DELETE';

export function isDestructiveConfirmMatch(value: string) {
  return value.trim().toUpperCase() === DESTRUCTIVE_CONFIRM_PHRASE;
}
