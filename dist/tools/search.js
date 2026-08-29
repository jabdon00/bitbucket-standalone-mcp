export const searchRepositories = {
    name: "bb_search_repositories",
    title: "Search repositories",
    description: "Search repositories across the server by name/description. Returns project key, slug, name, and description for each match.",
    inputSchema: {
        type: "object",
        required: ["text"],
        properties: {
            text: { type: "string", description: "Search text (matched against repo name/description, case-insensitive substring)" },
            projectKey: { type: "string", description: "Optional. Restrict the search to a single project (e.g. 'USDMF'). When omitted, all projects in the server are scanned." },
            limit: { type: "number", minimum: 1, maximum: 100 },
            start: { type: "number", minimum: 0 }
        }
    },
    async run(client, input) {
        const q = String(input.text ?? "").toLowerCase();
        const limitN = Number(input.limit ?? 100);
        const startN = Number(input.start ?? 0);
        let hits = [];
        const scanProject = async (key) => {
            const r = await client.list(`/projects/${key}/repos`, { limit: 100 });
            for (const repo of r.values) {
                const name = String(repo.name ?? repo.slug ?? "");
                const descr = String(repo.description ?? "");
                if (name.toLowerCase().includes(q) ||
                    descr.toLowerCase().includes(q) ||
                    String(repo.slug ?? "").toLowerCase().includes(q)) {
                    hits.push({
                        projectKey: repo.project?.key ?? key,
                        slug: repo.slug,
                        name,
                        description: repo.description ?? null
                    });
                }
            }
        };
        if (input.projectKey) {
            await scanProject(String(input.projectKey));
        }
        else {
            const projects = await client.list("/projects", { limit: 100 });
            for (const p of projects.values) {
                try {
                    await scanProject(String(p.key));
                }
                catch {
                    // Some projects may be restricted; skip them.
                }
            }
        }
        const page = hits.slice(startN * limitN, startN * limitN + limitN);
        return [
            {
                type: "text",
                text: JSON.stringify({ count: hits.length, results: page }, null, 2)
            }
        ];
    }
};
export const searchCode = {
    name: "bb_search_code",
    title: "Search code in the server",
    description: "Not available on this Bitbucket Server (v7.12.1). The code-search endpoint is disabled; use get_file / list_directory instead.",
    inputSchema: {
        type: "object",
        required: ["text"],
        properties: {
            text: { type: "string", description: "Code to search for (e.g. function name, string literal)" },
            project: { type: "string", description: "Limit to projects matching this project key" },
            repo: { type: "string", description: "Limit to one repo slug (requires 'project')" },
            branch: { type: "string", description: "Limit to one branch" },
            path: { type: "string", description: "Limit to one file path (glob supported)" },
            since: { type: "string", description: "Only matches after this date (yyyy-mm-dd)" },
            until: { type: "string", description: "Only matches before this date (yyyy-mm-dd)" },
            limit: { type: "number", minimum: 1, maximum: 1000, default: 100 },
            start: { type: "number", minimum: 0 }
        }
    },
    async run(_client, _input) {
        return [
            {
                type: "text",
                text: JSON.stringify({
                    error: "Code search is not available on this Bitbucket Server (v7.12.1). The /rest/api/1.0/search endpoint is disabled and no equivalent code-search REST route exists. For now, inspect specific files via get_file / list_directory instead."
                }, null, 2)
            }
        ];
    }
};
