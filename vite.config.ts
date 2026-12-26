import { defineConfig, Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";
import fs from "fs";

// The app version shown on Profile comes from the Android build (versionName), so it
// is never typed by hand; falls back to package.json when there is no android folder.
function appVersion(): string {
  try {
    const gradle = fs.readFileSync(path.resolve(__dirname, "android/app/build.gradle"), "utf8");
    const m = gradle.match(/versionName\s+"([^"]+)"/);
    if (m) return m[1];
  } catch {
    /* no android folder */
  }
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, "package.json"), "utf8")).version;
}

// Plugin to inject font preload links into the HTML at build time
function fontPreloadPlugin(): Plugin {
  return {
    name: "font-preload",
    enforce: "post",
    transformIndexHtml(html, ctx) {
      // Only in build mode when we have the bundle info
      if (!ctx.bundle) return html;
      const fontFiles: string[] = [];
      for (const [fileName] of Object.entries(ctx.bundle)) {
        if (fileName.endsWith(".woff2") && fileName.startsWith("assets/")) {
          fontFiles.push(fileName);
        }
      }
      const preloadTags = fontFiles
        .map(
          (f) =>
            `<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" href="./${f}" />`
        )
        .join("\n    ");
      // Insert preload tags right before </head>
      return html.replace("</head>", `    ${preloadTags}\n  </head>`);
    },
  };
}

/**
 * The app opening (index.html) has to be complete in the very first frame.
 *  - Its pictures go into the page itself, so the logo can't arrive after the name.
 *  - The stylesheet is linked below the opening instead of in <head>: a browser paints
 *    nothing until the stylesheets in <head> have loaded, which kept the screen white.
 *    The app's own script still runs only after the stylesheet, as it is deferred.
 */
function openingPlugin(): Plugin[] {
  return [
    {
      name: "opening-pictures",
      transformIndexHtml: {
        order: "pre",
        handler: (html) =>
          html.replace(/src="\/(src\/assets\/opening\/[\w-]+\.webp)"/g, (_all, file: string) => {
            const data = fs.readFileSync(path.resolve(__dirname, file)).toString("base64");
            return `src="data:image/webp;base64,${data}"`;
          }),
      },
    },
    {
      name: "opening-before-styles",
      enforce: "post",
      apply: "build",
      transformIndexHtml(html) {
        const styles: string[] = [];
        const rest = html.replace(/[ \t]*<link rel="stylesheet"[^>]*>\n?/g, (tag) => {
          styles.push(tag.trim());
          return "";
        });
        return rest.replace('<div id="root">', `${styles.join("\n    ")}\n    <div id="root">`);
      },
    },
  ];
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(appVersion()),
  },
  server: {
    host: "::",
    port: 5173,
    allowedHosts: true,
    cors: true,
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    fontPreloadPlugin(),
    ...openingPlugin(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "script-defer",
      includeAssets: ["favicon.ico", "apple-touch-icon.png", "pwa-192x192.png", "pwa-512x512.png", "pwa-maskable-512x512.png"],
      manifest: {
         name: "BloodLyn - Diagnostics. Faster. Smarter.",
         short_name: "BloodLyn",
        description: "Book lab tests with home sample collection from verified labs near you. Reports come straight to your phone.",
        theme_color: "#0474DC",
        background_color: "#FFFFFF",
        display: "standalone",
        orientation: "portrait",
        scope: "/",
        start_url: "/",
        categories: ["health", "medical", "lifestyle"],
        icons: [
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any"
          },
          {
            // Smaller logo: Android cuts this one to a circle or a rounded square.
            src: "pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable"
          }
        ]
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        runtimeCaching: [
          {
            // Cache bundled woff2 fonts from same origin for repeat visits
            urlPattern: /\/assets\/.*\.woff2$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "local-fonts-cache",
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "google-fonts-cache",
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    // Keep chunks smaller to improve first-load and parallel caching.
    chunkSizeWarningLimit: 350,
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
      },
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;

          if (
            id.includes("/react/") ||
            id.includes("/react-dom/") ||
            id.includes("/scheduler/")
          ) {
            return "vendor-react";
          }

          if (
            id.includes("/react-router/") ||
            id.includes("/react-router-dom/") ||
            id.includes("/@tanstack/react-query/")
          ) {
            return "vendor-routing-query";
          }

          if (id.includes("/@radix-ui/")) {
            return "vendor-radix";
          }

          if (id.includes("/framer-motion/")) {
            return "vendor-motion";
          }

          if (id.includes("/recharts/") || id.includes("/d3-")) {
            return "vendor-charts";
          }

          if (id.includes("/@supabase/")) {
            return "vendor-supabase";
          }

          return;
        },
      },
    },
  },
}));
