import fs from "node:fs";
import path from "node:path";
import { vercelPreset } from "@vercel/react-router/vite";
import type { Config } from "@react-router/dev/config";

// Redirect routes return 301 and are served at the Vercel Edge via vercel.json;
// exclude them from static 200 HTML prerendering.
const REDIRECT_PATHS = new Set([
    "/vi/case-studies",
    "/vi/furnaces/walking-beam-reheating-furnace",
    "/id/about",
    "/id/hero-cases",
    "/id/case-studies",
    "/id/calculators/reheating-furnace-heat-balance",
    "/id/furnaces/walking-beam-reheating-furnace",
    "/id/resources/reheating-furnace-shutdown-maintenance-checklist",
    "/pt-br",
]);

function getBlogPrerenderPaths(): string[] {
    const blogRoot = path.join(process.cwd(), "content/blog");
    const locales = [
        { dir: "en", prefix: "/blog" },
        { dir: "vi", prefix: "/vi/blog" },
        { dir: "id", prefix: "/id/blog" },
    ];

    const paths: string[] = [];
    for (const { dir, prefix } of locales) {
        const dirPath = path.join(blogRoot, dir);
        if (!fs.existsSync(dirPath)) continue;
        const files = fs
            .readdirSync(dirPath)
            .filter((file) => file.endsWith(".mdx") || file.endsWith(".md"))
            .sort();
        for (const file of files) {
            const slug = file.replace(/\.mdx?$/, "");
            paths.push(`${prefix}/${slug}`);
        }
    }
    return paths;
}

export default {
    ssr: true,
    presets: [vercelPreset()],
    async prerender({ getStaticPaths }) {
        const staticPaths = getStaticPaths().filter((p) => !REDIRECT_PATHS.has(p));
        const blogPaths = getBlogPrerenderPaths();
        return Array.from(new Set([...staticPaths, ...blogPaths]));
    },
} satisfies Config;
