import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequestHandler } from "react-router";

const ROOT = process.cwd();
const CLIENT_DIR = path.join(ROOT, "build", "client");
const BUILD_RESULT_PATH = path.join(ROOT, ".vercel", "react-router-build-result.json");
const VERCEL_JSON_PATH = path.join(ROOT, "vercel.json");

let passed = 0;
async function check(name, fn) {
    try {
        await fn();
        console.log(`PASS: ${name}`);
        passed++;
    } catch (err) {
        console.error(`FAIL: ${name}`);
        console.error(err);
        process.exitCode = 1;
    }
}

function readClientFile(...parts) {
    const filePath = path.join(CLIENT_DIR, ...parts);
    assert.ok(fs.existsSync(filePath), `Expected prerendered file to exist: ${filePath}`);
    return fs.readFileSync(filePath, "utf8");
}

async function main() {
    // 1. Validate vercel.json
    await check("vercel.json has trailingSlash: false, 301 redirects, and sitemap.xml headers", () => {
        const cfg = JSON.parse(fs.readFileSync(VERCEL_JSON_PATH, "utf8"));
        assert.equal(cfg.trailingSlash, false);
        assert.ok(Array.isArray(cfg.redirects) && cfg.redirects.length >= 10);
        for (const r of cfg.redirects) {
            assert.equal(r.statusCode, 301, `Redirect ${r.source} must use 301`);
        }
        const sitemapHeaderRule = cfg.headers?.find((h) => h.source === "/sitemap.xml");
        assert.ok(sitemapHeaderRule, "Expected /sitemap.xml header rule");
        const cc = sitemapHeaderRule.headers.find((h) => h.key === "Cache-Control")?.value || "";
        assert.match(cc, /s-maxage=86400/);
        assert.match(cc, /stale-while-revalidate=604800/);
    });

    // 2. Validate .vercel/react-router-build-result.json
    const buildResult = JSON.parse(fs.readFileSync(BUILD_RESULT_PATH, "utf8"));
    const bundleEntry = Object.values(buildResult.buildManifest.serverBundles)[0];
    assert.ok(bundleEntry?.file, "Server bundle file missing in react-router-build-result.json");
    const serverBuildPath = path.join(ROOT, bundleEntry.file);

    await check("All expected static & blog routes + sitemap.xml are prerendered in build/client", () => {
        const expectedHtmlRoutes = [
            "",
            "solutions",
            "hero-cases",
            "case-studies",
            "about",
            "blog",
            "calculators",
            "calculators/walking-beam-furnace-efficiency-calculator",
            "calculators/reheating-furnace-heat-balance",
            "furnaces/walking-beam-reheating-furnace",
            "optimization/furnace-efficiency-upgrades",
            "resources/reheating-furnace-shutdown-maintenance-checklist",
            "vi",
            "vi/solutions",
            "vi/hero-cases",
            "vi/about",
            "vi/blog",
            "vi/lp/cbam-steel-vietnam",
            "vi/calculators",
            "vi/calculators/walking-beam-furnace-efficiency-calculator",
            "vi/calculators/reheating-furnace-heat-balance",
            "vi/optimization/furnace-efficiency-upgrades",
            "vi/resources/reheating-furnace-shutdown-maintenance-checklist",
            "id",
            "id/solutions",
            "id/blog",
            "id/calculators",
            "id/calculators/walking-beam-furnace-efficiency-calculator",
            "id/optimization/furnace-efficiency-upgrades",
        ];

        for (const rel of expectedHtmlRoutes) {
            const htmlPath = rel ? path.join(CLIENT_DIR, rel, "index.html") : path.join(CLIENT_DIR, "index.html");
            assert.ok(fs.existsSync(htmlPath), `Missing prerendered HTML: ${htmlPath}`);
            const dataPath = rel ? path.join(CLIENT_DIR, `${rel}.data`) : path.join(CLIENT_DIR, "_root.data");
            assert.ok(fs.existsSync(dataPath), `Missing prerendered .data: ${dataPath}`);
        }

        // Blog posts across en, vi, id
        for (const [dir, prefix] of [
            ["en", "blog"],
            ["vi", "vi/blog"],
            ["id", "id/blog"],
        ]) {
            const files = fs
                .readdirSync(path.join(ROOT, "content", "blog", dir))
                .filter((f) => f.endsWith(".mdx") || f.endsWith(".md"));
            for (const file of files) {
                const slug = file.replace(/\.mdx?$/, "");
                const htmlPath = path.join(CLIENT_DIR, prefix, slug, "index.html");
                const dataPath = path.join(CLIENT_DIR, prefix, `${slug}.data`);
                assert.ok(fs.existsSync(htmlPath), `Missing prerendered blog HTML: ${htmlPath}`);
                assert.ok(fs.existsSync(dataPath), `Missing prerendered blog .data: ${dataPath}`);
            }
        }

        // Redirect routes MUST NOT be prerendered
        for (const redirectRel of ["pt-br", "vi/case-studies", "id/about"]) {
            assert.ok(
                !fs.existsSync(path.join(CLIENT_DIR, redirectRel, "index.html")),
                `Redirect route ${redirectRel} should not be prerendered`
            );
        }

        // Static sitemap.xml
        const sitemapXml = readClientFile("sitemap.xml");
        assert.match(sitemapXml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
        assert.match(sitemapXml, /<loc>https:\/\/www\.ecoreheating\.com\/blog\/reheating-furnace-fuel-saving-guide<\/loc>/);
        assert.match(sitemapXml, /<loc>https:\/\/www\.ecoreheating\.com\/vi\/blog\/reheating-furnace-fuel-saving-guide<\/loc>/);
    });

    await check("Prerendered HTML preserves exact canonical, og:url (no trailing slash), and hreflang alternates", () => {
        const rootHtml = readClientFile("index.html");
        assert.match(rootHtml, /<html lang="en"/);
        assert.match(rootHtml, /<link rel="canonical" href="https:\/\/www\.ecoreheating\.com"\/>/);
        assert.match(rootHtml, /property="og:url" content="https:\/\/www\.ecoreheating\.com"/);

        const viHtml = readClientFile("vi", "index.html");
        assert.match(viHtml, /<html lang="vi"/);
        assert.match(viHtml, /<link rel="canonical" href="https:\/\/www\.ecoreheating\.com\/vi"\/>/);
        assert.match(viHtml, /property="og:url" content="https:\/\/www\.ecoreheating\.com\/vi"/);

        const lpHtml = readClientFile("vi", "lp", "cbam-steel-vietnam", "index.html");
        assert.match(lpHtml, /<link rel="canonical" href="https:\/\/www\.ecoreheating\.com\/vi\/lp\/cbam-steel-vietnam"\/>/);
        assert.ok(!lpHtml.includes("cbam-steel-vietnam/\""), "LP canonical/og:url must not have trailing slash");

        // EN-only blog post: must show en + x-default, NOT vi/id/pt-br
        const enOnlyBlogHtml = readClientFile("blog", "evn-decision-963-reheating-furnace-load-shifting", "index.html");
        assert.match(enOnlyBlogHtml, /<link rel="canonical" href="https:\/\/www\.ecoreheating\.com\/blog\/evn-decision-963-reheating-furnace-load-shifting"\/>/);
        assert.match(enOnlyBlogHtml, /hrefLang="en"|hreflang="en"/i);
        assert.match(enOnlyBlogHtml, /hrefLang="x-default"|hreflang="x-default"/i);
        assert.ok(!/hreflang="vi"/i.test(enOnlyBlogHtml), "EN-only post must not emit vi hreflang");
        assert.ok(!/hreflang="id"/i.test(enOnlyBlogHtml), "EN-only post must not emit id hreflang");
        assert.ok(!/hreflang="pt-br"/i.test(enOnlyBlogHtml), "EN-only post must not emit pt-br hreflang");

        // EN + VI blog post (no ID): must show en, vi, x-default, NOT id/pt-br
        const enViBlogHtml = readClientFile("blog", "reheating-furnace-fuel-saving-guide", "index.html");
        assert.match(enViBlogHtml, /hreflang="en"/i);
        assert.match(enViBlogHtml, /hreflang="vi"/i);
        assert.ok(!/hreflang="id"/i.test(enViBlogHtml), "EN+VI post must not emit id hreflang");

        // EN + VI + ID blog post: must show en, vi, id, x-default, NOT pt-br
        const triLangBlogHtml = readClientFile(
            "id",
            "blog",
            "asean-steel-energy-efficiency-vietnam-and-indonesia-reheating-furnace-roadmap",
            "index.html"
        );
        assert.match(triLangBlogHtml, /<html lang="id"/);
        assert.match(triLangBlogHtml, /hreflang="en"/i);
        assert.match(triLangBlogHtml, /hreflang="vi"/i);
        assert.match(triLangBlogHtml, /hreflang="id"/i);
        assert.ok(!/hreflang="pt-br"/i.test(triLangBlogHtml));
    });

    // 3. Test live SSR server handler directly
    const serverBuild = await import(pathToFileURL(serverBuildPath).href);
    const handler = createRequestHandler(serverBuild, "production");

    const req = (pathname, method = "GET") =>
        handler(new Request(`https://www.ecoreheating.com${pathname}`, { method }));

    await check("SSR GET / returns 200 with 24h CDN Cache-Control + 7d SWR", async () => {
        const res = await req("/");
        assert.equal(res.status, 200);
        const cc = res.headers.get("Cache-Control") || "";
        const cdnCc = res.headers.get("CDN-Cache-Control") || "";
        const vercelCc = res.headers.get("Vercel-CDN-Cache-Control") || "";
        assert.match(cc, /s-maxage=86400/);
        assert.match(cc, /stale-while-revalidate=604800/);
        assert.match(cdnCc, /s-maxage=86400/);
        assert.match(vercelCc, /s-maxage=86400/);
        const html = await res.text();
        assert.match(html, /<link rel="canonical" href="https:\/\/www\.ecoreheating\.com"\/>/);
    });

    await check("SSR GET /blog/reheating-furnace-fuel-saving-guide returns 200 with CDN cache headers", async () => {
        const res = await req("/blog/reheating-furnace-fuel-saving-guide");
        assert.equal(res.status, 200);
        assert.match(res.headers.get("Cache-Control") || "", /s-maxage=86400/);
        assert.match(res.headers.get("Vercel-CDN-Cache-Control") || "", /s-maxage=86400/);
    });

    await check("SSR Single Fetch .data for valid route returns 200 with CDN cache headers", async () => {
        const res = await req("/blog/reheating-furnace-fuel-saving-guide.data");
        assert.equal(res.status, 200);
        assert.match(res.headers.get("Cache-Control") || "", /s-maxage=86400/);
        assert.match(res.headers.get("Vercel-CDN-Cache-Control") || "", /s-maxage=86400/);
    });

    await check("SSR GET /sitemap.xml returns 200 XML with 24h CDN cache headers", async () => {
        const res = await req("/sitemap.xml");
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("Content-Type"), "application/xml; charset=utf-8");
        assert.match(res.headers.get("Cache-Control") || "", /s-maxage=86400/);
        assert.match(res.headers.get("Vercel-CDN-Cache-Control") || "", /s-maxage=86400/);
        const body = await res.text();
        assert.match(body, /<urlset /);
    });

    await check("SSR trailing slash returns 301 redirect preserving query string", async () => {
        const res = await req("/blog/?utm_source=test");
        assert.equal(res.status, 301);
        assert.equal(res.headers.get("Location"), "/blog?utm_source=test");
    });

    await check("SSR pruned redirect routes return 301", async () => {
        const res1 = await req("/pt-br/solutions");
        assert.equal(res1.status, 301);
        assert.equal(res1.headers.get("Location"), "/solutions");

        const res2 = await req("/vi/case-studies");
        assert.equal(res2.status, 301);
        assert.equal(res2.headers.get("Location"), "/vi");
    });

    await check("SSR unknown blog slug returns 404 with Cache-Control: no-store (never cached 24h)", async () => {
        const res = await req("/blog/this-slug-does-not-exist-404");
        assert.equal(res.status, 404);
        assert.equal(res.headers.get("Cache-Control"), "no-store");
        assert.equal(res.headers.get("CDN-Cache-Control"), null);
        assert.equal(res.headers.get("Vercel-CDN-Cache-Control"), null);
    });

    await check("SSR unknown blog slug .data returns 404 with Cache-Control: no-store", async () => {
        const res = await req("/blog/this-slug-does-not-exist-404.data");
        assert.equal(res.status, 404);
        assert.equal(res.headers.get("Cache-Control"), "no-store");
        assert.equal(res.headers.get("CDN-Cache-Control"), null);
        assert.equal(res.headers.get("Vercel-CDN-Cache-Control"), null);
    });

    await check("SSR completely unknown route returns 404 with Cache-Control: no-store", async () => {
        const res = await req("/non-existent-page-xyz");
        assert.equal(res.status, 404);
        assert.equal(res.headers.get("Cache-Control"), "no-store");
        assert.equal(res.headers.get("CDN-Cache-Control"), null);
        assert.equal(res.headers.get("Vercel-CDN-Cache-Control"), null);
    });

    if (process.exitCode && process.exitCode !== 0) {
        process.exit(process.exitCode);
    }
    console.log(`\nAll ${passed} verification checks passed!`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
