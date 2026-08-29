import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
function isGitDir(dir) {
    return existsSync(path.join(dir, ".git"));
}
function findGitRoot(dir) {
    // Walk up from dir to the nearest folder containing a .git.
    let cur = path.resolve(dir);
    for (let i = 0; i < 8; i++) {
        if (isGitDir(cur))
            return cur;
        const parent = path.dirname(cur);
        if (parent === cur)
            break;
        cur = parent;
    }
    return null;
}
function findRepoByDir(inputDir) {
    const base = path.resolve(inputDir);
    if (!existsSync(base))
        return { error: `Not found: ${base}` };
    // 1) If it is (or is inside) a git repo, use its root.
    const directRoot = findGitRoot(base);
    if (directRoot)
        return { root: directRoot };
    // 2) Otherwise, scan immediate children + one more level of children for git repos.
    const seen = new Set();
    const candidates = [];
    const scan = (dir, depth) => {
        if (depth > 2)
            return;
        let entries = [];
        try {
            entries = readdirSync(dir);
        }
        catch {
            return;
        }
        for (const name of entries) {
            if (name.startsWith(".") || name === "node_modules")
                continue;
            const full = path.join(dir, name);
            let st;
            try {
                st = statSync(full);
            }
            catch {
                continue;
            }
            if (!st.isDirectory())
                continue;
            if (isGitDir(full)) {
                const abs = path.resolve(full);
                if (!seen.has(abs)) {
                    seen.add(abs);
                    candidates.push(abs);
                }
            }
            else if (depth < 2) {
                scan(full, depth + 1);
            }
        }
    };
    scan(base, 0);
    if (candidates.length === 0) {
        return { error: `No git repository found at or under: ${base}` };
    }
    if (candidates.length > 1) {
        return {
            error: `Multiple git repos found under ${base}. Pick one explicitly by its absolute path.`,
            candidates
        };
    }
    return { root: candidates[0] };
}
function readRemoteUrl(root) {
    try {
        const out = execFileSync("git", ["-C", root, "remote", "get-url", "origin"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"]
        }).trim();
        return out || null;
    }
    catch {
        // Fallback: read .git/config directly.
        try {
            const cfgPath = path.join(root, ".git", "config");
            const cfg = existsSync(cfgPath) ? readFileSync(cfgPath, "utf8") : "";
            const m = cfg.match(/\[remote\s+"origin"\][^\n]*\n\s*url\s*=\s*(.+)/);
            if (m)
                return m[1].trim();
        }
        catch {
            // ignore
        }
        return null;
    }
}
// Bitbucket REST API requires project keys to be uppercase in URL paths
// even when remote URLs use a lowercase segment (e.g. /scm/usdmf/...).
// Upper-case the project segment here so callers can pass the value
// directly to /projects/<key>/repos/<slug> without reizzling/normalizing.
function parseRemoteUrl(url) {
    let m = url.match(/\/scm\/([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (m)
        return { projectKey: m[1].toUpperCase(), repoSlug: m[2] };
    // ssh://git@host:7999/<proj>/<slug>.git
    m = url.match(/:7999\/([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (m)
        return { projectKey: m[1].toUpperCase(), repoSlug: m[2] };
    // git@host:<proj>/<slug>.git
    m = url.match(/@[^:]*:([^/:]+)\/([^/]+?)(?:\.git)?$/);
    if (m)
        return { projectKey: m[1].toUpperCase(), repoSlug: m[2] };
    // bare http(s)://host/<proj>/<slug>.git (no /scm/)
    m = url.match(/:?(\/[^/]+){2}\.git$/);
    if (m) {
        const tail = url.slice(url.lastIndexOf("//") + 2);
        const parts = tail.split("/").filter(Boolean);
        if (parts.length >= 2) {
            let slug = parts[parts.length - 1].replace(/\.git$/, "");
            const proj = parts[parts.length - 2].toUpperCase();
            return { projectKey: proj, repoSlug: slug };
        }
    }
    return null;
}
export const detectRepo = {
    name: "bb_detect_repo",
    title: "Detect project key + repo slug from a git remote",
    description: 'Given a project folder (relative to CWD or absolute), find its .git directory, read `git remote get-url origin`, and parse out the Bitbucket project key + repo slug. When the folder isn\'t itself a git repo, it searches the folder\'s children (up to 2 levels) for a git repo. If more than one is found, it lists the candidates and you must re-invoke with one of them. Returns { projectKey, repoSlug, remoteUrl, resolvedDir }.',
    inputSchema: {
        type: "object",
        required: ["dir"],
        properties: {
            dir: {
                type: "string",
                description: 'Project name (relative to CWD) or absolute directory path, e.g. "tata_rasad" or "D:\\Work\\tata_rasad". Required.'
            }
        }
    },
    async run(_client, input) {
        const dir = String(input.dir ?? "");
        const found = findRepoByDir(dir);
        if ("error" in found) {
            return [
                {
                    type: "text",
                    text: JSON.stringify({ error: found.error, candidates: found.candidates ?? [] }, null, 2)
                }
            ];
        }
        const root = found.root;
        const remoteUrl = readRemoteUrl(root);
        if (!remoteUrl) {
            return [
                {
                    type: "text",
                    text: JSON.stringify({ error: `No 'origin' remote configured in ${root}` }, null, 2)
                }
            ];
        }
        const parsed = parseRemoteUrl(remoteUrl);
        if (!parsed) {
            return [
                {
                    type: "text",
                    text: JSON.stringify({ error: `Could not parse project key/slug from remote: ${remoteUrl}`, remoteUrl, resolvedDir: root }, null, 2)
                }
            ];
        }
        return [
            {
                type: "text",
                text: JSON.stringify({
                    projectKey: parsed.projectKey,
                    repoSlug: parsed.repoSlug,
                    remoteUrl,
                    resolvedDir: root
                }, null, 2)
            }
        ];
    }
};
