import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readBoard } from "../scripts/board";
import {
  type BoardServer,
  browserCommand,
  DEFAULT_BOARD_PORT,
  hostAllowed,
  openBrowser,
  runBoard,
  startBoard,
  waitForSignal,
} from "../scripts/board-server";
import type { RemoteState } from "../scripts/status";
import { exists, makeTempDir, remoteWithClones, unclaimedSeed } from "./helpers";

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const today = () => "2026-09-15";

let root = "";
let fetches = 0;
let s: BoardServer | null = null;

const fetchRemote = async (): Promise<RemoteState> => {
  fetches++;
  return "ok";
};

beforeAll(async () => {
  root = (await remoteWithClones(await unclaimedSeed())).a;
});

afterEach(async () => {
  await s?.stop();
  s = null;
});

async function start(read?: typeof readBoard): Promise<BoardServer> {
  fetches = 0;
  s = await startBoard({ root, port: 0, staleDays: 14, today, fetchRemote, read });
  return s;
}

/** Runs fn with stdout and stderr captured. */
async function captured<T>(fn: () => Promise<T>): Promise<{ value: T; out: string; err: string }> {
  let out = "";
  let err = "";
  const realOut = process.stdout.write;
  const realErr = process.stderr.write;
  process.stdout.write = ((c: string) => {
    out += c;
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((c: string) => {
    err += c;
    return true;
  }) as typeof process.stderr.write;
  try {
    return { value: await fn(), out, err };
  } finally {
    process.stdout.write = realOut;
    process.stderr.write = realErr;
  }
}

describe("hostAllowed", () => {
  test("accepts loopback names with the port only", () => {
    expect(hostAllowed("127.0.0.1:7420", 7420)).toBe(true);
    expect(hostAllowed("LOCALHOST:7420", 7420)).toBe(true);
    for (const h of ["evil.example:7420", "127.0.0.1:9999", "127.0.0.1", null]) {
      expect(hostAllowed(h, 7420)).toBe(false);
    }
  });
});

describe("server", () => {
  test("serves the page, assets and snapshot with the security headers", async () => {
    const b = await start();
    for (const path of ["", "board.css", "board.js", "snapshot"]) {
      const r = await fetch(`${b.url}${path}`);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-security-policy")).toBe(CSP);
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("referrer-policy")).toBe("no-referrer");
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
    expect((await fetch(`${b.url}board.js`)).headers.get("content-type")).toContain("javascript");
    expect(b.url).toBe(`http://127.0.0.1:${b.port}/`);
  });

  test("the page has no inline styles or scripts and the bundle holds the page copy", async () => {
    const b = await start();
    const html = await (await fetch(b.url)).text();
    expect(html).toContain('id="app"');
    expect(html).not.toContain("style=");
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    const js = await (await fetch(`${b.url}board.js`)).text();
    expect(js).toContain("Reading docs/pm and each epic");
    expect(js).toContain("This board is read-only.");
  });

  test("refuses foreign hosts, other methods and unknown paths", async () => {
    const b = await start();
    expect((await fetch(b.url, { headers: { host: "evil.example" } })).status).toBe(403);
    expect((await fetch(b.url, { method: "POST" })).status).toBe(405);
    expect((await fetch(`${b.url}nope`)).status).toBe(404);
    expect((await fetch(`${b.url}snapshot`)).headers.get("access-control-allow-origin")).toBeNull();
  });

  test("since returns unchanged; only fetch=1 fetches", async () => {
    const b = await start();
    expect(fetches).toBe(1);
    const snap = (await (await fetch(`${b.url}snapshot`)).json()) as { version: string };
    expect(await (await fetch(`${b.url}snapshot?since=${snap.version}`)).json()).toEqual({
      unchanged: true,
      version: snap.version,
    });
    expect(fetches).toBe(1);
    const refreshed = (await (await fetch(`${b.url}snapshot?fetch=1`)).json()) as {
      fetchedAt: string | null;
    };
    expect(fetches).toBe(2);
    expect(refreshed.fetchedAt).not.toBeNull();
  });

  test("concurrent snapshot requests share one read", async () => {
    let reads = 0;
    const b = await start(async (...args) => {
      reads++;
      await Bun.sleep(100);
      return readBoard(...args);
    });
    await Promise.all([1, 2, 3].map(() => fetch(`${b.url}snapshot`)));
    expect(reads).toBe(1);
  });
});

describe("server failure and cross-site requests", () => {
  test("a failed read answers JSON with the security headers", async () => {
    const b = await start(async () => {
      throw new Error("boom");
    });
    const r = await fetch(`${b.url}snapshot`);
    expect(r.status).toBe(500);
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(r.headers.get("content-security-policy")).toBe(CSP);
    expect(await r.json()).toEqual({ error: "boom" });
  });

  test("a cross-site request is refused before it can trigger a fetch", async () => {
    const b = await start();
    const cross = await fetch(`${b.url}snapshot?fetch=1`, {
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(cross.status).toBe(403);
    expect(fetches).toBe(1);
    for (const site of ["same-origin", "none"]) {
      const r = await fetch(`${b.url}snapshot`, { headers: { "sec-fetch-site": site } });
      expect(r.status).toBe(200);
    }
  });
});

describe("runBoard", () => {
  const args = { noOpen: false, staleDays: 14, today };

  test("prints the URL, opens the browser, stops when told", async () => {
    const opened: string[] = [];
    const { value, out } = await captured(() =>
      runBoard(root, { ...args, port: 0 }, { open: (u) => opened.push(u), wait: async () => {} }),
    );
    expect(value).toBe(0);
    expect(out).toMatch(/^board: http:\/\/127\.0\.0\.1:\d+\/\n$/);
    expect(opened).toHaveLength(1);
  });

  test("--no-open only prints the URL", async () => {
    const opened: string[] = [];
    await captured(() =>
      runBoard(
        root,
        { ...args, port: 0, noOpen: true },
        { open: (u) => opened.push(u), wait: async () => {} },
      ),
    );
    expect(opened).toHaveLength(0);
  });

  test("a busy port exits 2 and names --port", async () => {
    const held = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
    try {
      const { value, err } = await captured(() =>
        runBoard(root, { ...args, port: held.port }, { open: () => {}, wait: async () => {} }),
      );
      expect(value).toBe(2);
      expect(err).toBe(`port ${held.port} is in use; rerun with --port N (0 picks a free one)\n`);
    } finally {
      held.stop(true);
    }
  });

  test("the default port is 7420", () => {
    expect(DEFAULT_BOARD_PORT).toBe(7420);
  });
});

describe("browser and signals", () => {
  test("browserCommand picks the platform opener", () => {
    expect(browserCommand("http://x/", "darwin")).toEqual(["open", "http://x/"]);
    expect(browserCommand("http://x/", "linux")).toEqual(["xdg-open", "http://x/"]);
    expect(browserCommand("http://x/", "win32")).toEqual(["cmd", "/c", "start", "", "http://x/"]);
  });

  test.skipIf(process.platform === "win32")(
    "openBrowser runs the opener and warns when it fails",
    async () => {
      const bin = await makeTempDir("opener");
      const log = join(bin, "opened.txt");
      const ok = join(bin, "ok-opener");
      const bad = join(bin, "bad-opener");
      await writeFile(ok, `#!/bin/sh\necho "$1" > "${log}"\n`);
      await writeFile(bad, "#!/bin/sh\nexit 3\n");
      await chmod(ok, 0o755);
      await chmod(bad, 0o755);
      openBrowser("http://127.0.0.1:1/", [ok, "http://127.0.0.1:1/"]);
      for (let i = 0; i < 50 && !(await exists(log)); i++) await Bun.sleep(20);
      expect((await readFile(log, "utf8")).trim()).toBe("http://127.0.0.1:1/");
      const { err } = await captured(async () => {
        openBrowser("http://127.0.0.1:2/", [bad]);
        openBrowser("http://127.0.0.1:3/", [join(bin, "missing")]);
        await Bun.sleep(300);
      });
      expect(err).toContain("could not open a browser; open http://127.0.0.1:2/ yourself\n");
      expect(err).toContain("could not open a browser; open http://127.0.0.1:3/ yourself\n");
    },
  );

  test.skipIf(process.platform === "win32")(
    "openBrowser starts the opener in its own process group, so Ctrl-C on the board spares it",
    async () => {
      const bin = await makeTempDir("opener-group");
      const log = join(bin, "pgid.txt");
      const opener = join(bin, "opener");
      await writeFile(opener, `#!/bin/sh\nps -o pgid= -p $$ > "${log}"\n`);
      await chmod(opener, 0o755);
      openBrowser("http://127.0.0.1:4/", [opener]);
      for (let i = 0; i < 50 && !(await exists(log)); i++) await Bun.sleep(20);
      for (let i = 0; i < 50 && (await readFile(log, "utf8")).trim() === ""; i++) {
        await Bun.sleep(20);
      }
      const ps = Bun.spawnSync(["ps", "-o", "pgid=", "-p", String(process.pid)]);
      expect((await readFile(log, "utf8")).trim()).not.toBe(ps.stdout.toString().trim());
    },
  );

  test("waitForSignal resolves on SIGINT and removes its listeners", async () => {
    const count = () => [process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")];
    const [int = 0, term = 0] = count();
    const waiting = waitForSignal();
    expect(count()).toEqual([int + 1, term + 1]);
    process.emit("SIGINT");
    await waiting;
    expect(count()).toEqual([int, term]);
  });
});
