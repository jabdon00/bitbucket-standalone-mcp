import type { AnyToolDefinition } from "./types.js"

const repoBase = (p: unknown, s: unknown) => `/projects/${p}/repos/${s}`

export const getCommit: AnyToolDefinition = {
  name: "bb_get_commit",
  title: "Get commit details",
  description:
    "Get details for a single commit: message, author, date, parents, and relevant PRs. 'slug' can be a full SHA, short SHA, or 'HEAD'.",
  inputSchema: {
    type: "object",
    required: ["projectKey", "repoSlug", "commitId"],
    properties: {
      projectKey: { type: "string" },
      repoSlug: { type: "string" },
      commitId: { type: "string", description: "Commit SHA (full or short) or 'HEAD'" }
    }
  },
  async run(client, input) {
    const commitId = String(input.commitId)
    const r = await client.request<any>(
      "GET",
      `${repoBase(input.projectKey, input.repoSlug)}/commits/${commitId}`
    )
    return [
      {
        type: "text",
        text: JSON.stringify(
          {
            id: r.id,
            shortId: r.displayId ?? r.shortId,
            date: r.date,
            message: r.message,
            author: r.author?.displayName ?? r.author?.name,
            parents: r.parents?.map((p: any) => p.id) ?? []
          },
          null,
          2
        )
      }
    ]
  }
}

export const listCommits: AnyToolDefinition = {
  name: "bb_list_commits",
  title: "List commits on a branch",
  description:
    "List commits on a branch in newest-to-oldest order. Each: short SHA, full SHA, message, author, date. 'branch' defaults to default branch. Paginated.",
  inputSchema: {
    type: "object",
    required: ["projectKey", "repoSlug"],
    properties: {
      projectKey: { type: "string" },
      repoSlug: { type: "string" },
      branch: { type: "string", description: "Branch name (default = default branch)" },
      limit: { type: "number", minimum: 1, maximum: 100 },
      start: { type: "number", minimum: 0 }
    }
  },
  async run(client, input) {
    const branch =
      (input.branch as string) ??
      (await client.request<any>("GET", repoBase(input.projectKey, input.repoSlug))).defaultBranch?.name
    const r = await client.list<any>(
      `${repoBase(input.projectKey, input.repoSlug)}/commits`,
      { until: branch, limit: input.limit, start: input.start }
    )
    return [
      {
        type: "text",
        text: JSON.stringify(
          r.values.map((c: any) => ({
            shortId: c.displayId ?? c.shortId,
            id: c.id,
            message: c.message,
            author: c.author?.displayName ?? c.author?.name,
            date: c.date
          })),
          null,
          2
        )
      }
    ]
  }
}

export const getCommitDiff: AnyToolDefinition = {
  name: "bb_get_commit_diff",
  title: "Get a commit's diff",
  description: "Get the raw diff introduced by a single commit (the changes the commit makes relative to its parent).",
  inputSchema: {
    type: "object",
    required: ["projectKey", "repoSlug", "commitId"],
    properties: {
      projectKey: { type: "string" },
      repoSlug: { type: "string" },
      commitId: { type: "string", description: "Full commit SHA" }
    }
  },
  async run(client, input) {
    const commitId = String(input.commitId)
    const r = await client.request<any>(
      "GET",
      `${repoBase(input.projectKey, input.repoSlug)}/commits/${commitId}/diff`
    )
    return [
      {
        type: "text",
        text: JSON.stringify(
          (r.diffs ?? []).map((f: any) => ({
            srcPath: f.srcPath,
            dstPath: f.dstPath,
            status: f.status,
            diff: f.diff
          }))
        )
      }
    ]
  }
}

export const getCommitParents: AnyToolDefinition = {
  name: "bb_get_commit_parents",
  title: "Get a commit's parent commits",
  description: "Get the parent commits of a commit (usually one; two for a merge commit).",
  inputSchema: {
    type: "object",
    required: ["projectKey", "repoSlug", "commitId"],
    properties: {
      projectKey: { type: "string" },
      repoSlug: { type: "string" },
      commitId: { type: "string" }
    }
  },
  async run(client, input) {
    // This server doesn't expose /commits/<id>/parents; we read the 'parents'
    // array on the commit object itself.
    const commitId = String(input.commitId)
    const commit = await client.request<any>(
      "GET",
      `${repoBase(input.projectKey, input.repoSlug)}/commits/${commitId}`
    )
    const parents = commit.parents ?? []
    return [
      {
        type: "text",
        text: JSON.stringify(
          parents.map((p: any) => ({ id: p.id, shortId: p.displayId ?? p.shortId })),
          null,
          2
        )
      }
    ]
  }
}
