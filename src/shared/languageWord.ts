const names = new Intl.DisplayNames(['en'], { type: 'language' });
/** "de" as a person says it: "German". A code that has no name stays as it is. */
export const languageWord = (code: string) => { try { return names.of(code) || code.toUpperCase(); } catch { return code.toUpperCase(); } };
