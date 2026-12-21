import { existsSync } from "node:fs";
import { chromium, defineConfig } from "@playwright/test";

const port = 4174;
const baseURL = `http://127.0.0.1:${port}`;
const server = `
  import { createServer } from "node:http";
  import { readFile } from "node:fs/promises";
  import { extname, resolve, sep } from "node:path";
  const root = resolve("dist");
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
    ".woff2": "font/woff2", ".mp3": "audio/mpeg" };
  createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, "${baseURL}").pathname);
      const file = resolve(root, "." + path, extname(path) ? "" : "index.html");
      if (!file.startsWith(root + sep)) throw new Error("Outside dist");
      const body = await readFile(file);
      response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", "Content-Length": body.length });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  }).listen(${port}, "127.0.0.1");
`;

export default defineConfig({
  testDir: "./tests",
  testMatch: "atlas.spec.ts",
  use: {
    baseURL,
    // The village is a WebGL scene; on a Mac, draw it with the GPU instead of a software renderer that eats every core.
    ...(process.platform === "darwin" ? { launchOptions: { args: ["--use-angle=metal"] } } : {}),
    ...(!existsSync(chromium.executablePath()) && existsSync("/Applications/Google Chrome.app") ? { channel: "chrome" } : {}),
  },
  webServer: { command: `node --input-type=module -e '${server}'`, url: baseURL },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
