export const listProjects = {
    name: "bb_list_projects",
    title: "List projects",
    description: "List Bitbucket Server projects visible to the authenticated user. Returns project key, name, description, visibility and lock state. Paginated.",
    inputSchema: {
        type: "object",
        properties: {
            limit: { type: "number", minimum: 1, maximum: 100, description: "Max results per page (default 25, max 100)" },
            start: { type: "number", minimum: 0, description: "Zero-based offset into the result set (default 0)" },
            filter: {
                type: "string",
                description: "SQL-like filter across project fields. Examples: 'key ~ \"my\"', 'name = \"My Project\"', 'owner = \"jdoe\"'"
            }
        }
    },
    async run(client, input) {
        const r = await client.list("/projects", {
            limit: input.limit,
            start: input.start,
            filter: input.filter
        });
        return [
            {
                type: "text",
                text: JSON.stringify(r.values.map((p) => ({
                    key: p.key,
                    name: p.name,
                    description: p.description,
                    public: p.public,
                    isLocked: p.locked
                })), null, 2)
            }
        ];
    }
};
export const listRepositories = {
    name: "bb_list_repositories",
    title: "List repositories",
    description: "List GIT repositories, either all at server level (no filter) or scoped to one project. Each item: project key, slug, name, state. Paginated.",
    inputSchema: {
        type: "object",
        properties: {
            projectKey: {
                type: "string",
                description: "Optional project key to narrow results (e.g. 'PROJ'). Omit for all repos server-wide."
            },
            filter: {
                type: "string",
                description: "SQL-like filter (allowed fields: slug, name, project, owner...). Example: 'name ~ \"my\"', 'project = \"PROJ\"'"
            },
            limit: { type: "number", minimum: 1, maximum: 100 },
            start: { type: "number", minimum: 0 }
        }
    },
    async run(client, input) {
        const scope = input.projectKey;
        let values;
        if (scope) {
            const r = await client.list(`/projects/${scope}/repos`, {
                limit: input.limit ?? 100,
                start: input.start,
                filter: input.filter
            });
            values = r.values;
        }
        else {
            // No projectKey -> iterate every project and collect its repos.
            const projects = await client.list("/projects", { limit: 100 });
            values = [];
            for (const p of projects.values) {
                const repos = await client.list(`/projects/${p.key}/repos`, {
                    limit: 100,
                    filter: input.filter
                });
                values.push(...repos.values);
            }
        }
        const limitN = Number(input.limit ?? 100);
        const startN = Number(input.start ?? 0);
        const page = limitN * startN;
        return [
            {
                type: "text",
                text: JSON.stringify(values.slice(page, page + limitN).map((repo) => ({
                    projectKey: repo.project?.key,
                    slug: repo.slug,
                    name: repo.name,
                    state: repo.state,
                    description: repo.description
                })))
            }
        ];
    }
};
export const getRepository = {
    name: "bb_get_repository",
    title: "Get repository details",
    description: "Get full details for a single repository: project key, slug, name, state, default branch, fork source, clone URLs and web link.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug"],
        properties: {
            projectKey: { type: "string", description: "Exact uppercase Bitbucket PROJECT KEY as returned by bb_list_projects / bb_search_repositories (e.g. 'USDMF'). NEVER pass a display name (e.g. 'TATA') or a guessed/derived key — 404 NoSuchProjectException will result." },
            repoSlug: { type: "string", description: "Exact lowercase repo SLUG as returned by bb_search_repositories (e.g. 'tata_karen'), not the display name (e.g. 'karen')." }
        }
    },
    async run(client, input) {
        const r = await client.request("GET", `/projects/${input.projectKey}/repos/${input.repoSlug}`);
        return [
            {
                type: "text",
                text: JSON.stringify({
                    slug: r.slug,
                    name: r.name,
                    project: r.project?.key,
                    state: r.state,
                    description: r.description,
                    defaultBranch: r.defaultBranch?.name,
                    forkedFrom: r.forkedFrom
                        ? { projectKey: r.forkedFrom.project?.key, slug: r.forkedFrom.slug }
                        : null,
                    clone: r.links?.clone?.map((l) => l.href),
                    web: r.links?.self?.[0]?.href
                }, null, 2)
            }
        ];
    }
};
export const createRepository = {
    name: "bb_create_repository",
    title: "Create a repository",
    description: "Create a new repository under an existing project. Defaults: empty repo with initial 'master' branch, private. Set 'forkFrom' to fork from another repo.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug"],
        properties: {
            projectKey: { type: "string", description: "Exact uppercase Bitbucket PROJECT KEY as returned by bb_list_projects / bb_search_repositories / bb_detect_repo (e.g. 'USDMF'). Never pass a display name or a guessed value." },
            repoSlug: { type: "string", description: "Exact lowercase repo SLUG as returned by bb_search_repositories / bb_detect_repo (e.g. 'tata_karen'), not a display name (e.g. 'karen')." },
            name: { type: "string", description: "Display name; defaults to slug if omitted" },
            description: { type: "string" },
            isPublic: {
                type: "boolean",
                default: false,
                description: "Public (visible to all logged-in users). Default false."
            },
            emptyRepo: {
                type: "boolean",
                default: true,
                description: "Initialize with an empty repo + initial commit. Default true."
            },
            forkFrom: {
                type: "string",
                description: "Fork from another repo. Format 'PROJECT-KEY/repo-slug'. Optional."
            }
        }
    },
    async run(client, input) {
        const body = {
            project: { key: input.projectKey },
            name: input.name ?? input.repoSlug,
            slug: input.repoSlug,
            description: input.description ?? null,
            emptyRepo: input.emptyRepo ?? true,
            scmId: "git"
        };
        if (input.isPublic)
            body.public = true;
        if (input.forkFrom) {
            const [pk, ...rest] = String(input.forkFrom).split("/");
            body.forkedFrom = { project: { key: pk }, slug: rest.join("/") };
        }
        const r = await client.request("POST", `/projects/${input.projectKey}/repos`, {
            body
        });
        return [
            {
                type: "text",
                text: JSON.stringify({
                    message: "Repository created",
                    projectKey: input.projectKey,
                    slug: r.slug,
                    name: r.name,
                    defaultBranch: r.defaultBranch?.name ?? "master",
                    state: r.state,
                    clone: r.links?.clone?.map((l) => l.href)
                }, null, 2)
            }
        ];
    }
};
