export const CONFIGURABLE_PROVIDERS = ["gemini", "groq", "openrouter"] as const;
export type ConfigurableProvider =
  | (typeof CONFIGURABLE_PROVIDERS)[number]
  | "unconfigured";
/** Retired/unknown selections never acquire a different provider's credentials. */
export function normalizeProviderSelection(
  value: unknown,
): ConfigurableProvider {
  if (value === undefined || value === null || value === "") return "gemini";
  if (value === "routeway") return "openrouter"; // Existing, intentional rename migration.
  return CONFIGURABLE_PROVIDERS.includes(value as any)
    ? (value as ConfigurableProvider)
    : "unconfigured";
}
