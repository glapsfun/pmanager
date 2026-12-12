import { join } from "node:path";
import { type BoardSnapshot, type RemoteSnapshotState, readBoard } from "./board";
import { fetchRemoteState, type RemoteState } from "./status";

export const DEFAULT_BOARD_PORT = 7420;

const ASSETS = join(import.meta.dir, "board");
const HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

/** A browser marks requests another site started; those may not make the board fetch or read. */
function crossSite(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  return site !== null && site !== "same-origin" && site !== "none";
}

/** Only loopback names with the board's own port: a DNS-rebinding page arrives with its own host. */
export function hostAllowed(host: string | null, port: number): boolean {
  const h = host?.toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
}

export interface BoardServerOptions {
  root: string;
  port: number;
  staleDays: number;
  today: () => string;
  fetchRemote?: (root: string) => Promise<RemoteState>;
  read?: typeof readBoard;
}

export interface BoardServer {
  url: string;
  port: number;
  stop(): Promise<void>;
}

interface Assets {
  html: string;
  css: string;
  js: string;
}

async function loadAssets(): Promise<Assets> {
  const build = await Bun.build({ entrypoints: [join(ASSETS, "client.ts")], target: "browser" });
  const js = build.outputs[0];
  if (!build.success || !js) {
    throw new Error(`board client build failed: ${build.logs.map(String).join("\n")}`);
  }
  return {
    html: await Bun.file(join(ASSETS, "index.html")).text(),
    css: await Bun.file(join(ASSETS, "board.css")).text(),
    js: await js.text(),
  };
}

function respond(body: string, type: string, status = 200): Response {
  return new Response(body, { status, headers: { ...HEADERS, "Content-Type": type } });
}

/** Serves the read-only board on 127.0.0.1; fetches origin at start and on ?fetch=1 only. */
export async function startBoard(opts: BoardServerOptions): Promise<BoardServer> {
  const fetchRemote = opts.fetchRemote ?? fetchRemoteState;
  const read = opts.read ?? readBoard;
  const state: RemoteSnapshotState = { remote: "none", fetchedAt: null };
  let inflight: Promise<BoardSnapshot> | null = null;

  const refresh = async (): Promise<void> => {
    state.remote = await fetchRemote(opts.root);
    if (state.remote === "ok") state.fetchedAt = new Date().toISOString();
  };
  // One read at a time: requests that arrive while a read runs get its result.
  const snapshot = (): Promise<BoardSnapshot> => {
    inflight ??= read(
      opts.root,
      { ...state },
      { staleDays: opts.staleDays, today: opts.today(), now: new Date() },
    ).finally(() => {
      inflight = null;
    });
    return inflight;
  };

  let ready: Promise<Assets> | null = null;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: opts.port,
    // Bun's development error page carries stack traces and none of the headers above.
    development: false,
    error: (e) => respond(JSON.stringify({ error: e.message }), "application/json", 500),
    fetch: async (req, srv) => {
      if (!hostAllowed(req.headers.get("host"), srv.port ?? opts.port) || crossSite(req)) {
        return respond("forbidden", "text/plain", 403);
      }
      if (req.method !== "GET") return respond("method not allowed", "text/plain", 405);
      const assets = await ready;
      const url = new URL(req.url);
      if (!assets) return respond("starting", "text/plain", 503);
      switch (url.pathname) {
        case "/":
          return respond(assets.html, "text/html; charset=utf-8");
        case "/board.css":
          return respond(assets.css, "text/css; charset=utf-8");
        case "/board.js":
          return respond(assets.js, "text/javascript; charset=utf-8");
        case "/snapshot": {
          if (url.searchParams.get("fetch") === "1") await refresh();
          let snap: BoardSnapshot;
          try {
            snap = await snapshot();
          } catch (e) {
            // the server is fine; the files are not readable right now
            const error = e instanceof Error ? e.message : String(e);
            return respond(JSON.stringify({ error }), "application/json", 500);
          }
          const since = url.searchParams.get("since");
          const body = since === snap.version ? { unchanged: true, version: since } : snap;
          return respond(JSON.stringify(body), "application/json");
        }
        default:
          return respond("not found", "text/plain", 404);
      }
    },
  });
  ready = (async () => {
    const assets = await loadAssets();
    await refresh();
    return assets;
  })();
  try {
    await ready;
  } catch (e) {
    await server.stop(true);
    throw e;
  }
  const port = server.port ?? opts.port;
  return {
    url: `http://127.0.0.1:${port}/`,
    port,
    stop: () => server.stop(true),
  };
}

export function browserCommand(url: string, platform: string = process.platform): string[] {
  if (platform === "darwin") return ["open", url];
  if (platform === "win32") return ["cmd", "/c", "start", "", url];
  return ["xdg-open", url];
}

/** Opens the default browser; never throws, since the URL is already printed. */
export function openBrowser(url: string, cmd: string[] = browserCommand(url)): void {
  const warn = () => process.stderr.write(`could not open a browser; open ${url} yourself\n`);
  try {
    // Its own process group: Ctrl-C on the board must not reach a browser xdg-open runs in the foreground.
    const proc = Bun.spawn(cmd, {
      detached: true,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    proc.unref();
    proc.exited.then((code) => {
      if (code !== 0) warn();
    }, warn);
  } catch {
    warn();
  }
}

/** Resolves on Ctrl-C or SIGTERM, removing both listeners. */
export function waitForSignal(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      process.off("SIGINT", done);
      process.off("SIGTERM", done);
      resolve();
    };
    process.on("SIGINT", done);
    process.on("SIGTERM", done);
  });
}

export interface BoardIo {
  open(url: string): void;
  wait(): Promise<void>;
}

const DEFAULT_IO: BoardIo = { open: (url) => openBrowser(url), wait: waitForSignal };

export async function runBoard(
  root: string,
  args: { port?: number; noOpen: boolean; staleDays: number; today: () => string },
  io: BoardIo = DEFAULT_IO,
): Promise<number> {
  const port = args.port ?? DEFAULT_BOARD_PORT;
  let board: BoardServer;
  try {
    board = await startBoard({ root, port, staleDays: args.staleDays, today: args.today });
  } catch (e) {
    const inUse = (e as { code?: string }).code === "EADDRINUSE";
    process.stderr.write(
      inUse
        ? `port ${port} is in use; rerun with --port N (0 picks a free one)\n`
        : `${e instanceof Error ? e.message : String(e)}\n`,
    );
    return 2;
  }
  process.stdout.write(`board: ${board.url}\n`);
  if (!args.noOpen) io.open(board.url);
  await io.wait();
  await board.stop();
  return 0;
}
