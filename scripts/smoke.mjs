#!/usr/bin/env node
// Smoke test: spawn the MCP server over stdio, send initialize + tools/list, print tool names.
import { spawn } from "node:child_process"
import path from "node:path"

const BIN = path.join(process.cwd(), "dist", "index.js")
const env = { ...process.env }

const child = spawn("node", [BIN], {
  stdio: ["pipe", "pipe", "pipe"],
  env
})

let buf = ""
const pending = new Map()
let counter = 0
let tools = null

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
      if (msg.method === "tools/list" && !tools) {
        tools = msg
      }
    } catch (e) {
      // ignore non-JSON
    }
  }
})

child.stderr.on("data", (d) => process.stderr.write(`[server stderr] ${d}`))

function rpc(id, method, params) {
  return new Promise((resolve) => {
    pending.set(id, resolve)
    const raw = JSON.stringify({ jsonrpc: "2.0", id, method, params })
    child.stdin.write(raw + "\n")
  })
}

let exitCode = 0
async function main() {
  try {
    const init = await rpc(++counter, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "smoke", version: "0" }
    })
    if (init.error) {
      console.error("init error:", init.error)
      exitCode = 1
      return
    }
    const list = await rpc(++counter, "tools/list", {})
    if (list.error) {
      console.error("tools/list error:", list.error)
      exitCode = 1
      return
    }
    const names = (list.result?.tools ?? []).map((t) => t.name).sort()
    console.log(`OK: ${names.length} tools`)
    for (const n of names) console.log(" -", n)
  } catch (e) {
    console.error("smoke test failed:", e)
    exitCode = 1
  } finally {
    try { child.kill("SIGTERM") } catch {}
    process.exit(exitCode)
  }
}

// Wait a beat for the server to attach and process stderr
setTimeout(main, 300)
