/** Standard embedded error packets, independent of any removed provider. */
export function getEmbeddedOpenAIProviderError(payload: unknown) {
  const error = (payload as any)?.error;
  if (!error) return null;
  const status = Number(error?.status || error?.code);
  return {
    message: String(
      error?.message || error || "OpenAI-compatible provider returned an error",
    ),
    status:
      Number.isFinite(status) && status >= 400 && status <= 599 ? status : 502,
  };
}
