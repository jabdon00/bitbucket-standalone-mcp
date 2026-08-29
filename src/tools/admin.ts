import type { AnyToolDefinition } from "./types.js"

export const getApplicationProperties: AnyToolDefinition = {
  name: "bb_application_properties",
  title: "Get server-wide properties",
  description:
    "Read server-wide application properties (read-only; modifications require admin). Useful for confirming connectivity and server version.",
  inputSchema: {
    type: "object",
    properties: {}
  },
  async run(client) {
    const r = await client.request<Record<string, unknown>>("GET", "/application-properties")
    return [
      {
        type: "text",
        text: JSON.stringify(
          {
            version: r.version,
            buildNumber: r.buildNumber,
            buildDate: r.buildDate,
            displayName: r.displayName,
            jdbcDriverClass: r.jdbcDriverClass,
            anonymousAccessEnabled: r.anonymousAccessEnabled,
            allowAnonymousAccessTo: r.allowAnonymousAccessTo
          },
          null,
          2
        )
      }
    ]
  }
}
