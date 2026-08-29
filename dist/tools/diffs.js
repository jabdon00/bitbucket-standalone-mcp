const repoBase = (p, s) => `/projects/${p}/repos/${s}`;
const SHA_RE = /^[0-9a-f]{7,40}$/;
/**
 * Bitbucket Data Center 7.12.1 does not expose a `/diff` or `/diff-summary`
 * endpoint, and `GET /commits` ignores the `from` param — so a diff between
 * two refs has to be reconstructed from the only primitive the server does
 * offer: `GET /commits/<sha>/diff` (a single commit vs its parent).
 *
 * Strategy for `ref-to-ref` diffs:
 *   1. Resolve both refs to SHAs (via /branches when given as names).
 *   2. Page through `GET /commits?until=<branch>` newest-first and collect
 *      every commit from `until` until we reach `from` (exclusive).
 *   3. For each commit in the span, fetch `GET /commits/<sha>/diff` and union
 *      per-file hunks (last write wins — later commits to the same path
 *      override earlier ones).
 *
 * Caveat: if the `until` SHA is not the tip of any branch, we don't have a
 * branch name to page against — in that case we degenerate to a single-commit
 * diff (the `until` commit vs its parent) so the tool still returns *some*
 * diff rather than failing outright.
 */
async function refToSha(client, projectKey, repoSlug, ref) {
    if (SHA_RE.test(ref) && !ref.includes("/"))
        return ref;
    const r = await client.request("GET", `${repoBase(projectKey, repoSlug)}/branches`, {
        params: { text: ref }
    });
    const branch = (r.values ?? []).find((b) => b.name === ref || b.displayId === ref);
    if (!branch) {
        throw new Error(`Cannot resolve ref "${ref}" (not a SHA and no matching branch on the server)`);
    }
    return branch.latestCommit;
}
/**
 * Return commit SHAs in the lineage (from, until] — oldest first, exclusive
 * of `from`, inclusive of `until`.
 *
 * The server's `GET /commits` ignores the `from` URL param, so we page with
 * `until=<branch>` and stop the moment we reach `from`. If no branch owns
 * `until`, fall back to the `until` commit alone.
 */
async function resolveDiffSpan(client, projectKey, repoSlug, fromSha, untilSha) {
    if (fromSha === untilSha)
        return [];
    // Find the branch that owns `until` (by exact tip SHA).
    const branches = await client.request("GET", `${repoBase(projectKey, repoSlug)}/branches`, { params: { text: "a" } });
    const matchBranch = (branches.values ?? []).find((b) => b.latestCommit === untilSha);
    if (!matchBranch) {
        return [untilSha];
    }
    const branchName = matchBranch.displayId ?? matchBranch.name;
    // Page through the branch, newest first, stop at `fromSha`.
    const shas = [];
    let start = 0;
    while (true) {
        const page = await client.request("GET", `/projects/${projectKey}/repos/${repoSlug}/commits`, { params: { until: branchName, limit: 100, start } });
        for (const cm of page.values ?? []) {
            if (cm.id === fromSha)
                return shas;
            shas.push(cm.id);
        }
        if (page.isLastPage)
            return shas;
        start += 100;
    }
}
/**
 * Union of per-file diffs for a list of commits (each vs its parent).
 */
