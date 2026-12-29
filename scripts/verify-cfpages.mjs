import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const VERCEL_JSON_PATH = path.join(ROOT, "vercel.json");
const CLIENT_DIR = path.join(ROOT, "build", "client");
const CF_DIR = path.join(ROOT, "dist-cfpages");
const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB CF Pages per-file limit
const MAX_FILES = 20000; // CF Pages file count limit

let passed = 0;
function check(name, fn) {
    try {
        fn();
        console.log(`PASS: ${name}`);
        passed++;
    } catch (err) {
        console.error(`FAIL: ${name}`);
        console.error(err);
        process.exitCode = 1;
    }
}

function parseRedirects(filePath) {
    const text = fs.readFileSync(filePath, "utf8");
    return text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
        .map((line) => {
            assert.ok(line.length <= 1000, `Redirect line exceeds 1000 chars: ${line}`);
            const parts = line.split(/\s+/);
            assert.equal(parts.length, 3, `Expected 3 tokens in redirect line: ${line}`);
            return { source: parts[0], destination: parts[1], status: Number(parts[2]) };
        });
}

function parseHeaders(filePath) {
    const text = fs.readFileSync(filePath, "utf8");
    const rules = [];
    let current = null;
    for (const raw of text.split(/\r?\n/)) {
        if (!raw.trim() || raw.trim().startsWith("#")) continue;
        assert.ok(raw.length <= 2000, `Header line exceeds 2000 chars: ${raw}`);
        if (/^\S/.test(raw)) {
            current = { pattern: raw.trim(), headers: new Map() };
            rules.push(current);
        } else {
            assert.ok(current, `Header line without path block: ${raw}`);
            const idx = raw.indexOf(":");
            assert.ok(idx > 0, `Invalid header line: ${raw}`);
            const key = raw.slice(0, idx).trim().toLowerCase();
            const val = raw.slice(idx + 1).trim();
            current.headers.set(key, val);
        }
    }
    return rules;
}

function walkFiles(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkFiles(full, out);
        else out.push(full);
    }
    return out;
}

