/** Send the provider's signed request back unchanged when continuing the browser flow. */
export async function continueAuthorization(
  endpoint: string,
  fields: Record<string, unknown>,
) {
  try {
    const response = await fetch("/api/mcp-auth/" + endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...fields,
        oauth_query: location.search.slice(1),
      }),
    });
    const result = (await response.json()) as {
      url?: string;
      redirect_uri?: string;
    };
    const next = result.url ?? result.redirect_uri;
    if (response.ok && next) {
      location.assign(next);
      return;
    }
  } catch {
    /* Show a retry message for transport failures as well. */
  }
  document.querySelector("[role=alert]")!.textContent =
    "Authorization failed. Start again from your client.";
}
