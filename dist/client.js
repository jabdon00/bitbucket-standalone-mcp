const API_BASE = "/rest/api/1.0";
const PAGE_SIZE = 25;
export class BitbucketClient {
    baseUrl;
    authHeader;
    constructor(opts) {
        this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
        this.authHeader = "Basic " + Buffer.from(`${opts.username}:${opts.password}`).toString("base64");
    }
    async request(method, path, opts = {}) {
        const url = new URL(this.baseUrl + API_BASE + path);
        if (opts.params) {
            for (const [key, value] of Object.entries(opts.params)) {
                if (value === undefined || value === null || value === "")
                    continue;
                url.searchParams.set(key, String(value));
            }
        }
        const headers = {
            Authorization: this.authHeader,
            Accept: "application/json"
        };
        let body;
        if (opts.body !== undefined) {
            headers["Content-Type"] = "application/json";
            body = JSON.stringify(opts.body);
        }
        const res = await fetch(url, { method, headers, body });
        const text = await res.text();
        if (!res.ok) {
            let detail = text;
            try {
                const parsed = JSON.parse(text);
                detail = JSON.stringify(parsed, null, 2);
            }
            catch {
                // keep raw text
            }
            throw new Error(`Bitbucket API ${res.status} ${res.statusText}: ${method} ${path}\n${detail}`);
        }
        if (!text)
            return undefined;
        return JSON.parse(text);
    }
    async list(path, params = {}) {
        const pageSize = params.pageSize ?? params.limit ?? PAGE_SIZE;
        const limit = Math.min(Number(pageSize), 100);
        const start = Number(params.start ?? (params.page ?? 0) * limit);
        const query = {
            ...params,
            start,
            limit
        };
        delete query.page;
        delete query.pageSize;
        const raw = await this.request("GET", path, { params: query });
        const values = Array.isArray(raw) ? raw : raw.values ?? [];
        const isLastPage = Array.isArray(raw) ? true : Boolean(raw.isLastPage ?? true);
        return {
            values,
            isLastPage,
            nextPage: isLastPage ? null : start + limit
        };
    }
    async rawFile(path) {
        const url = new URL(this.baseUrl + path);
        const res = await fetch(url, {
            headers: { Authorization: this.authHeader }
        });
        if (!res.ok) {
            const text = await res.text();
            throw new Error(`Bitbucket raw ${res.status}: ${path}\n${text}`);
        }
        return res.text();
    }
}
export function readEnv(processEnv) {
    const baseUrl = processEnv.BITBUCKET_URL ?? "http://vcs.tiddev.com";
    const username = processEnv.BITBUCKET_USERNAME;
    const password = processEnv.BITBUCKET_PASSWORD;
    if (!username || !password) {
        throw new Error("Missing credentials: set BITBUCKET_USERNAME and BITBUCKET_PASSWORD environment variables (optionally BITBUCKET_URL).");
    }
    return { baseUrl, username, password };
}
export function json(value) {
    return [
        {
            type: "text",
            text: typeof value === "string" ? value : JSON.stringify(value, null, 2)
        }
    ];
}
