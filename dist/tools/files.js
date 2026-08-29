export const listDirectory = {
    name: "bb_list_directory",
    title: "List a repository directory",
    description: "List immediate children of a directory in a repo at a given ref (default branch or commit SHA). Each item: name, type (FILE/DIRECTORY), and path.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            at: { type: "string", description: "Ref: branch name or commit SHA (default = default branch)" },
            path: { type: "string", default: "", description: "Directory path to list; empty = repo root. Use '' for root, 'src' for src/." }
        }
    },
    async run(client, input) {
        const prefix = String(input.path ?? "").replace(/^\/+/, "").replace(/\/+$/, "");
        const at = input.at ??
            (await client.request("GET", `/projects/${input.projectKey}/repos/${input.repoSlug}`)).defaultBranch?.name;
        const dirPath = prefix ? prefix : "";
        // This server's /files endpoint returns a FLAT recursive list of full paths under the sub-tree.
        // It is paginated, so we walk every page to collect the complete set.
        const path = `/projects/${input.projectKey}/repos/${input.repoSlug}/files${dirPath ? "/" + dirPath : ""}`;
        const all = [];
        let start = 0;
        const LIMIT = 100;
        for (let page = 0; page < 50; page++) {
            const r = await client.request("GET", path, { params: { at, start, limit: LIMIT } });
            const values = r.values ?? [];
            for (const p of values)
                all.push(String(p).replace(/^\/+/, ""));
            if (values.length < LIMIT)
                break;
            start += LIMIT;
        }
        // The /files/{dir} endpoint returns paths RELATIVE to that directory (a flat
        // recursive listing). So the first path segment of each value is the immediate
        // child; deeper segments imply a directory.
        const dirs = new Set();
        const files = [];
        for (const p of all) {
            if (!p)
                continue;
            const first = p.split("/")[0];
            if (p.includes("/")) {
                dirs.add(first);
            }
            else {
                files.push(first);
            }
        }
        const outPath = (n) => (prefix ? prefix + "/" + n : n);
        const out = [
            ...[...dirs].sort().map((n) => ({ name: n, type: "DIRECTORY", path: outPath(n) })),
            ...files.sort().map((n) => ({ name: n, type: "FILE", path: outPath(n) }))
        ];
        return [
            {
                type: "text",
                text: JSON.stringify(out, null, 2)
            }
        ];
    }
};
export const getFile = {
    name: "bb_get_file",
    title: "Get a file from a repo",
    description: "Read the full content of a file at a ref. Returns the text content as-is (no wrapping).",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "path", "at"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            path: { type: "string", description: "File path, e.g. 'src/index.ts'" },
            at: { type: "string", description: "Ref: branch name or commit SHA" }
        }
    },
    async run(client, input) {
        const path = String(input.path).replace(/^\/+/, "");
        const at = input.at;
        const raw = await client.rawFile(`/rest/api/1.0/projects/${input.projectKey}/repos/${input.repoSlug}/raw/${path}?at=${encodeURIComponent(at)}`);
        return [{ type: "text", text: raw }];
    }
};
export const rawFile = {
    name: "bb_raw_file",
    title: "Get raw file content",
    description: "Fetch the raw bytes of a file at a ref and return as plain text. Use this to read files. Binary files will be base64-encoded.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "path", "at"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            path: { type: "string", description: "File path, e.g. 'src/index.ts'" },
            at: { type: "string", description: "Ref: branch name or commit SHA" }
        }
    },
    async run(client, input) {
        const path = String(input.path).replace(/^\/+/, "");
        const at = input.at;
        const raw = await client.rawFile(`/rest/api/1.0/projects/${input.projectKey}/repos/${input.repoSlug}/raw/${path}?at=${encodeURIComponent(at)}`);
        return [{ type: "text", text: raw }];
    }
};
export const getFileMetadata = {
    name: "bb_get_file_metadata",
    title: "Get file metadata",
    description: "Get metadata about a file: name, parent directory, and commit that last touched it. Use for existence checks and audit trails.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "path", "at"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            path: { type: "string" },
            at: { type: "string" }
        }
    },
    async run(client, input) {
        const pathStr = String(input.path).replace(/^\/+/, "");
        const parentDir = pathStr.includes("/") ? pathStr.slice(0, pathStr.lastIndexOf("/")) : "";
        const at = input.at;
        let exists = false;
        let sizeBytes = 0;
        try {
            const raw = await client.rawFile(`/rest/api/1.0/projects/${input.projectKey}/repos/${input.repoSlug}/raw/${pathStr}?at=${encodeURIComponent(at)}`);
            exists = true;
            sizeBytes = Buffer.byteLength(raw);
        }
        catch {
            // 404 or other error -> does not exist (or not readable as raw text)
        }
        return [
            {
                type: "text",
                text: JSON.stringify({
                    name: pathStr.split("/").pop(),
                    path: pathStr,
                    parent: parentDir || "/",
                    exists,
                    at,
                    sizeBytes,
                    note: "Commit metadata (id/date/author) for a single file is not exposed by this Bitbucket Server's /files endpoint (directory-only). Use bb_list_commits on the branch for the latest commit context."
                }, null, 2)
            }
        ];
    }
};
export const createFile = {
    name: "bb_create_file",
    title: "Create a new file",
    description: "Create a new file at 'path' on 'branch' with 'content'. Optional 'message' is the commit message (default = 'Create <path>'). Returns the new commit id and file path.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "path", "branch", "content"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            path: { type: "string", description: "New file path, e.g. 'docs/README.md'" },
            branch: { type: "string", description: "Branch to push to" },
            content: { type: "string", description: "Full file content" },
            message: { type: "string", description: "Commit message (default: 'Create <path>')" }
        }
    },
    async run(client, input) {
        const filePath = String(input.path).replace(/^\/+/, "");
        const r = await client.request("POST", `/projects/${input.projectKey}/repos/${input.repoSlug}/files/${filePath}`, {
            params: { at: input.branch },
            body: {
                message: input.message ?? `Create ${input.path}`,
                content: String(input.content)
            }
        });
        return [
            {
                type: "text",
                text: JSON.stringify({
                    message: "File created",
                    path: input.path,
                    branch: input.branch,
                    commitId: r.commitId,
                    commitShortId: r.commitShortId
                }, null, 2)
            }
        ];
    }
};
export const updateFile = {
    name: "bb_update_file",
    title: "Update an existing file",
    description: "Replace the full content of an existing file on 'branch'. 'message' is the commit message (default = 'Update <path>'). Returns the new commit id.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "path", "branch", "content"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            path: { type: "string", description: "Existing file path" },
            branch: { type: "string" },
            content: { type: "string", description: "New full file content" },
            message: { type: "string", description: "Commit message (default: 'Update <path>')" }
        }
    },
    async run(client, input) {
        const filePath = String(input.path).replace(/^\/+/, "");
        const r = await client.request("POST", `/projects/${input.projectKey}/repos/${input.repoSlug}/files/${filePath}`, {
            params: { at: input.branch },
            body: {
                overwrite: true,
                message: input.message ?? `Update ${input.path}`,
                content: String(input.content)
            }
        });
        return [
            {
                type: "text",
                text: JSON.stringify({
                    message: "File updated",
                    path: input.path,
                    branch: input.branch,
                    commitId: r.commitId,
                    commitShortId: r.commitShortId
                }, null, 2)
            }
        ];
    }
};
export const deleteFile = {
    name: "bb_delete_file",
    title: "Delete a file",
    description: "Remove a file from 'branch' with a commit. The commit message is 'Delete <path>' by default.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "path", "branch"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            path: { type: "string" },
            branch: { type: "string" },
            message: { type: "string" }
        }
    },
    async run(client, input) {
        const filePath = String(input.path).replace(/^\/+/, "");
        await client.request("DELETE", `/projects/${input.projectKey}/repos/${input.repoSlug}/files/${filePath}`, {
            params: { at: input.branch },
            body: { message: input.message ?? `Delete ${input.path}` }
        });
        return [{ type: "text", text: JSON.stringify({ message: `File '${input.path}' deleted` }, null, 2) }];
    }
};
