const commentsBase = (p, s, id) => `/projects/${p}/repos/${s}/pull-requests/${id}/comments`;
const ANNOTATABLE_PROPS = [
    {
        name: "line",
        type: "line",
        desc: "Text: base=1-based line number in the file; snippet=1-based line within the diff snippet",
    },
    {
        name: "lineType",
        type: "enum",
        values: ["ADDED", "REMOVED", "CONTEXT", "BEFORE", "AFTER"],
        desc: "Which side of the diff",
    },
    {
        name: "commentAnchor",
        type: "line",
        desc: "Anchor line for a comment tied to specific code",
    },
    {
        name: "commentAnchor2",
        type: "line",
        desc: "Second anchor line (for range comments)",
    },
    {
        name: "commentAnchorType",
        type: "ENUM",
        values: ["LINE", "RANGE", "FILE"],
        desc: "Line vs range vs file-level comment",
    },
];
export const listPullRequestComments = {
    name: "bb_list_pull_request_comments",
    title: "List PR comments",
    description: "List comments on a PR (including global and inline code comments). Each comment: id, text, author, state (OPEN/RESOLVED), anchored-to line/lineType, and web link. Paginated.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "prId"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            prId: { type: "number", description: "PR id" },
            path: {
                type: "string",
                description: "File path to retrieve comments for (required by this server). Pass e.g. 'src/foo.ts' for inline comments on that file.",
            },
            limit: { type: "number", minimum: 1, maximum: 100 },
            start: { type: "number", minimum: 0 },
        },
    },
    async run(client, input) {
        const r = await client.list(commentsBase(input.projectKey, input.repoSlug, input.prId), {
            limit: input.limit,
            start: input.start,
            path: input.path,
        });
        return [
            {
                type: "text",
                text: JSON.stringify(r.values.map((c) => ({
                    id: c.id,
                    text: c.text,
                    state: c.state,
                    author: c.author?.user?.name,
                    created: c.createdDate,
                    updated: c.updatedDate,
                    anchoredTo: (() => {
                        const a = c.anchor ?? c.anchoredTo;
                        if (!a)
                            return null;
                        return {
                            file: a.file?.path ?? a.path,
                            line: a.line,
                            lineType: a.lineType,
                            anchor: a.anchor,
                        };
                    })(),
                })), null, 2),
            },
        ];
    },
};
export const createPullRequestComment = {
    name: "bb_create_pull_request_comment",
    title: "Add a comment to a PR",
    description: "Add a comment on a PR. Inline code comments need 'anchoredTo' (file path + line number + lineType). Plain text goes in 'text'. Returns the created comment.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "prId", "text"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            prId: { type: "number" },
            text: {
                type: "string",
                description: "Comment body (supports inline markup)",
            },
            // Anchor
            anchoredToFile: {
                type: "string",
                description: "Relative file path for an inline comment, e.g. 'src/foo.ts'",
            },
            line: {
                type: "number",
                description: "REQUIRED for inline comments. Exact 1-based line number of the changed line in the SOURCE branch file. Equivalently, count from the @@ hunk header's +c value through context and + lines (skip - lines). This is the number of the line in the source branch, not the target branch.",
            },
            lineType: {
                type: "string",
                enum: ["ADDED", "REMOVED", "CONTEXT", "BEFORE", "AFTER"],
                description: "Side of the diff (ADDED/CONTEXT/BEFORE vs REMOVED/AFTER) — for inline comments",
            },
            // Anchor variant
            anchorType: {
                type: "string",
                enum: ["LINE", "RANGE", "FILE"],
                description: "Default LINE. Only use FILE when you intentionally want a file-level comment (no line). Prefer LINE.",
            },
            anchorId: {
                type: "number",
                description: "Anchor id (returned from the comment on inline create); required to reply to an existing comment",
            },
            parentCommentId: {
                type: "string",
                description: "Replying to an existing comment? Pass that comment id here; 'anchoredTo' fields are then ignored.",
            },
            diffType: {
                type: "string",
                enum: ["EFFECTIVE", "COMMIT", "NONE"],
                description: "Anchor diffType — defaults to 'EFFECTIVE' (PR-level diff). Use 'COMMIT' if you're anchoring to a specific commit's diff.",
            },
            fileType: {
                type: "string",
                enum: ["TO", "FROM", "NONE"],
                description: "Anchor side — defaults to 'TO' (the destination file version). Use 'FROM' when anchoring to a line that was removed.",
            },
        },
    },
    async run(client, input) {
        const base = {
            text: input.text ?? "",
            severity: "NORMAL", // حتماً در ریشه
        };
        if (input.parentCommentId) {
            base.parent = { id: input.parentCommentId };
        }
        else if (input.anchoredToFile) {
            // اگر line نیامده باشد، اصلاً anchor نساز → کامنت global نشود
            if (input.line === undefined && input.anchorType !== "FILE") {
                return [
                    {
                        type: "text",
                        text: JSON.stringify({
                            error: "line is required for inline comments. Pass the exact 1-based line number from the PR diff.",
                            message: "Comment NOT created",
                        }, null, 2),
                    },
                ];
            }
            const lineType = input.lineType ?? (input.anchorType === "RANGE" ? "CONTEXT" : "ADDED");
            const anchor = {
                diffType: input.diffType ?? "EFFECTIVE",
                path: input.anchoredToFile,
                lineType,
                fileType: input.fileType ?? "TO",
                // severity اینجا نباشد
            };
            if (input.line !== undefined) {
                anchor.line = input.line;
            }
            if (input.anchorType === "RANGE" && input.commentAnchor2 !== undefined) {
                anchor.endLine = input.commentAnchor2;
            }
            if (input.anchorType === "FILE" && input.line === undefined) {
                delete anchor.line;
                delete anchor.lineType;
            }
            base.anchor = anchor;
        }
        const r = await client.request("POST", commentsBase(input.projectKey, input.repoSlug, input.prId), {
            body: base,
        });
        return [
            {
                type: "text",
                text: JSON.stringify({
                    message: "Comment created",
                    id: r.id,
                    text: r.text,
                    anchoredTo: (() => {
                        const a = r.anchor ?? r.anchoredTo;
                        if (a)
                            return {
                                file: a.file?.path ?? a.path,
                                line: a.line,
                                lineType: a.lineType,
                                anchor: a.anchor,
                                orphaned: a.orphaned,
                            };
                        const b = base.anchor;
                        if (b)
                            return {
                                file: b.path,
                                line: b.line,
                                lineType: b.lineType,
                                anchor: null,
                            };
                        return null;
                    })(),
                }, null, 2),
            },
        ];
    },
};
export const updateComment = {
    name: "bb_update_comment",
    title: "Update a comment",
    description: "Edit the text of an existing comment. Returns the updated comment.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "prId", "commentId", "text"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            prId: { type: "number" },
            commentId: { type: "number" },
            text: { type: "string", description: "New text" },
        },
    },
    async run(client, input) {
        const base = commentsBase(input.projectKey, input.repoSlug, input.prId);
        const current = await client.request("GET", `${base}/${input.commentId}`);
        const body = {
            id: input.commentId,
            version: current.version,
            text: input.text,
            anchoredTo: current.anchoredTo ?? current.anchor ?? null,
        };
        const r = await client.request("PUT", `${base}/${input.commentId}`, {
            body,
        });
        return [
            {
                type: "text",
                text: JSON.stringify({ message: "Comment updated", id: r.id, text: r.text }, null, 2),
            },
        ];
    },
};
export const deleteComment = {
    name: "bb_delete_comment",
    title: "Delete a comment",
    description: "Delete a comment. Returns confirmation.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "prId", "commentId"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            prId: { type: "number" },
            commentId: { type: "number" },
        },
    },
    async run(client, input) {
        await client.request("DELETE", `${commentsBase(input.projectKey, input.repoSlug, input.prId)}/${input.commentId}`);
        return [
            {
                type: "text",
                text: JSON.stringify({ message: `Comment ${input.commentId} deleted` }, null, 2),
            },
        ];
    },
};
export const resolveComment = {
    name: "bb_resolve_comment",
    title: "Resolve a comment",
    description: "Mark a comment as resolved. Resolving a parent resolves the whole thread.",
    inputSchema: {
        type: "object",
        required: ["projectKey", "repoSlug", "prId", "commentId"],
        properties: {
            projectKey: { type: "string" },
            repoSlug: { type: "string" },
            prId: { type: "number" },
            commentId: { type: "number" },
        },
    },
    async run(client, input) {
        const r = await client.request("PUT", `${commentsBase(input.projectKey, input.repoSlug, input.prId)}/${input.commentId}`, { body: { state: "RESOLVED" } });
        return [
            {
                type: "text",
                text: JSON.stringify({ message: "Comment resolved", id: r.id, state: r.state }, null, 2),
            },
        ];
    },
};
