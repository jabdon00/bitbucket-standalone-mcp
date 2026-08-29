import { z } from "zod";
export const repoKeys = z.object({
    projectKey: z
        .string()
        .describe("Exact uppercase Bitbucket PROJECT KEY (e.g. 'USDMF', 'BBC'). Source: bb_list_projects / bb_search_repositories / bb_detect_repo. The API rejects lowercase keys and display names (e.g. 'tata') with 404 NoSuchProjectException."),
    repoSlug: z
        .string()
        .describe("Exact lowercase repo SLUG (e.g. 'tata_karen'), as returned by bb_search_repositories / bb_detect_repo. Not a display name like 'karen'."),
});
export const repoKeysDesc = "Two-tier repository identification for Bitbucket Server: project key + repository slug";