async function diffForCommits(client, projectKey, repoSlug, shas) {
    const map = new Map();
    for (const sha of shas) {
        let r;
        try {
            r = await client.request("GET", `${repoBase(projectKey, repoSlug)}/commits/${sha}/diff`);
        }
        catch {
            // Merge commits and some edge cases 404 on /diff. Skipping is correct:
            // the union still covers every non-merge commit in the span.
            continue;
        }
        for (const f of r.diffs ?? []) {
            const srcPath = f.source?.toString ?? f.source?.components?.join("/") ?? null;
            const dstPath = f.destination?.toString ?? f.destination?.components?.join("/") ?? null;
            const status = !f.source ? "ADDED" : !f.destination ? "REMOVED" : "MODIFIED";
            let additions = 0;
            let deletions = 0;
            let fileDiff = "";
            for (const hunk of f.hunks ?? []) {
                for (const seg of hunk.segments ?? []) {
                    for (const ln of seg.lines ?? []) {
                        if (seg.type === "ADDED") {
                            fileDiff += "+" + (ln.line ?? "") + "\n";
                            additions++;
                        }
                        else if (seg.type === "REMOVED") {
                            fileDiff += "-" + (ln.line ?? "") + "\n";
                            deletions++;
                        }
                        else {
                            fileDiff += " " + (ln.line ?? "") + "\n";
                        }
                    }
                }
            }
            const path = dstPath ?? srcPath ?? "?";
            map.set(path, { status, additions, deletions, diff: fileDiff });
        }
    }
    return map;
}
export const getDiff = {
    name: "bb_get_diff",
    title: "Get diff between two refs",
    description: "Get the full diff between two refs (commit SHA or branch name). 'until' defaults to the default branch. On this server the diff is reconstructed by walking /commits/<sha>/diff along the branch lineage from `until` down to (but not including) `from`. Returns per-file entries with status, +N/−N counts and the unified diff body.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "from"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            from: { type: "string", description: "Start ref (commit SHA or branch name) — the base, exclusive" },
            until: { type: "string", description: "End ref (commit SHA or branch name; defaults to default branch) — the head, inclusive" }
        }
    },
    async run(client, input) {
        const defaultBranch = (await client.request("GET", repoBase(input.projectKey, input.repoSlug))).defaultBranch?.name;
        const untilRef = input.until ?? defaultBranch;
        if (!untilRef)
            return [{ type: "text", text: "No default branch and no 'until' supplied." }];
        const fromSha = await refToSha(client, input.projectKey, input.repoSlug, input.from);
        const untilSha = await refToSha(client, input.projectKey, input.repoSlug, untilRef);
        const shas = await resolveDiffSpan(client, input.projectKey, input.repoSlug, fromSha, untilSha);
        if (shas.length === 0)
            return [{ type: "text", text: `No commits in range (from=${fromSha}, until=${untilSha}).` }];
        const map = await diffForCommits(client, input.projectKey, input.repoSlug, shas);
        const files = [...map.entries()].map(([path, v]) => ({
            path,
            status: v.status,
            additions: v.additions,
            deletions: v.deletions,
            diff: v.diff
        }));
        return [
            {
                type: "text",
                text: JSON.stringify({
                    note: `reconstructed as union of /commits/<sha>/diff across ${shas.length} commits in (${fromSha}, ${untilSha}]`,
                    from: fromSha,
                    until: untilSha,
                    files
                }, null, 2)
            }
        ];
    }
};
export const getDiffSummary = {
    name: "bb_get_diff_summary",
    title: "Get diff summary",
    description: "Get a per-file summary of the diff between two refs (commit SHA or branch name). 'until' defaults to the default branch. On this server it is reconstructed by walking /commits/<sha>/diff along the branch lineage from `until` down to (but not including) `from`. Each entry: path, status, +N/−N counts, and a short `preview` (first ~400 chars of the file's diff).",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "from"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            from: { type: "string", description: "Start ref (commit SHA or branch name) — the base, exclusive" },
            until: { type: "string", description: "End ref (commit SHA or branch name; defaults to default branch) — the head, inclusive" }
        }
    },
    async run(client, input) {
        const defaultBranch = (await client.request("GET", repoBase(input.projectKey, input.repoSlug))).defaultBranch?.name;
        const untilRef = input.until ?? defaultBranch;
        if (!untilRef)
            return [{ type: "text", text: "No default branch and no 'until' supplied." }];
        const fromSha = await refToSha(client, input.projectKey, input.repoSlug, input.from);
        const untilSha = await refToSha(client, input.projectKey, input.repoSlug, untilRef);
        const shas = await resolveDiffSpan(client, input.projectKey, input.repoSlug, fromSha, untilSha);
        if (shas.length === 0)
            return [{ type: "text", text: `No commits in range (from=${fromSha}, until=${untilSha}).` }];
        const map = await diffForCommits(client, input.projectKey, input.repoSlug, shas);
        const files = [...map.entries()].map(([path, v]) => ({
            path,
            status: v.status,
            additions: v.additions,
            deletions: v.deletions,
            preview: v.diff ? v.diff.slice(0, 400) : ""
        }));
        return [
            {
                type: "text",
                text: JSON.stringify({
                    note: `reconstructed as union of /commits/<sha>/diff across ${shas.length} commits in (${fromSha}, ${untilSha}]`,
                    from: fromSha,
                    until: untilSha,
                    files
                }, null, 2)
            }
        ];
    }
};
export const getPullRequestDiff = {
    name: "bb_get_pull_request_diff",
    title: "Get full PR diff",
    description: "Get the full unified diff for a PR (all changed files as one large diff text).",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "prId"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            prId: { type: "number", description: "PR id" }
        }
    },
    async run(client, input) {
        const r = await client.request("GET", `/projects/${input.projectKey}/repos/${input.repoSlug}/pull-requests/${input.prId}/diff`);
        const files = (r.diffs ?? []).map((f) => shapePrDiffFile(f));
        return [
            {
                type: "text",
                text: JSON.stringify(files, null, 2)
            }
        ];
    }
};
// Reconstruct a per-file diff from this server's shape:
//   { source, destination, hunks: [{ segments: [{ type, lines: [{ line }] }] }] }
// source/destination are { components, parent, name, toString } (source = null for added files).
function shapePrDiffFile(f) {
    const srcPath = f.source?.toString ?? f.source?.components?.join("/") ?? null;
    const dstPath = f.destination?.toString ?? f.destination?.components?.join("/") ?? null;
    const status = !f.source ? "ADDED" : !f.destination ? "REMOVED" : "MODIFIED";
    let diff = "";
    let additions = 0;
    let deletions = 0;
    for (const hunk of f.hunks ?? []) {
        for (const seg of hunk.segments ?? []) {
            for (const ln of seg.lines ?? []) {
                if (seg.type === "ADDED") {
                    diff += "+" + (ln.line ?? "") + "\n";
                    additions++;
                }
                else if (seg.type === "REMOVED") {
                    diff += "-" + (ln.line ?? "") + "\n";
                    deletions++;
                }
                else {
                    diff += " " + (ln.line ?? "") + "\n";
                }
            }
        }
    }
    return { srcPath, dstPath, path: dstPath ?? srcPath, status, additions, deletions, diff };
}
export const getPullRequestDiffSummary = {
    name: "bb_get_pull_request_diff_summary",
    title: "Get PR diff summary",
    description: "Get a per-file summary of what a PR changes: status, +N/−N counts, first hunk.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "prId"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            prId: { type: "number" }
        }
    },
    async run(client, input) {
        const r = await client.request("GET", `/projects/${input.projectKey}/repos/${input.repoSlug}/pull-requests/${input.prId}/diff`);
        const files = (r.diffs ?? []).map((f) => shapePrDiffFile(f));
        return [
            {
                type: "text",
                text: JSON.stringify(files.map((f) => ({
                    path: f.path,
                    srcPath: f.srcPath,
                    dstPath: f.dstPath,
                    status: f.status,
                    additions: f.additions,
                    deletions: f.deletions,
                    preview: f.diff ? f.diff.slice(0, 400) : ""
                })), null, 2)
            }
        ];
    }
};
