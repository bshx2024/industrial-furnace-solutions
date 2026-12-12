import fs from "fs";
import path from "path";
import matter from "gray-matter";
import readingTime from "reading-time";

export interface Post {
    slug: string;
    title: string;
    description: string;
    date: string;
    author: string;
    authorTitle?: string;
    authorBio?: string;
    tags: string[];
    image: string;
    lang: string;
    readingTime: string;
    content: string;
    faq?: { question: string; answer: string }[];
}

export interface PostListItem extends Omit<Post, "content"> { }

const BLOG_PATH = path.join(process.cwd(), "content/blog");
const IS_PROD = process.env.NODE_ENV === "production";

interface LangCache {
    list: PostListItem[];
    bySlug: Map<string, Post>;
}

const langCache = new Map<string, LangCache>();

function loadLangCache(lang: string): LangCache {
    if (IS_PROD) {
        const cached = langCache.get(lang);
        if (cached) return cached;
    }

    const langPath = path.join(BLOG_PATH, lang);
    const bySlug = new Map<string, Post>();
    const list: PostListItem[] = [];

    if (fs.existsSync(langPath)) {
        const files = fs
            .readdirSync(langPath)
            .filter((file) => file.endsWith(".mdx") || file.endsWith(".md"));

        for (const file of files) {
            const fullPath = path.join(langPath, file);
            const fileContent = fs.readFileSync(fullPath, "utf-8");
            const { data, content } = matter(fileContent);
            const stats = readingTime(content);
            const slug = (data.slug || file.replace(/\.mdx?$/, "")) as string;

            const listItem = {
                ...(data as any),
                slug,
                lang,
                readingTime: stats.text,
            } as PostListItem;

            list.push(listItem);
            bySlug.set(slug, { ...listItem, content });
        }

        list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }

    const entry: LangCache = { list, bySlug };
    if (IS_PROD) {
        langCache.set(lang, entry);
    }
    return entry;
}

export async function getAllPosts(lang: string): Promise<PostListItem[]> {
    return loadLangCache(lang).list;
}

export async function getPostBySlug(slug: string, lang: string): Promise<Post | null> {
    return loadLangCache(lang).bySlug.get(slug) ?? null;
}

export function postExists(slug: string, lang: string): boolean {
    return loadLangCache(lang).bySlug.has(slug);
}
