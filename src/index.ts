#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"
import { BitbucketClient, readEnv } from "./client.js"
import {
  getApplicationProperties
} from "./tools/admin.js"
import { detectRepo } from "./tools/detect.js"
import {
  listBranches,
  getBranch,
  createBranch,
  deleteBranch
} from "./tools/branches.js"
import {
  getCommit,
  listCommits,
  getCommitDiff,
  getCommitParents
} from "./tools/commits.js"
import {
  listPullRequestComments,
  createPullRequestComment,
  updateComment,
  deleteComment,
  resolveComment
} from "./tools/comments.js"
import {
  getDiff,
  getDiffSummary,
  getPullRequestDiff,
  getPullRequestDiffSummary
} from "./tools/diffs.js"
import {
  listDirectory,
  getFile,
  rawFile,
  getFileMetadata,
  createFile,
  updateFile,
  deleteFile
} from "./tools/files.js"
import { listCommitBuilds } from "./tools/pipelines.js"
import {
  listPullRequests,
  getPullRequest,
  createPullRequest,
  updatePullRequest,
  mergePullRequest,
  declinePullRequest,
  approvePullRequest,
  unapprovePullRequest
} from "./tools/pull-requests.js"
import {
  listProjects,
  listRepositories,
  getRepository,
  createRepository
} from "./tools/repos.js"
import { searchRepositories, searchCode } from "./tools/search.js"
import type { AnyToolDefinition } from "./tools/types.js"

const server = new McpServer({
  name: "bitbucket-standalone-mcp",
  version: "1.0.0"
})

function register(tool: AnyToolDefinition): void {
  const shape = shapeToZod(tool.inputSchema)
  server.tool(
    tool.name,
    tool.description,
    shape,
    async (input: Record<string, unknown>) => {
      const env = readEnv(process.env)
      const client = new BitbucketClient(env)
      try {
        const result = await tool.run(client, input as Record<string, unknown>)
        return { content: result }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        return {
          content: [{ type: "text" as const, text: `ERROR: ${msg}` }],
          isError: true
        }
      }
    }
  )
}

function shapeToZod(jsd: Record<string, unknown>): Record<string, any> {
  const out: Record<string, any> = {}
  if (!jsd || typeof jsd !== "object") {
    return out
  }
  const required = new Set<string>((jsd.required as string[]) ?? [])
  const props = (jsd.properties ?? {}) as Record<
    string,
    { type?: string; items?: { type?: string }; enum?: string[]; default?: unknown; description?: string }
  >
  for (const [key, def] of Object.entries(props)) {
    let schema: any
    switch (def.type) {
      case "string":
        schema = def.enum
          ? z.enum(def.enum as [string, ...string[]])
          : z.string()
        break
      case "number":
        schema = z.number()
        break
      case "boolean":
        schema = z.boolean()
        break
      case "array":
        schema = def.items?.type
          ? z.array(def.items.type === "string" ? z.string() : z.any())
          : z.array(z.any())
        break
      default:
        schema = z.any()
    }
    if (def.description) {
      schema = schema.describe(def.description)
    }
    if (!required.has(key)) {
      schema = schema.optional()
    }
    out[key] = schema
  }
  return out
}

// Register the tools
register(listProjects)
register(listRepositories)
register(getRepository)
register(createRepository)

register(listBranches)
register(getBranch)
register(createBranch)
register(deleteBranch)

register(listPullRequests)
register(getPullRequest)
register(createPullRequest)
register(updatePullRequest)
register(mergePullRequest)
register(declinePullRequest)
register(approvePullRequest)
register(unapprovePullRequest)

register(listPullRequestComments)
register(createPullRequestComment)
register(updateComment)
register(deleteComment)
register(resolveComment)

register(getDiff)
register(getDiffSummary)
register(getPullRequestDiff)
register(getPullRequestDiffSummary)

register(getCommit)
register(listCommits)
register(getCommitDiff)
register(getCommitParents)

register(listDirectory)
register(getFile)
register(rawFile)
register(getFileMetadata)
register(createFile)
register(updateFile)
register(deleteFile)

register(searchRepositories)
register(searchCode)

register(listCommitBuilds)

register(getApplicationProperties)

register(detectRepo)

const transport = new StdioServerTransport()

server
  .connect(transport)
  .then(() => {
    process.stderr.write("bitbucket-standalone-mcp started on stdio\n")
  })
  .catch((err) => {
    process.stderr.write(`Failed to start server: ${err}\n`)
    process.exit(1)
  })
