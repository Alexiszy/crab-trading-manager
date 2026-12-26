import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const svgUrl = (name) =>
  "data:image/svg+xml;base64," + readFileSync(new URL("./public/" + name, import.meta.url)).toString("base64");
const cspHash = (text) => "'sha256-" + createHash("sha256").update(text).digest("base64") + "'";

function inlineEntry(bundle) {
  const html = bundle["index.html"];
  const script = Object.values(bundle).find(file => file.type === "chunk" && file.isEntry);
  const style = Object.values(bundle).find(file => file.fileName.endsWith(".css"));
  const scriptTag = '<script type="module" crossorigin src="./' + script.fileName + '"></script>';
  const styleTag = '<link rel="stylesheet" crossorigin href="./' + style.fileName + '">';
  if (!html.source.includes(scriptTag) || !html.source.includes(styleTag)) {
    throw new Error("Cannot locate the generated script and stylesheet for the offline entry.");
  }
  const icon = svgUrl("favicon.svg");
  // Hash the exact text parsed by HTML, including its normalized line endings.
  const code = script.code.replaceAll("./favicon.svg", icon).replaceAll("./lake.svg", svgUrl("lake.svg"))
    .replace(/<\/(?=script)/gi, "<\\/").replace(/\r\n?/g, "\n");
  const css = String(style.source).replace(/<\/(?=style)/gi, "<\\/").replace(/\r\n?/g, "\n");
  const policy = [
    "default-src 'none'", "script-src " + cspHash(code), "style-src " + cspHash(css),
    "style-src-attr 'unsafe-inline'", "img-src data:", "base-uri 'none'", "form-action 'none'", "object-src 'none'",
  ].join("; ");
  // Inline classic scripts execute immediately, so wait until #app exists.
  html.source = html.source
    .replace(/(http-equiv="Content-Security-Policy" content=")[^"]+/, "$1" + policy)
    .replace("./favicon.svg", icon)
    .replace(scriptTag, "")
    .replace(styleTag, () => "<style>" + css + "</style>")
    .replace("</body>", () => "<script>" + code + "</script>\n  </body>");
  delete bundle[script.fileName];
  delete bundle[style.fileName];
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "offline-file-entry",
      apply: "build",
      generateBundle: {
        order: "post",
        handler(_options, bundle) {
          inlineEntry(bundle);
          const fileName = "THIRD_PARTY_NOTICES.md";
          this.emitFile({ type: "asset", fileName, source: readFileSync(new URL(fileName, import.meta.url)) });
        },
      },
    },
  ],
  build: {
    copyPublicDir: false,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { output: { format: "iife", inlineDynamicImports: true } },
  },
  base: "./",
  server: {
    host: "127.0.0.1",
    port: 47231,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 47231,
    strictPort: true,
  },
});
