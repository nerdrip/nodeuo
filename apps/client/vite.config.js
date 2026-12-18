import { defineConfig, normalizePath } from 'vite';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';
import { ORIGINALS_INDEX, precompressOriginalsIndex, serveOriginalsIndex } from './scripts/originals-index-http.mjs';
import {
  ORIGINALS_RUNTIME, RUNTIME_CACHE, RUNTIME_VERSION, isOriginalsRuntime, originalsRuntimeMiddleware, publishOriginalsRuntime,
} from './scripts/originals-runtime.mjs';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_ROOT = path.join(HERE, 'public');
const DIST_ROOT = path.join(HERE, 'dist');
const UNWATCHED_DIRECTORIES = [PUBLIC_ROOT, DIST_ROOT, path.join(HERE, RUNTIME_CACHE)].map(normalizePath);
const PUBLIC_MANIFEST = path.join(DIST_ROOT, '.nodeuo-public-assets.json');
const BUNDLE_MANIFEST = path.join(DIST_ROOT, '.nodeuo-bundle-files.json');
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;
const ORIGINALS_SUPPORT_PATH = 'assets/nodeuo-originals-support';
const ORIGINALS_DIST_INDEX = path.join(DIST_ROOT, ORIGINALS_INDEX);
const ORIGINALS_DIST_RUNTIME = path.join(DIST_ROOT, ORIGINALS_RUNTIME);
const ORIGINALS_PUBLIC_RUNTIME = path.join(PUBLIC_ROOT, ORIGINALS_RUNTIME);
const ORIGINALS_INDEX_ENCODINGS = new Set(['.gz', '.br'].map(ext => path.join(PUBLIC_ROOT, ORIGINALS_INDEX) + ext));
const ORIGINALS_SUPPORT_ROOT = path.join(PUBLIC_ROOT, ORIGINALS_SUPPORT_PATH);
const ORIGINALS_ART_PATH = 'custom/nodeuo-originals/art';
const ORIGINALS_SOURCES = path.join(PUBLIC_ROOT, 'custom/nodeuo-originals/.sources');
const DIALOG_DIRECTORY = path.join(PUBLIC_ROOT, 'custom/npc-dialog');
const OPTIONAL_INDEXES = new Set([`/${ORIGINALS_INDEX}`, `/${ORIGINALS_SUPPORT_PATH}/index.json`]);
const ORIGINALS_ASSET_PATHS = [ORIGINALS_SUPPORT_PATH, ORIGINALS_ART_PATH];
const ORIGINALS_PUBLIC_ROOTS = new Set(ORIGINALS_ASSET_PATHS.map(relative => path.join(PUBLIC_ROOT, relative)));
const ORIGINALS_OUTPUT_ROOTS = ORIGINALS_ASSET_PATHS.map(relative => path.join(DIST_ROOT, relative));
const LEGACY_GFX_PATH = 'assets/gfxv2';
const LEGACY_GFX_ROOT = path.join(PUBLIC_ROOT, LEGACY_GFX_PATH);
const LINK_ORIGINALS_ASSETS = process.env.GFXV2_DIST_COPY !== '1';

// Mime/text-ish assets where compression is worth it. Pre-compressed binary
// (PNG, mp3, br/gz already), source maps, and giant UO binary blobs are
// excluded. Brotli Q11 over 80-160 MB map/sound .bin files made production
// builds look hung after Rollup had already emitted the bundle.
const COMPRESS_EXT = /\.(?:html|css|js|mjs|json|svg|wasm|txt)$/i;
const MIN_BYTES = 1024;
const MAX_BYTES = 12 * 1024 * 1024;

/**
 * Custom plugin: walk dist/ after build and emit `.br` + `.gz` next to
 * each compressible asset so a Caddy/Nginx in front can serve `Encoding:
 * br` directly without runtime work. We use Node's built-in zlib so no
 * new npm dep is needed.
 */
