import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { MAX_WS_PAYLOAD_BYTES } from '../src/net/Protocol';
import { normalizeBasePath } from '../src/net/LibraryApi';
import { parseCustomCountry } from '../src/net/CountryLibraryFormat';
import type { CustomCountry } from '../src/sim/game/Types';
import { parseSavedTeam, type SavedTeam } from '../src/net/TeamLibraryFormat';
import {
  handleLibraryRequest,
  LibraryStore,
  resolveDataDir,
  type LibraryAuthOptions,
} from './Library';
import { RoomManager, type RoomManagerOptions } from './RoomManager';

const DEFAULT_PORT = 8787;
const DEFAULT_HOST = '0.0.0.0';

const ALLOWED_MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

export interface GameServerOptions extends RoomManagerOptions {
  port?: number;
  host?: string;
  distDir?: string;
  dataDir?: string;
  maxLibraryBytes?: number;
  basePath?: string;
  libraryReadOnly?: boolean;
  libraryWriteToken?: string;
}

export interface GameServerHandle {
  server: http.Server;
  wss: WebSocketServer;
  port: number;
  roomManager: RoomManager;
  close: () => Promise<void>;
}

/** Stored team JSON is untrusted (hand-edited, other builds): re-validate before it reaches a room. */
export async function loadValidTeam(library: Pick<LibraryStore, 'get'>, id: string): Promise<SavedTeam | null> {
  const parsed = parseSavedTeam((await library.get('teams', id))?.data);
  return parsed.ok ? parsed.team : null;
}

/** Same for countries. A flag asset deleted later still loads (the ball gets a placeholder). */
export async function loadValidCountry(library: Pick<LibraryStore, 'get'>, id: string): Promise<CustomCountry | null> {
  const parsed = parseCustomCountry((await library.get('countries', id))?.data, { requireFlag: true });
  return parsed.ok ? parsed.country : null;
}

function sendNotFound(res: http.ServerResponse): void {
  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end('Not Found');
}

function stripBasePrefix(pathname: string, basePrefix: string): string {
  if (!basePrefix) return pathname;
  if (pathname.startsWith(`${basePrefix}/`)) {
    return pathname.slice(basePrefix.length);
  }
  return pathname;
}

function createStaticRequestHandler(
  distDir: string,
  library: LibraryStore,
  basePrefix: string,
  libraryAuth: LibraryAuthOptions,
  liveMatchCount: () => number,
): http.RequestListener {
  const distRoot = path.resolve(distDir);

  return (req: http.IncomingMessage, res: http.ServerResponse) => {
    const rawUrl = req.url ?? '/';
    const qIdx = rawUrl.indexOf('?');
    const rawPathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const rawQuery = qIdx >= 0 ? rawUrl.slice(qIdx) : '';

    if (basePrefix && rawPathname === basePrefix) {
      res.writeHead(301, { Location: `${basePrefix}/${rawQuery}` });
      res.end();
      return;
    }

    const pathname = stripBasePrefix(rawPathname, basePrefix);
    if (pathname === '/healthz') {
      const method = req.method ?? 'GET';
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
        res.end('Method Not Allowed');
        return;
      }
      // deploy.sh reads `matches` before it restarts the server.
      const body = JSON.stringify({ ok: true, matches: liveMatchCount() });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(method === 'HEAD' ? undefined : body);
      return;
    }

    if (pathname.startsWith('/api/')) {
      handleLibraryRequest(req, res, library, pathname, libraryAuth).catch(() => {});
      return;
    }
    void serveStatic(req, res, distRoot, pathname);
  };
}

async function serveStatic(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  distRoot: string,
  rawPathname: string,
): Promise<void> {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, {
      'Content-Type': 'text/plain; charset=utf-8',
      Allow: 'GET, HEAD',
    });
    res.end('Method Not Allowed');
    return;
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(rawPathname);
  } catch {
    sendNotFound(res);
    return;
  }

  if (decodedPathname.includes('\0')) {
    sendNotFound(res);
    return;
  }

  const normalizedRel = (decodedPathname === '/' ? 'index.html' : decodedPathname).replace(
    /^\/+/,
    '',
  );
  if (normalizedRel.length === 0) {
    sendNotFound(res);
    return;
  }

  const resolved = path.resolve(distRoot, normalizedRel);
  if (!resolved.startsWith(distRoot + path.sep)) {
    sendNotFound(res);
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const contentType = ALLOWED_MIME_TYPES[ext];
  if (!contentType) {
    sendNotFound(res);
    return;
  }

  try {
    const [realRoot, realTarget] = await Promise.all([
      fs.promises.realpath(distRoot),
      fs.promises.realpath(resolved),
    ]);
    if (!realTarget.startsWith(realRoot + path.sep)) {
      sendNotFound(res);
      return;
    }

    const stat = await fs.promises.stat(realTarget);
    if (!stat.isFile()) {
      sendNotFound(res);
      return;
    }

    const body = method === 'HEAD' ? null : await fs.promises.readFile(realTarget);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body ?? undefined);
  } catch {
    sendNotFound(res);
  }
}

/** Id `vite build` wrote beside the client it built; `'dev'` when there is none. */
export function readBuildId(distDir: string): string {
  try {
    return fs.readFileSync(path.join(distDir, 'build-id.txt'), 'utf8').trim() || 'dev';
  } catch {
    return 'dev';
  }
}

