const prBase = (p, s) => `/projects/${p}/repos/${s}/pull-requests`;
export const listPullRequests = {
    name: "bb_list_pull_requests",
    title: "List pull requests",
    description: "List pull requests in a repository. Filter by state (OPEN default, MERGED, DECLINED), author, reviewer, or text match on title/description. Paginated. Note: projectKey must be the exact uppercase key (e.g. 'USDMF'), not lowercase.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug"],
        properties: {
            projectKey: { type: "string", description: "Project key — must be the exact registered key, usually uppercase (e.g. 'USDMF')" },
            repoSlug: { type: "string", description: "Repository slug (lowercase, e.g. 'tata_rasad')" },
            state: {
                type: "string",
                enum: ["OPEN", "MERGED", "DECLINED"],
                description: "PR filter state (default OPEN). 'SUPERSEDED' is not supported on this server."
            },
            author: { type: "string", description: "Filter by author username" },
            reviewer: { type: "string", description: "Filter by reviewer username" },
            text: { type: "string", description: "Substring match on title + description" },
            limit: { type: "number", minimum: 1, maximum: 100 },
            start: { type: "number", minimum: 0 }
        }
    },
    async run(client, input) {
        const r = await client.list(prBase(input.projectKey, input.repoSlug), {
            state: input.state ?? "OPEN",
            author: input.author,
            reviewer: input.reviewer,
            limit: input.limit,
            start: input.start,
            text: input.text
        });
        return [
            {
                type: "text",
                text: JSON.stringify(r.values
                    .filter((pr) => !input.text || (pr.title + " " + (pr.description ?? "")).toLowerCase().includes(String(input.text).toLowerCase()))
                    .map((pr) => ({
                    id: pr.id,
                    title: pr.title,
                    state: pr.state,
                    open: pr.open,
                    author: pr.author?.user?.name,
                    fromBranch: pr.fromRef?.displayId,
                    toBranch: pr.toRef?.displayId,
                    created: pr.createdDate,
                    updated: pr.updatedDate,
                    description: pr.description ?? null
                })), null, 2)
            }
        ];
    }
};
export const getPullRequest = {
    name: "bb_get_pull_request",
    title: "Get pull request details",
    description: "Get full details for a single PR: state, branches (from/to), author, reviewers, participants, version, and web link.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "id"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            id: { type: "number", description: "PR id (e.g. 123)" }
        }
    },
    async run(client, input) {
        const r = await client.request("GET", `${prBase(input.projectKey, input.repoSlug)}/${input.id}`);
        return [
            {
                type: "text",
                text: JSON.stringify({
                    id: r.id,
                    title: r.title,
                    description: r.description,
                    state: r.state,
                    open: r.open,
                    closed: r.closed,
                    author: r.author?.user?.name,
                    createdDate: r.createdDate,
                    updatedDate: r.updatedDate,
                    version: r.version,
                    fromRef: {
                        id: r.fromRef?.id,
                        displayId: r.fromRef?.displayId,
                        latestCommit: r.fromRef?.latestCommit
                    },
                    toRef: {
                        id: r.toRef?.id,
                        displayId: r.toRef?.displayId,
                        latestCommit: r.toRef?.latestCommit
                    },
                    reviewers: (r.reviewers ?? []).map((x) => x.user?.name),
                    participants: (r.participants ?? []).map((x) => x.user?.name),
                    web: r.links?.self?.[0]?.href
                }, null, 2)
            }
        ];
    }
};
export const createPullRequest = {
    name: "bb_create_pull_request",
    title: "Create a pull request",
    description: "Create a new PR from a source branch to a destination branch. 'reviewer' is optional (username). Returns the created PR with its id.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "title", "fromBranch", "toBranch"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            title: { type: "string" },
            description: { type: "string" },
            fromBranch: { type: "string", description: "Source branch name (e.g. 'feature/login')" },
            toBranch: { type: "string", description: "Destination branch name (e.g. 'master')" },
            reviewer: { type: "string", description: "Optional reviewer username" }
        }
    },
    async run(client, input) {
        const body = {
            title: input.title,
            description: input.description ?? "",
            fromRef: { id: input.fromBranch, repository: { projectKey: input.projectKey, slug: input.repoSlug } },
            toRef: { id: input.toBranch, repository: { projectKey: input.projectKey, slug: input.repoSlug } }
        };
        if (input.reviewer)
            body.reviewers = [{ user: { name: input.reviewer } }];
        const r = await client.request("POST", prBase(input.projectKey, input.repoSlug), { body });
        return [
            {
                type: "text",
                text: JSON.stringify({
                    message: "Pull request created",
                    id: r.id,
                    title: r.title,
                    state: r.state,
                    fromBranch: r.fromRef?.displayId,
                    toBranch: r.toRef?.displayId,
                    web: r.links?.self?.[0]?.href
                }, null, 2)
            }
        ];
    }
};
export const updatePullRequest = {
    name: "bb_update_pull_request",
    title: "Update a pull request",
    description: "Update title/description/reviewers of a PR. Omitted fields are left unchanged. Returns the updated PR.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "id"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            id: { type: "number" },
            title: { type: "string" },
            description: { type: "string" },
            reviewerAdd: { type: "array", items: { type: "string" }, description: "Reviewer usernames to add" },
            reviewerRemove: { type: "array", items: { type: "string" }, description: "Reviewer usernames to remove" }
        }
    },
    async run(client, input) {
        const current = await client.request("GET", prBase(input.projectKey, input.repoSlug) + "/" + input.id);
        const body = { version: current.version };
        if (input.title !== undefined)
            body.title = input.title;
        if (input.description !== undefined)
            body.description = input.description;
        if (input.reviewerAdd || input.reviewerRemove) {
            const names = new Set((current.reviewers ?? []).map((x) => x.user.name));
            for (const n of input.reviewerAdd ?? [])
                names.add(n);
            for (const n of input.reviewerRemove ?? [])
                names.delete(n);
            body.reviewers = [...names].map((name) => ({ user: { name } }));
        }
        const r = await client.request("PUT", prBase(input.projectKey, input.repoSlug) + "/" + input.id, { body });
        return [
            { type: "text", text: JSON.stringify({ message: "Pull request updated", id: r.id, title: r.title, state: r.state, version: r.version }, null, 2) }
        ];
    }
};
export const mergePullRequest = {
    name: "bb_merge_pull_request",
    title: "Merge a pull request",
    description: "Merge an OPEN PR. Strategy: 'noFF' (default three-way merge), 'fastForward', 'squash', 'rebase', or a custom variant string. Returns the merged PR.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "id"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            id: { type: "number" },
            strategy: {
                type: "string",
                enum: ["noFF", "fastForward", "squash", "squashAndRebase", "rebase", "mergeAndLog", "rebaseMessageMerge"],
                description: "Merge strategy (default noFF)"
            },
            squashedCommitMessage: { type: "string", description: "Custom commit message for squash strategies" },
            version: { type: "number", description: "PR version for optimistic concurrency — auto-fetched if omitted" }
        }
    },
    async run(client, input) {
        const pr = await client.request("GET", prBase(input.projectKey, input.repoSlug) + "/" + input.id);
        const strategy = String(input.strategy ?? "noFF");
        const body = { version: input.version ?? pr.version, strategy };
        if (strategy === "squash" && input.squashedCommitMessage)
            body.squashedCommitMessage = input.squashedCommitMessage;
        const r = await client.request("POST", prBase(input.projectKey, input.repoSlug) + "/" + input.id + "/merge", { body });
        return [
            { type: "text", text: JSON.stringify({ message: "Pull request merged", id: r.id, state: r.state }, null, 2) }
        ];
    }
};
export const declinePullRequest = {
    name: "bb_decline_pull_request",
    title: "Decline a pull request",
    description: "Decline an OPEN PR (closes it without merging). Returns the declined PR.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "id"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            id: { type: "number" }
        }
    },
    async run(client, input) {
        const r = await client.request("POST", prBase(input.projectKey, input.repoSlug) + "/" + input.id + "/decline");
        return [
            { type: "text", text: JSON.stringify({ message: "Pull request declined", id: r.id, state: r.state }, null, 2) }
        ];
    }
};
export const approvePullRequest = {
    name: "bb_approve_pull_request",
    title: "Approve a pull request",
    description: "Approve a PR as the authenticated user. Idempotent — re-approving is a no-op.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "id"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            id: { type: "number" }
        }
    },
    async run(client, input) {
        const r = await client.request("POST", prBase(input.projectKey, input.repoSlug) + "/" + input.id + "/approve");
        return [
            { type: "text", text: JSON.stringify({ message: "Pull request approved", id: r.id, approvers: (r.approvals ?? []).map((a) => a.user?.name) }, null, 2) }
        ];
    }
};
export const unapprovePullRequest = {
    name: "bb_unapprove_pull_request",
    title: "Remove your approval from a pull request",
    description: "Remove the authenticated user's approval from a PR.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "id"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            id: { type: "number" }
        }
    },
    async run(client, input) {
        const r = await client.request("DELETE", prBase(input.projectKey, input.repoSlug) + "/" + input.id + "/approve");
        return [
            { type: "text", text: JSON.stringify({ message: "Approval removed", id: r.id }, null, 2) }
        ];
    }
};