function precompressPlugin() {
  let compressed = false;
  return {
    name: 'uo-precompress',
    apply: 'build',
    enforce: 'post',
    buildStart() { compressed = false; },
    async closeBundle() {
      // Vite 8's environment build can finalize the same client output more
      // than once. Compression is deterministic, so avoid repeating the most
      // CPU-expensive post-build pass within one invocation.
      if (compressed) return;
      compressed = true;
      console.log('[precompress] checking asset encodings');
      const root = DIST_ROOT;
      if (!fs.existsSync(root)) return;
      const queue = [root];
      const pending = [];
      let count = 0, reused = 0, brotliBytes = 0, gzipBytes = 0, originalBytes = 0;
      while (queue.length) {
        const dir = queue.pop();
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          const full = path.join(dir, e.name);
          if (full === ORIGINALS_DIST_INDEX || full === ORIGINALS_DIST_RUNTIME) continue; // Stream after public sync.
          if (LINK_ORIGINALS_ASSETS && ORIGINALS_OUTPUT_ROOTS.includes(full)) continue;
          if (e.isDirectory()) { queue.push(full); continue; }
          if (!e.isFile()) continue;
          if (e.name.startsWith('.nodeuo-')) continue;
          if (!COMPRESS_EXT.test(e.name)) continue;
          if (e.name.endsWith('.br') || e.name.endsWith('.gz')) continue;
          const sourceStat = fs.statSync(full);
          if (sourceStat.size < MIN_BYTES || sourceStat.size > MAX_BYTES) continue;
          // Public assets are synchronized incrementally. Recompressing the
          // same animation/font catalogues on every build costs minutes even
          // when only client code changed. Copies get a fresh mtime, so both
          // encodings must be newer than the current output before reuse.
          try {
            if (fs.statSync(`${full}.br`).mtimeMs >= sourceStat.mtimeMs
                && fs.statSync(`${full}.gz`).mtimeMs >= sourceStat.mtimeMs) {
              reused++;
              continue;
            }
          } catch (error) { if (error.code !== 'ENOENT') throw error; }
          pending.push(full);
        }
      }
      let cursor = 0;
      const compressNext = async () => {
        while (cursor < pending.length) {
          const full = pending[cursor++];
          const buf = fs.readFileSync(full);
          const [br, gz] = await Promise.all([
            brotli(buf, {
              params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: buf.length > 1024 * 1024 ? 6 : 9,
                [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
              },
            }),
            gzip(buf, { level: 9 }),
          ]);
          fs.writeFileSync(`${full}.br`, br);
          fs.writeFileSync(`${full}.gz`, gz);
          count++;
          originalBytes += buf.length;
          brotliBytes   += br.length;
          gzipBytes     += gz.length;
        }
      };
      // Four workers bound both the input buffers (at most 48 MiB) and the
      // zlib work queue while allowing independent catalogues to overlap.
      await Promise.all(Array.from({ length: Math.min(4, pending.length) }, compressNext));
      if (count > 0) {
        const pct = (n) => ((1 - n / originalBytes) * 100).toFixed(1);
        console.log(
          `[precompress] ${count} files: brotli ${(brotliBytes/1024).toFixed(1)}kB (-${pct(brotliBytes)}%), `
          + `gzip ${(gzipBytes/1024).toFixed(1)}kB (-${pct(gzipBytes)}%)`,
        );
      }
      if (reused > 0) console.log(`[precompress] reused ${reused} unchanged files`);
    },
  };
}

function ensureKtxTranscoderPlugin() {
  const files = ['libktx.js', 'libktx.wasm'];
  let warned = false;
  const copy = () => {
    const srcDir = path.join(HERE, 'node_modules/pixi.js/transcoders/ktx');
    const dstDir = path.join(HERE, 'public/assets/ktx');
    if (!fs.existsSync(srcDir)) {
      if (!warned) {
        console.warn(`[ktx2] Pixi KTX transcoders not found: ${srcDir}`);
        warned = true;
      }
      return;
    }
    fs.mkdirSync(dstDir, { recursive: true });
    for (const name of files) {
      const src = path.join(srcDir, name);
      const dst = path.join(dstDir, name);
      if (!fs.existsSync(src)) continue;
      const same = fs.existsSync(dst) && fs.statSync(dst).size === fs.statSync(src).size;
      if (!same) fs.copyFileSync(src, dst);
    }
  };
  return {
    name: 'uo-ktx2-transcoders',
    configResolved: copy,
    buildStart: copy,
    configureServer() { copy(); },
  };
}

