import type { AnyToolDefinition } from "./types.js"

export const listCommitBuilds: AnyToolDefinition = {
  name: "bb_list_commit_builds",
  title: "List builds for a commit",
  description:
    "List build statuses for a commit (from CI providers reporting to Bitbucket). Each build: key, state (SUCCESS/FAILED/RUNNING/QUEUED), and URL.",
  inputSchema: {
    type: "object",
    required: ["projectKey", "repoSlug", "commitId"],
    properties: {
      projectKey: { type: "string" },
      repoSlug: { type: "string" },
      commitId: { type: "string", description: "Commit SHA" }
    }
  },
  async run(client, input) {
    const r = await client.list<any>(
      `/projects/${input.projectKey}/repos/${input.repoSlug}/commits/${String(input.commitId)}/builds`
    )
    return [
      {
        type: "text",
        text: JSON.stringify(
          r.values.map((b: any) => ({
            key: b.key,
            name: b.name,
            state: b.state,
            url: b.url
          })),
          null,
          2
        )
      }
    ]
  }
}
