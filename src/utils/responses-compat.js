// Compatibility fix for some models served through LiteLLM (for example the newer Claude models).
// They return "reasoning" blocks without a `summary` list, and the OpenAI Agents SDK crashes on that
// ("Cannot read properties of undefined (reading 'map')").
// This wraps fetch and adds an empty `summary: []` where it is missing.
// Responses that already look right are returned untouched.

const originalFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const response = await originalFetch(input, init);
  const url = typeof input === "string" ? input : input?.url ?? String(input);

  if (!url.includes("/responses")) return response;
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !type.includes("application/json")) return response;

  let text;
  try {
    text = await response.clone().text();
    const body = JSON.parse(text);
    const output = body?.output;
    if (!Array.isArray(output)) return response;

    let changed = false;
    for (const item of output) {
      if (item?.type === "reasoning" && !Array.isArray(item.summary)) {
        item.summary = [];
        changed = true;
      }
    }
    if (!changed) return response;

    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(JSON.stringify(body), {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch {
    return response;
  }
};