function readManifest(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

// A HEAD probe should stat the optional index without streaming its body
// through the preview compression middleware. Missing packs are normal.
function serveIndexHeaders(root, url, request, response) {
  if (!OPTIONAL_INDEXES.has(url) || (request.method !== 'HEAD' && request.method !== 'GET')) return false;
  if (url === `/${ORIGINALS_INDEX}`) {
    serveOriginalsIndex(root, request, response, root === DIST_ROOT);
    return true;
  }
  const entry = fs.statSync(path.join(root, url), { throwIfNoEntry: false });
  response.setHeader('Cache-Control', 'no-store');
  if (!entry?.isFile() || !entry.size) {
    response.writeHead(204).end();
    return true;
  }
  if (request.method !== 'HEAD') return false;
  response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': entry.size,
    'Last-Modified': entry.mtime.toUTCString() }).end();
  return true;
}

// Vite otherwise inventories every public file during startup. Resolve the
// Originals support pack's large collection of PNGs on demand.
function lazyPublicPlugin() {
  return {
    name: 'uo-lazy-public',
    transformIndexHtml() {
      const tags = [{ tag: 'meta', attrs: { name: 'nodeuo-originals', content: RUNTIME_VERSION }, injectTo: 'head' }];
      const poses = readManifest(path.join(PUBLIC_ROOT, 'assets/classic-poses/current.json'), null);
      if (poses?.format === 'nodeuo.classic-poses' && [1, 2, 3].includes(poses.schemaVersion) &&
          /^[a-f0-9]{64}$/.test(poses.sha256) && Number.isSafeInteger(poses.bytes)) {
        tags.push({ tag: 'meta', injectTo: 'head', attrs: {
          name: 'nodeuo-classic-poses', content: `${poses.sha256}:${poses.bytes}`,
        } });
      }
      return tags;
    },
    configurePreviewServer(server) {
      const runtime = originalsRuntimeMiddleware(HERE, true);
      server.middlewares.use((request, response, next) => {
        const url = request.url.split('?')[0];
        if (isOriginalsRuntime(url)) return runtime(url, request, response).catch(next);
        if (!serveIndexHeaders(DIST_ROOT, url, request, response)) next();
      });
    },
    configureServer(server) {
      const serve = sirv(PUBLIC_ROOT, { dev: true, etag: true });
      const runtime = originalsRuntimeMiddleware(HERE);
      server.middlewares.use((request, response, next) => {
        let url;
        try { url = path.posix.normalize(decodeURIComponent(request.url.split('?')[0]).replaceAll('\\', '/')); }
        catch { response.writeHead(400).end(); return; }
        // Keep authoring material out of both the public URL and Vite's /@fs/ routes.
        if (/(?:^|\/)\.sources(?:\/|$)/i.test(url)
          || (/\/custom\/npc-dialog\//i.test(url) && !url.endsWith('.webp'))) {
          response.writeHead(404).end();
          return;
        }
        if (isOriginalsRuntime(url)) return runtime(url, request, response).catch(next);
        if (serveIndexHeaders(PUBLIC_ROOT, url, request, response)) return;
        serve(request, response, next);
      });
    },
  };
}

function outputPath(relative) {
  const resolved = path.resolve(DIST_ROOT, relative);
  if (resolved !== DIST_ROOT && !resolved.startsWith(`${DIST_ROOT}${path.sep}`)) {
    throw new Error(`Unsafe build output path: ${relative}`);
  }
  return resolved;
}

function isOriginalsAssetOutput(file) {
  return ORIGINALS_OUTPUT_ROOTS.some(root => {
    const relative = path.relative(root, file);
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
  });
}

function publicFiles() {
  const files = [];
  const queue = [PUBLIC_ROOT];
  while (queue.length) {
    const directory = queue.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (full === ORIGINALS_PUBLIC_RUNTIME || ORIGINALS_INDEX_ENCODINGS.has(full)) continue;
      if (full === ORIGINALS_SOURCES || (directory === DIALOG_DIRECTORY && !entry.name.endsWith('.webp'))) continue;
      if (full === LEGACY_GFX_ROOT || (LINK_ORIGINALS_ASSETS && ORIGINALS_PUBLIC_ROOTS.has(full))) continue;
      // Portable builds include the native mobile frames used on an Originals miss.
      if (directory === path.join(ORIGINALS_SUPPORT_ROOT, 'original') && entry.name !== 'mobiles') continue;
      if (entry.isDirectory()) queue.push(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  return files;
}

function existingOutput(file) {
  try { return fs.lstatSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function unlinkDirectoryLink(link) {
  // Removing the junction itself leaves its source directory intact.
  if (process.platform === 'win32') fs.rmdirSync(link); else fs.unlinkSync(link);
}

function prepareOriginalsOutputs() {
  const legacy = outputPath(LEGACY_GFX_PATH);
  const legacyLinked = existingOutput(legacy)?.isSymbolicLink();
  if (legacyLinked) {
    // Compare the stored link target because the old source may have moved.
    const target = path.resolve(path.dirname(legacy), fs.readlinkSync(legacy));
    if (target !== LEGACY_GFX_ROOT) throw new Error('Legacy GFX v2 output link points outside the former asset pack');
  }
  const packs = ORIGINALS_ASSET_PATHS.map(relative => {
    const source = path.join(PUBLIC_ROOT, relative);
    const destination = outputPath(relative);
    const sourceEntry = existingOutput(source);
    if (sourceEntry && !sourceEntry.isDirectory()) throw new Error(`Originals source must be a physical directory: ${relative}`);
    const parent = path.dirname(destination);
    for (let folder = parent; folder !== DIST_ROOT; folder = path.dirname(folder)) {
      const entry = existingOutput(folder);
      if (entry && !entry.isDirectory()) throw new Error(`Originals output parent must be a physical directory: ${folder}`);
    }
    const existing = existingOutput(destination);
    const linked = existing?.isSymbolicLink();
    if (linked) {
      const target = path.resolve(parent, fs.readlinkSync(destination));
      if (path.relative(source, target) !== '') throw new Error(`Originals output link points outside its source: ${relative}`);
    } else if (existing) {
      if (!existing.isDirectory()) throw new Error(`Originals output must be a directory: ${relative}`);
      if (sourceEntry && LINK_ORIGINALS_ASSETS) {
        throw new Error(`A physical Originals build exists at ${relative}. Use GFXV2_DIST_COPY=1 to update it.`);
      }
    }
    return { relative, source, destination, parent, linked, hasSource: !!sourceEntry };
  });
  if (legacyLinked) unlinkDirectoryLink(legacy);
  for (const { relative, source, destination, parent, linked, hasSource } of packs) {
    if (linked && (!LINK_ORIGINALS_ASSETS || !hasSource)) unlinkDirectoryLink(destination);
    if (!linked && hasSource && LINK_ORIGINALS_ASSETS) {
      fs.mkdirSync(parent, { recursive: true });
      fs.symlinkSync(source, destination, process.platform === 'win32' ? 'junction' : 'dir');
      console.log(`[originals] linked ${relative}; GFXV2_DIST_COPY=1 creates a portable physical copy`);
    }
  }
}

/** Keep multi-gigabyte decoded UO assets outside Vite's delete-and-recopy pass.
 * Generated bundles are still replaced on every build; public files are
 * synchronized by a bounded metadata manifest and deleted when removed. */
function incrementalPublicPlugin() {
  const emitted = new Set();
  return {
    name: 'uo-incremental-public',
    apply: 'build',
    buildStart() {
      emitted.clear();
      fs.mkdirSync(DIST_ROOT, { recursive: true });
      for (const relative of readManifest(BUNDLE_MANIFEST, { files: [] }).files ?? []) {
        const file = outputPath(relative);
        if (isOriginalsAssetOutput(file)) continue;
        for (const candidate of [file, `${file}.br`, `${file}.gz`]) {
          try { fs.unlinkSync(candidate); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
      }
    },
    writeBundle(_options, bundle) { for (const name of Object.keys(bundle)) emitted.add(name); },
    async closeBundle() {
      prepareOriginalsOutputs();
      const previous = readManifest(PUBLIC_MANIFEST, { files: {} }).files ?? {};
      let copied = 0, skipped = 0, removed = 0;
      const sources = publicFiles();
      const records = new Array(sources.length);
      const createdDirectories = new Map();
      let cursor = 0;
      let failed;
      console.log(`[public-assets] synchronizing ${sources.length} files`);
      const syncNext = async () => {
        try {
          while (!failed && cursor < sources.length) {
            const index = cursor++;
            const source = sources[index];
            const relative = path.relative(PUBLIC_ROOT, source).replaceAll(path.sep, '/');
            const target = outputPath(relative);
            const [stat, targetStat] = await Promise.all([
              fs.promises.stat(source),
              fs.promises.stat(target).catch(error => {
                if (error.code !== 'ENOENT') throw error;
                return undefined;
              }),
            ]);
            const signature = relative === ORIGINALS_INDEX
              ? `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
              : `${stat.size}:${Math.trunc(stat.mtimeMs)}`;
            records[index] = [relative, signature];
            if (targetStat?.size === stat.size && (previous[relative] === signature
                || `${targetStat.size}:${Math.trunc(targetStat.mtimeMs)}` === signature)) {
              skipped++;
              continue;
            }
            const directory = path.dirname(target);
            if (!createdDirectories.has(directory)) {
              createdDirectories.set(directory, fs.promises.mkdir(directory, { recursive: true }));
            }
            await createdDirectories.get(directory);
            await fs.promises.copyFile(source, target);
            copied++;
          }
        } catch (error) {
          failed ??= error;
        }
      };
      // Keep the filesystem queue bounded as the Original Graphics catalogue
      // contains hundreds of thousands of independent content files.
      await Promise.all(Array.from({ length: Math.min(24, sources.length) }, syncNext));
      if (failed) throw failed;
      const current = Object.fromEntries(records);
      for (const relative of Object.keys(previous)) {
        if (current[relative]) continue;
        const file = outputPath(relative);
        if (LINK_ORIGINALS_ASSETS && isOriginalsAssetOutput(file)) continue;
        for (const candidate of [file, `${file}.br`, `${file}.gz`]) {
          try { fs.unlinkSync(candidate); removed++; } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
      }
      // A cancelled build or the first build after adopting manifests can
      // leave obsolete hashed chunks that were never recorded. Only prune
      // generated JS/CSS in this physical output folder; public runtime assets
      // and all linked graphic packs stay under their own manifest lifecycle.
      let prunedBundles = 0;
      const assetDirectory = outputPath('assets');
      if (fs.existsSync(assetDirectory) && !fs.lstatSync(assetDirectory).isSymbolicLink()) {
        for (const entry of fs.readdirSync(assetDirectory, { withFileTypes: true })) {
          if (!entry.isFile() || !/^.+-[\w-]{6,}\.(?:js|css)(?:\.map)?(?:\.(?:br|gz))?$/.test(entry.name)) continue;
          const relative = `assets/${entry.name}`.replace(/\.(?:br|gz)$/, '');
          if (emitted.has(relative) || current[relative]) continue;
          fs.unlinkSync(outputPath(`assets/${entry.name}`));
          prunedBundles++;
        }
      }
      fs.writeFileSync(PUBLIC_MANIFEST, JSON.stringify({ schema: 1, files: current }));
      fs.writeFileSync(BUNDLE_MANIFEST, JSON.stringify({ schema: 1, files: [...emitted] }));
      await Promise.all([precompressOriginalsIndex(DIST_ROOT), publishOriginalsRuntime(HERE)]);
      console.log(`[public-assets] copied ${copied}, reused ${skipped}, removed ${removed}`);
      if (prunedBundles) console.log(`[public-assets] pruned ${prunedBundles} obsolete bundle files`);
    },
  };
}

export default defineConfig(({ mode }) => ({
  root: '.',
  publicDir: false,
  // Generated atlases and the distribution junction can contain millions of
  // files. Keep Vitest discovery inside the client test suite.
  test: { dir: './test' },
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    watch: {
      // Sirv serves generated assets on demand. Skip these trees before Chokidar enumerates them.
      ignored: [file => {
        const candidate = normalizePath(file);
        return UNWATCHED_DIRECTORIES.some(dir => candidate === dir || candidate.startsWith(`${dir}/`));
      }],
    },
  },
  // The scenery worker builds static objects and stone statues using the
  // compact face. Only the main thread builds live actors and portraits.
  // Exclude the close-up mesh from the worker's independent output graph.
  worker: {
    plugins: () => [{
      name: 'nodeuo-static-scenery',
      load(id) {
        if (normalizePath(id) === normalizePath(path.join(HERE, 'src/renderer/diorama-face-study.js'))) {
          return 'export const faceStudy = null;';
        }
      },
    }],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    // 'hidden' keeps maps for crash diagnostics but doesn't expose them
    // via the //# sourceMappingURL comment — saves a public fetch and
    // hides source from casual viewers. In dev we still get inline maps.
    sourcemap: mode === 'production' ? 'hidden' : true,
    // Vite 8 uses Oxc for transforms/minification and Rolldown for bundling.
    // Keep the native fast path instead of pulling the legacy esbuild fallback.
    minify: 'oxc',
    cssMinify: true,
    // Pixi is intentionally isolated as a long-cache vendor chunk and
    // currently lands around 850 kB minified. Keep the warning above that
    // known vendor floor so future game-code growth still stands out.
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      output: {
        // Split the heavy Pixi runtime into its own long-cache chunk using
        // Rolldown's native grouping API. Vite 8 removed object-form
        // manualChunks together with the Rollup backend.
        codeSplitting: {
          groups: [
            {
              name: 'pixi',
              test: /[\\/]node_modules[\\/](?:\.pnpm[\\/][^/\\]+[\\/]node_modules[\\/])?pixi\.js[\\/]/,
            },
          ],
        },
        minify: {
          // Local gump and control selectors use constructor.name. Preserve
          // class names in production without disabling function mangling.
          mangle: { keepNames: { class: true, function: false } },
          compress: {
            keepNames: { class: true, function: false },
            dropDebugger: true,
            treeshake: {
              manualPureFunctions: ['console.debug', 'console.trace'],
            },
          },
        },
      },
    },
    reportCompressedSize: false,
    assetsInlineLimit: 4096,
  },
  resolve: {
    alias: {
      '@': path.resolve('./src'),
    },
  },
  optimizeDeps: {
    // Limit dependency discovery to the app entry; do not traverse generated
    // assets or the local dist junction when starting/restarting the server.
    entries: ['index.html'],
    include: ['pixi.js'],
    // @uo/protocol is a workspace package that changes together with the
    // client. Pre-bundling it leaves Vite's .vite/deps copy stale whenever a
    // new packet/capability export is added, which can make a valid named
    // import fail until the cache is deleted by hand. Serve its ESM source
    // directly so protocol and client exports always stay in lock-step.
    exclude: ['@uo/protocol'],
  },
  plugins: [
    lazyPublicPlugin(),
    ensureKtxTranscoderPlugin(),
    incrementalPublicPlugin(),
    precompressPlugin(),
  ],
}));
