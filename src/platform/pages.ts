// Addresses that are neither the API nor a file. The host serves files by itself; what it does not have comes here.

import { tagsFor, withTags } from "./share-tags.js";

export interface Files {
  fetch(url: string, init: { method: string; headers: Record<string, string> }): Promise<Response>;
}

const SERVER = /^\/(api|mcp|admin)(\/|$)/;
/** Where only files live, and files at the top ("/favicon.ico"). A page's address can have a dot further down. */
const FILE = /^\/(assets|brand|venues|film)\/|^\/[^/]+\.\w+$/;

/**
 * Null for the server's own addresses. A file that is not there says 404 and is not kept: built files may be kept
 * for a year, and a page kept under a script's name would break the site for that long. Any other address is
 * the app's to answer, so it gets the app's shell.
 */
export async function pageFor(request: Request, files: Files | undefined): Promise<Response | null> {
  const { pathname, origin } = new URL(request.url);
  if (SERVER.test(pathname)) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  if (files === undefined || FILE.test(pathname)) return new Response("not found", { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain" } });
  const tags = tagsFor(pathname);
  if (tags === null) return files.fetch(`${origin}/shell`, { method: request.method, headers: Object.fromEntries(request.headers) });
  // The same shell with other words in its head, so the file's own tag for "not changed" would be wrong.
  const shell = await files.fetch(`${origin}/shell`, { method: "GET", headers: {} });
  const headers = new Headers(shell.headers);
  for (const name of ["etag", "last-modified", "content-length", "content-encoding"]) headers.delete(name);
  return new Response(request.method === "HEAD" ? null : withTags(await shell.text(), tags), { status: shell.status, headers });
}
