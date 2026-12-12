import type {
    AppLoadContext,
    EntryContext,
    HandleDataRequestFunction,
} from "react-router";
import {
    handleRequest as vercelHandleRequest,
    streamTimeout,
} from "@vercel/react-router/entry.server";

export { streamTimeout };

const PUBLIC_CACHE_CONTROL =
    "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800";
const CDN_CACHE_CONTROL = "public, s-maxage=86400, stale-while-revalidate=604800";

function applyCdnCacheHeaders(
    headers: Headers,
    statusCode: number,
    method: string
) {
    if (statusCode >= 400) {
        headers.set("Cache-Control", "no-store");
        headers.delete("CDN-Cache-Control");
        headers.delete("Vercel-CDN-Cache-Control");
        return;
    }

    if (
        (method === "GET" || method === "HEAD") &&
        statusCode === 200 &&
        !headers.has("Cache-Control")
    ) {
        headers.set("Cache-Control", PUBLIC_CACHE_CONTROL);
        headers.set("CDN-Cache-Control", CDN_CACHE_CONTROL);
        headers.set("Vercel-CDN-Cache-Control", CDN_CACHE_CONTROL);
    }
}

export default function handleRequest(
    request: Request,
    responseStatusCode: number,
    responseHeaders: Headers,
    routerContext: EntryContext,
    loadContext: AppLoadContext
) {
    applyCdnCacheHeaders(responseHeaders, responseStatusCode, request.method);
    return vercelHandleRequest(
        request,
        responseStatusCode,
        responseHeaders,
        routerContext,
        loadContext
    );
}

export const handleDataRequest: HandleDataRequestFunction = (
    response,
    { request }
) => {
    applyCdnCacheHeaders(response.headers, response.status, request.method);
    return response;
};
