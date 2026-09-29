#!/usr/bin/env node
// Live MCP tool-call test.
// Reuses credentials from the opencode.json config the user just set, so the test
// matches the real runtime env. Does NOT hardcode secrets.
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"

const BIN = path.join(process.cwd(), "dist", "index.js")
const cfg = JSON.parse(readFileSync("D:/Work/usdmf/.opencode/opencode.json", "utf8"))
const env = cfg.mcp["bitbucket-standalone-mcp"].environment || {}

console.error(`[spawn] url=${env.BITBUCKET_URL} user=${env.BITBUCKET_USERNAME?.slice(0, 1) + "***"}`)

const child = spawn("node", [BIN], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, ...env }
})

let buf = ""
const pending = new Map()
let counter = 0

child.stdout.on("data", (chunk) => {
  buf += chunk.toString("utf8")
  let i
  while ((i = buf.indexOf("\n")) !== -1) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (!line) continue
    try {
      const msg = JSON.parse(line)
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg)
        pending.delete(msg.id)
      }
    } catch {}
  }
})
child.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`))
child.on("exit", (code) => process.exit(code ?? 1))

function rpc(id, method, params) {
  return new Promise((resolve) => {
    pending.set(id, resolve)
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n")
  })
}

async function main() {
  const init = await rpc(++counter, "initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "livedemo", version: "0" }
  })
  if (init.error) return die("init error: " + JSON.stringify(init.error))
  console.error("[ok] server:", init.result?.serverInfo?.name)
  await new Promise((r) => setTimeout(r, 50))

  const call = await rpc(
    ++counter,
    "tools/call",
    { name: "bb_list_projects", arguments: { limit: 5 } }
  )
  if (call.error || call.result?.isError) {
    return die("tool failed: " + JSON.stringify(call.error ?? call.result))
  }
  for (const c of call.result.content ?? []) {
    console.log("\n===== bb_list_projects (limit 5) result =====")
    console.log(c.text)
    console.log("================================================")
  }
  process.exit(0)
}

function die(msg) {
  console.error(msg)
  process.exit(2)
}

// Wait for the child to settle before sending the first RPC
setTimeout(main, 400)