/**
 * Creates and starts the authoritative HTTP static + `/ws` WebSocket multiplayer server.
 */
export function createGameServer(options: GameServerOptions = {}): Promise<GameServerHandle> {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const distDir = options.distDir ?? path.resolve(currentDir, '..', 'dist');
  const port = options.port ?? Number(process.env.PORT ?? process.env.WS_PORT ?? DEFAULT_PORT);
  const host = options.host ?? process.env.HOST ?? DEFAULT_HOST;
  const basePath = normalizeBasePath(options.basePath ?? process.env.BASE_PATH);
  const basePrefix = basePath === '/' ? '' : basePath.slice(0, -1);
  const envReadOnly = (process.env.LIBRARY_READ_ONLY ?? '').trim().toLowerCase();
  const libraryAuth: LibraryAuthOptions = {
    readOnly: options.libraryReadOnly ?? (envReadOnly === '1' || envReadOnly === 'true'),
    writeToken: options.libraryWriteToken ?? process.env.LIBRARY_WRITE_TOKEN,
  };

  const library = new LibraryStore({
    dataDir: path.resolve(options.dataDir ?? resolveDataDir()),
    maxTotalBytes: options.maxLibraryBytes,
  });

  const roomManager = new RoomManager({
    loadLibraryTeam: (id) => loadValidTeam(library, id),
    loadLibraryCountry: (id) => loadValidCountry(library, id),
    maxRooms: options.maxRooms,
    graceMs: options.graceMs,
    heartbeatMs: options.heartbeatMs,
    idleLobbyMs: options.idleLobbyMs,
    finishedRoomMs: options.finishedRoomMs,
    buildId: options.buildId ?? readBuildId(distDir),
  });

  const server = http.createServer(
    createStaticRequestHandler(distDir, library, basePrefix, libraryAuth, () =>
      roomManager.getLiveMatchCount(),
    ),
  );
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });
  roomManager.attach(wss);

  server.on('upgrade', (req, socket, head) => {
    const rawPathname = (req.url ?? '/').split('?')[0] ?? '/';
    const appPathname = stripBasePrefix(rawPathname, basePrefix);
    if (appPathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  let closingPromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closingPromise) return closingPromise;
    closingPromise = new Promise<void>((resolve) => {
      roomManager.dispose();
      wss.close(() => {
        server.close(() => {
          resolve();
        });
      });
    });
    return closingPromise;
  };

  return new Promise<GameServerHandle>((resolve, reject) => {
    const onListenError = (err: Error) => {
      roomManager.dispose();
      wss.close();
      reject(err);
    };

    server.once('error', onListenError);
    server.listen(port, host, () => {
      server.off('error', onListenError);
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr !== null ? addr.port : port;
      resolve({ server, wss, port: boundPort, roomManager, close });
    });
  });
}

export const RESTART_WARNING_MS = 30_000;

/** Closes at once when nobody is playing; otherwise warns players first. */
export async function closeAfterWarning(
  handle: GameServerHandle,
  warningMs = RESTART_WARNING_MS,
): Promise<void> {
  if (handle.roomManager.getLiveMatchCount() > 0) {
    const warn = async (leftMs: number, waitMs: number) => {
      const seconds = Math.ceil(leftMs / 1000);
      handle.roomManager.announce(`The server restarts in ${seconds} seconds. This match will end.`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    };
    // Said twice: the client's notice banner fades after a few seconds.
    await warn(warningMs, (warningMs * 2) / 3);
    await warn(warningMs / 3, warningMs / 3);
  }
  await handle.close();
}

function isDirectCliEntry(): boolean {
  try {
    if (!process.argv[1]) return false;
    const entryPath = fs.realpathSync(path.resolve(process.argv[1]));
    const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
    return entryPath === selfPath;
  } catch {
    return false;
  }
}

if (isDirectCliEntry()) {
  void createGameServer()
    .then((handle) => {
      const host = process.env.HOST ?? DEFAULT_HOST;
      const basePath = normalizeBasePath(process.env.BASE_PATH);
      const basePrefix = basePath === '/' ? '' : basePath.slice(0, -1);
      const readOnly =
        process.env.LIBRARY_READ_ONLY === '1' ||
        process.env.LIBRARY_READ_ONLY?.toLowerCase() === 'true' ||
        Boolean(process.env.LIBRARY_WRITE_TOKEN?.trim());
      console.log(
        `CountryBall Warfare server listening on http://${host}:${handle.port}${basePath} (${basePrefix}/ws)`,
      );
      console.log(
        `Library data: ${path.resolve(resolveDataDir())} (${readOnly ? 'read-only public' : 'read-write'})`,
      );

      const exit = (closing: Promise<void>) => {
        void closing.finally(() => {
          process.exit(0);
        });
      };
      // Ctrl-C stops at once; SIGTERM is what `systemctl restart` sends on a deploy.
      process.once('SIGINT', () => exit(handle.close()));
      process.once('SIGTERM', () => exit(closeAfterWarning(handle)));
    })
    .catch((err) => {
      console.error('Failed to start CountryBall Warfare server:', err);
      process.exit(1);
    });
}