function main() {
    const vercelCfg = JSON.parse(fs.readFileSync(VERCEL_JSON_PATH, "utf8"));

    check("public/_redirects exists, has no loops against build/client, and matches vercel.json redirects", () => {
        const rules = parseRedirects(path.join(ROOT, "public", "_redirects"));
        const bySource = new Map(rules.map((r) => [r.source, r]));

        for (const vr of vercelCfg.redirects) {
            const expectedSrc = vr.source.replace("/:path*", "/*");
            const expectedDst = vr.destination.replace("/:path*", "/:splat");
            const match = bySource.get(expectedSrc);
            assert.ok(match, `Missing vercel.json redirect in public/_redirects: ${expectedSrc}`);
            assert.equal(match.destination, expectedDst, `Destination mismatch for ${expectedSrc}`);
            assert.equal(match.status, vr.statusCode, `Status mismatch for ${expectedSrc}`);
        }

        // Static rules must precede wildcard /pt-br/*
        const wildcardIdx = rules.findIndex((r) => r.source.includes("*"));
        if (wildcardIdx >= 0) {
            for (let i = wildcardIdx + 1; i < rules.length; i++) {
                assert.ok(
                    rules[i].source.includes("*"),
                    `Static rule ${rules[i].source} appears after wildcard rule`
                );
            }
        }

        // No rule in public/_redirects may match an existing prerendered file (prevents loops)
        for (const r of rules) {
            if (r.source.includes("*")) continue;
            assert.notEqual(r.source, r.destination, `Self-redirect detected: ${r.source}`);
            const clean = r.source.replace(/^\/+/, "").replace(/\/+$/, "");
            const nestedHtml = path.join(CLIENT_DIR, clean, "index.html");
            assert.ok(
                !fs.existsSync(nestedHtml),
                `public/_redirects rule ${r.source} conflicts with ${nestedHtml} (would loop on CF Pages)`
            );
        }
    });

    check("dist-cfpages has 51 flattened HTML routes, 0 nested non-root index.html, 52 .data files, sitemap.xml, and 404.html", () => {
        const files = walkFiles(CF_DIR);
        assert.ok(files.length <= MAX_FILES, `Too many files: ${files.length} > ${MAX_FILES}`);

        for (const f of files) {
            const stat = fs.statSync(f);
            assert.ok(stat.size <= MAX_FILE_BYTES, `File exceeds 25 MiB: ${f} (${stat.size})`);
        }

        const htmlFiles = files.filter((f) => f.endsWith(".html"));
        const relHtml = htmlFiles.map((f) => path.relative(CF_DIR, f).split(path.sep).join("/"));
        assert.ok(relHtml.includes("index.html"), "Missing root index.html");
        assert.ok(relHtml.includes("404.html"), "Missing root 404.html");

        const nestedIndex = relHtml.filter((r) => r !== "index.html" && r.endsWith("/index.html"));
        assert.deepEqual(nestedIndex, [], `Unexpected nested index.html files: ${nestedIndex.join(", ")}`);

        // 51 prerendered routes + 404.html = 52 html files
        assert.equal(relHtml.length, 52, `Expected 52 HTML files (51 routes + 404.html), got ${relHtml.length}`);

        const dataFiles = files.filter((f) => f.endsWith(".data"));
        assert.equal(dataFiles.length, 52, `Expected 52 .data files, got ${dataFiles.length}`);

        assert.ok(fs.existsSync(path.join(CF_DIR, "sitemap.xml")), "Missing sitemap.xml");
        assert.ok(fs.existsSync(path.join(CF_DIR, "robots.txt")), "Missing robots.txt");
    });

    check("dist-cfpages/_redirects covers all vercel.json redirects + all 50 live trailing-slash 301s with zero loops", () => {
        const rules = parseRedirects(path.join(CF_DIR, "_redirects"));
        const dynamicCount = rules.filter((r) => r.source.includes("*")).length;
        const staticCount = rules.length - dynamicCount;
        assert.ok(staticCount <= 2000 && dynamicCount <= 100);

        const bySource = new Map(rules.map((r) => [r.source, r]));

        // Wildcard must be last
        const wildcardIdx = rules.findIndex((r) => r.source.includes("*"));
        assert.equal(wildcardIdx, rules.length - 1, "Wildcard rule should be at the end");

        // All vercel.json redirects present
        for (const vr of vercelCfg.redirects) {
            const src = vr.source.replace("/:path*", "/*");
            const dst = vr.destination.replace("/:path*", "/:splat");
            assert.equal(bySource.get(src)?.destination, dst);
            assert.equal(bySource.get(src)?.status, 301);
        }

        // Every flattened HTML route has a trailing-slash 301 redirect and NO loop
        const files = walkFiles(CF_DIR).filter((f) => f.endsWith(".html"));
        for (const f of files) {
            const rel = path.relative(CF_DIR, f).split(path.sep).join("/");
            if (rel === "index.html" || rel === "404.html") continue;
            const routePath = "/" + rel.replace(/\.html$/, "");
            const rule = bySource.get(`${routePath}/`);
            assert.ok(rule, `Missing trailing-slash 301 rule for ${routePath}/`);
            assert.equal(rule.destination, routePath);
            assert.equal(rule.status, 301);
            // Destination must NOT have a rule redirecting back
            assert.ok(!bySource.has(routePath), `Potential loop: rule exists for target ${routePath}`);
        }
    });

    check("dist-cfpages/_headers matches vercel.json sitemap.xml headers, stays <= 100 rules, and never caches 404 aggressively", () => {
        const rules = parseHeaders(path.join(CF_DIR, "_headers"));
        assert.ok(rules.length <= 100, `Header rule count ${rules.length} exceeds 100`);

        const byPattern = new Map(rules.map((r) => [r.pattern, r.headers]));

        // /* must NOT set Cache-Control (would cache 404s!)
        const wildcardHeaders = byPattern.get("/*");
        assert.ok(wildcardHeaders, "Missing /* security headers rule");
        assert.ok(!wildcardHeaders.has("cache-control"), "/* must NOT set Cache-Control");
        assert.equal(wildcardHeaders.get("x-content-type-options"), "nosniff");

        // /404.html must explicitly disable caching
        assert.equal(byPattern.get("/404.html")?.get("cache-control"), "no-store");

        // /sitemap.xml parity with vercel.json
        const sitemapVercel = vercelCfg.headers.find((h) => h.source === "/sitemap.xml");
        const sitemapCf = byPattern.get("/sitemap.xml");
        assert.ok(sitemapCf, "Missing /sitemap.xml rule in _headers");
        for (const h of sitemapVercel.headers) {
            if (h.key === "Vercel-CDN-Cache-Control") continue;
            assert.equal(sitemapCf.get(h.key.toLowerCase()), h.value, `Mismatch for /sitemap.xml ${h.key}`);
        }

        // /assets/* immutable
        assert.equal(
            byPattern.get("/assets/*")?.get("cache-control"),
            "public, max-age=31536000, immutable"
        );

        // Verify all 51 routes have exact 24h CDN cache + 7d SWR, and unknown paths do NOT match any cache rule
        const files = walkFiles(CF_DIR).filter((f) => f.endsWith(".html"));
        for (const f of files) {
            const rel = path.relative(CF_DIR, f).split(path.sep).join("/");
            if (rel === "404.html") continue;
            const routePath = rel === "index.html" ? "/" : "/" + rel.replace(/\.html$/, "");
            const cc = byPattern.get(routePath)?.get("cache-control") || "";
            assert.match(cc, /s-maxage=86400/, `Missing s-maxage=86400 for ${routePath}`);
            assert.match(cc, /stale-while-revalidate=604800/, `Missing SWR for ${routePath}`);
        }

        // Ensure no broad /blog/* or /vi/* or /id/* rule could accidentally cache 404s
        for (const bad of ["/blog/*", "/vi/*", "/id/*", "/calculators/*"]) {
            assert.ok(!byPattern.has(bad), `Broad rule ${bad} would cache 404 responses!`);
        }
    });

    check("sitemap.xml contains 51 slashless non-root URLs matching flattened dist-cfpages HTML files", () => {
        const sitemap = fs.readFileSync(path.join(CF_DIR, "sitemap.xml"), "utf8");
        const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
        assert.equal(locs.length, 51, `Expected 51 URLs in sitemap.xml, got ${locs.length}`);
        for (const loc of locs) {
            const u = new URL(loc);
            if (u.pathname === "/") {
                assert.ok(fs.existsSync(path.join(CF_DIR, "index.html")));
            } else {
                assert.ok(!u.pathname.endsWith("/"), `Sitemap URL must not end with /: ${loc}`);
                const expectedHtml = path.join(CF_DIR, `${u.pathname.slice(1)}.html`);
                assert.ok(fs.existsSync(expectedHtml), `Missing HTML for sitemap URL ${loc}: ${expectedHtml}`);
            }
        }
    });

    if (process.exitCode && process.exitCode !== 0) {
        process.exit(process.exitCode);
    }
    console.log(`\nAll ${passed} Cloudflare Pages verification checks passed!`);
}

main();
