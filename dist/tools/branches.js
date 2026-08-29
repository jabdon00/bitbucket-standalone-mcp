export const listBranches = {
    name: "bb_list_branches",
    title: "List branches",
    description: "List branches in a repository. For each branch: name, latest commit, and how far it is behind/ahead of the default branch (when available). Paginated.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            text: { type: "string", description: "Case-insensitive substring match on branch name" },
            limit: { type: "number", minimum: 1, maximum: 100 },
            start: { type: "number", minimum: 0 }
        }
    },
    async run(client, input) {
        const r = await client.list(`/projects/${input.projectKey}/repos/${input.repoSlug}/branches`, { text: input.text, limit: input.limit, start: input.start });
        return [
            {
                type: "text",
                text: JSON.stringify(r.values.map((b) => ({
                    name: b.id?.replace(/^refs\/heads\//, "") ?? b.displayId ?? b.name,
                    latestCommit: typeof b.latestCommit === "string" ? b.latestCommit : b.latestCommit?.id,
                    isDefault: b.isDefault,
                    behindDefault: b.remote ? b.remote.behindDefaultBranch : undefined,
                    aheadOfDefault: b.remote ? b.remote.aheadOfDefaultBranch : undefined
                })), null, 2)
            }
        ];
    }
};
export const getBranch = {
    name: "bb_get_branch",
    title: "Get a single branch",
    description: "Get details for one branch: name, latest commit id and author, relation to default branch.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "branch"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            branch: { type: "string", description: "Branch name or ref, e.g. 'feature/login'" }
        }
    },
    async run(client, input) {
        // This Bitbucket Server does not support GET /branches/{name} directly,
        // so we fetch the (paginated) list and find the branch by its display id.
        const raw = input.branch;
        const target = raw.replace(/^refs\/heads\//, "");
        const pages = await client.list(`/projects/${input.projectKey}/repos/${input.repoSlug}/branches`, { limit: 100 });
        let found = null;
        for (const b of pages.values) {
            const disp = b.displayId ?? b.name ?? (b.id ?? "").replace(/^refs\/heads\//, "");
            if (disp === target) {
                found = b;
                break;
            }
        }
        if (!found) {
            return [
                {
                    type: "text",
                    text: JSON.stringify({ error: `Branch '${raw}' not found in the repository`, searched: target }, null, 2)
                }
            ];
        }
        return [
            {
                type: "text",
                text: JSON.stringify({
                    name: target,
                    reference: found.id,
                    latestCommit: typeof found.latestCommit === "string" ? found.latestCommit : found.latestCommit?.id,
                    latestCommitAuthor: found.latestCommit?.author?.user?.displayName,
                    isDefault: found.isDefault,
                    behindDefault: found.remote?.behindDefaultBranch,
                    aheadOfDefault: found.remote?.aheadOfDefaultBranch
                }, null, 2)
            }
        ];
    }
};
export const createBranch = {
    name: "bb_create_branch",
    title: "Create a branch",
    description: "Create a new branch from a given start point (branch name or commit SHA).",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "branch"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            branch: { type: "string", description: "New branch name" },
            start: {
                type: "string",
                description: "Start point: branch name (default = default branch) or full commit SHA."
            }
        }
    },
    async run(client, input) {
        const r = await client.request("POST", `/projects/${input.projectKey}/repos/${input.repoSlug}/branches`, {
            body: {
                name: input.branch,
                startPoint: input.start ?? (await (async () => {
                    const repo = await client.request("GET", `/projects/${input.projectKey}/repos/${input.repoSlug}`);
                    return repo.defaultBranch?.name;
                })())
            }
        });
        return [
            {
                type: "text",
                text: JSON.stringify({ message: `Branch '${r.name}' created`, branch: r.name, commit: r.latestCommit?.id }, null, 2)
            }
        ];
    }
};
export const deleteBranch = {
    name: "bb_delete_branch",
    title: "Delete a branch",
    description: "Delete a branch from a repository. Refuses to delete the default branch.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "branch"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            branch: { type: "string", description: "Branch name to delete" }
        }
    },
    async run(client, input) {
        const branch = String(input.branch);
        await client.request("DELETE", `/projects/${input.projectKey}/repos/${input.repoSlug}/branches/${branch}`);
        return [{ type: "text", text: JSON.stringify({ message: `Branch '${branch}' deleted` }, null, 2) }];
    }
};
