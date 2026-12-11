const fs = require("node:fs");
const path = require("node:path");
const { openStore } = require("./lib/store");
const { createDeliveryService } = require("./lib/delivery");
const { createMailerFromEnv, smtpConfigured } = require("./lib/mailer");

function assertNodeVersion() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 13)) {
    throw new Error(
      `É necessário Node.js 22.13 ou superior para o SQLite embutido. Versão atual: ${process.versions.node}.`
    );
  }
}

assertNodeVersion();

const ROOT = __dirname;
const MAX_BODY = 1_000_000;

function loadEnvFile(file = path.join(ROOT, ".env")) {
  if (!fs.existsSync(file)) {
    return;
  }
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      return;
    }
    const separator = trimmed.indexOf("=");
    if (separator <= 0) {
      return;
    }
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  });
}

const DEFAULT_ALLOWED_ORIGINS = [
  "https://victortw4.github.io",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

function resolveAllowedOrigins(override) {
  const source = Array.isArray(override)
    ? override
    : typeof process.env.ALLOWED_ORIGINS === "string" && process.env.ALLOWED_ORIGINS.trim()
      ? process.env.ALLOWED_ORIGINS.split(",")
      : DEFAULT_ALLOWED_ORIGINS;
  return new Set(source.map(item => String(item).trim()).filter(Boolean));
}

function corsHeaders(req, allowedOrigins) {
  const origin = String(req.headers.origin || "");
  if (!origin) {
    return {};
  }
  const headers = { Vary: "Origin" };
  if (allowedOrigins.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, HEAD, POST, PATCH, DELETE, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Accept, Authorization, Content-Type";
    headers["Access-Control-Max-Age"] = "600";
  }
  return headers;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    ...(res.corsHeaders || {}),
    ...extraHeaders,
  });
  res.end(body);
}

function methodNotAllowed(res, allow) {
  sendJson(
    res,
    405,
    {
      error: `Método não permitido. Use: ${allow.join(", ")}.`,
    },
    { Allow: allow.join(", ") }
  );
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        const error = new Error("O pedido excede o tamanho permitido.");
        error.status = 413;
        reject(error);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        error.status = 400;
        error.message = "O corpo da requisição não é JSON válido.";
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function contentTypeFor(filePath) {
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".ico": "image/x-icon",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
  };
  return types[path.extname(filePath).toLowerCase()] || "";
}

function resolvePublicFile(urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const allowedRootFiles = new Set(["index.html", "Styles.css", "Client.js", "config.js"]);
  const candidate = relative.startsWith("imagens/")
    ? relative
    : allowedRootFiles.has(relative)
      ? relative
      : "";
  if (!candidate || candidate.includes("..")) {
    return null;
  }
  const type = contentTypeFor(candidate);
  if (!type) {
    return null;
  }
  const root = path.resolve(ROOT);
  const full = path.resolve(root, candidate);
  const insideRoot = full === root || full.startsWith(`${root}${path.sep}`);
  const insideImages = candidate.startsWith("imagens/");
  if (!insideRoot || (insideImages && !full.startsWith(`${path.resolve(root, "imagens")}${path.sep}`))) {
    return null;
  }
  if (!allowedRootFiles.has(candidate) && !insideImages) {
    return null;
  }
  return { full, type };
}

function resolveDatabasePath(databasePath) {
  if (!databasePath || databasePath === ":memory:") {
    return ":memory:";
  }
  return path.isAbsolute(databasePath) ? databasePath : path.resolve(ROOT, databasePath);
}

function readToken(req) {
  const header = String(req.headers.authorization || "");
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : "";
}

function createApp(options = {}) {
  const databasePath =
    options.databasePath ||
    process.env.DATABASE_PATH ||
    path.join(ROOT, "data", "amigo-secreto.sqlite");
  const store = options.store || openStore(resolveDatabasePath(databasePath));
  const mailer = options.mailer || createMailerFromEnv();
  const delivery = createDeliveryService({ store, mailer });
  const allowedOrigins = resolveAllowedOrigins(options.allowedOrigins);

  if (options.recover !== false) {
    delivery.recoverInterrupted();
  }

  const server = require("node:http").createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const method = req.method || "GET";
      if (url.pathname.startsWith("/api/")) {
        res.corsHeaders = corsHeaders(req, allowedOrigins);
        if (method === "OPTIONS") {
          res.writeHead(204, {
            "Cache-Control": "no-store",
            "Content-Length": "0",
            ...res.corsHeaders,
          });
          res.end();
          return;
        }
        await handleApi({ req, res, method, url, store, delivery });
        return;
      }
      if (method !== "GET" && method !== "HEAD") {
        sendJson(res, 405, { error: "Método não permitido." });
        return;
      }
      const file = resolvePublicFile(url.pathname);
      if (!file || !fs.existsSync(file.full) || !fs.statSync(file.full).isFile()) {
        sendJson(res, 404, { error: "Arquivo não encontrado." });
        return;
      }
      res.writeHead(200, {
        "Content-Type": file.type,
        "Cache-Control": "no-cache",
      });
      if (method === "HEAD") {
        res.end();
        return;
      }
      fs.createReadStream(file.full).pipe(res);
    } catch (error) {
      const status = error.status || 500;
      if (status >= 500) {
        console.error(error);
      }
      if (!res.headersSent) {
        sendJson(res, status, {
          error: status >= 500 ? "Erro interno no servidor." : error.message,
        });
      } else {
        res.end();
      }
    }
  });

  if (options.resumeOnStart) {
    delivery.schedule();
  }

  return { server, store, delivery };
}

async function handleApi({ req, res, method, url, store, delivery }) {
  const parts = url.pathname.split("/").filter(Boolean);

  if (url.pathname === "/api/health") {
    if (method !== "GET" && method !== "HEAD") {
      methodNotAllowed(res, ["GET", "HEAD"]);
      return;
    }
    sendJson(res, 200, {
      ok: true,
      smtpConfigured: smtpConfigured(),
      node: process.versions.node,
    });
    return;
  }

  if (url.pathname === "/api/groups") {
    if (method !== "POST") {
      methodNotAllowed(res, ["POST"]);
      return;
    }
    const body = await readJson(req);
    const created = store.createGroup({
      name: body.name,
      participants: body.participants,
      existingDraw: body.existingDraw,
    });
    if (created.drawn) {
      delivery.schedule();
    }
    sendJson(res, 201, created);
    return;
  }

  if (parts[0] !== "api" || parts[1] !== "groups" || !parts[2]) {
    sendJson(res, 404, { error: "Recurso não encontrado." });
    return;
  }

  const groupId = decodeURIComponent(parts[2]);
  const token = readToken(req);
  store.authorize(groupId, token);

  if (parts.length === 3) {
    if (method === "GET") {
      sendJson(res, 200, store.getGroup(groupId));
      return;
    }
    if (method === "PATCH") {
      const body = await readJson(req);
      sendJson(res, 200, store.renameGroup(groupId, body.name));
      return;
    }
    if (method === "DELETE") {
      sendJson(res, 200, store.deleteGroup(groupId));
      return;
    }
    methodNotAllowed(res, ["GET", "PATCH", "DELETE"]);
    return;
  }

  if (parts.length === 4 && parts[3] === "participants") {
    if (method !== "POST") {
      methodNotAllowed(res, ["POST"]);
      return;
    }
    const body = await readJson(req);
    sendJson(res, 201, store.addParticipant(groupId, body));
    return;
  }

  if (parts.length === 4 && parts[3] === "draw") {
    if (method !== "POST") {
      methodNotAllowed(res, ["POST"]);
      return;
    }
    const result = store.draw(groupId);
    delivery.schedule();
    sendJson(res, 200, result);
    return;
  }

  if (parts.length === 4 && parts[3] === "delivery") {
    if (method !== "GET") {
      methodNotAllowed(res, ["GET"]);
      return;
    }
    sendJson(res, 200, store.getDeliverySummary(groupId));
    return;
  }

  if (parts.length === 4 && parts[3] === "reveal") {
    if (method !== "GET") {
      methodNotAllowed(res, ["GET"]);
      return;
    }
    sendJson(res, 200, store.getRevealBoard(groupId));
    return;
  }

  if (parts.length === 5 && parts[3] === "delivery" && parts[4] === "resume") {
    if (method !== "POST") {
      methodNotAllowed(res, ["POST"]);
      return;
    }
    store.getDeliverySummary(groupId);
    delivery.schedule();
    sendJson(res, 200, store.getDeliverySummary(groupId));
    return;
  }

  if (parts.length === 5 && parts[3] === "reveal" && parts[4] === "reset") {
    if (method !== "POST") {
      methodNotAllowed(res, ["POST"]);
      return;
    }
    sendJson(res, 200, store.resetReveals(groupId));
    return;
  }

  if (parts.length === 5 && parts[3] === "participants") {
    if (method === "PATCH") {
      const body = await readJson(req);
      sendJson(res, 200, store.updateParticipant(groupId, decodeURIComponent(parts[4]), body));
      return;
    }
    if (method === "DELETE") {
      sendJson(res, 200, store.removeParticipant(groupId, decodeURIComponent(parts[4])));
      return;
    }
    methodNotAllowed(res, ["PATCH", "DELETE"]);
    return;
  }

  if (parts.length === 6 && parts[3] === "participants" && parts[5] === "reveal") {
    if (method !== "POST") {
      methodNotAllowed(res, ["POST"]);
      return;
    }
    sendJson(res, 200, store.revealParticipant(groupId, decodeURIComponent(parts[4])));
    return;
  }

  if (parts.length === 6 && parts[3] === "deliveries" && parts[5] === "resend") {
    if (method !== "POST") {
      methodNotAllowed(res, ["POST"]);
      return;
    }
    const body = await readJson(req);
    store.resend(groupId, decodeURIComponent(parts[4]), {
      acceptUncertain: Boolean(body.acceptUncertain),
    });
    delivery.schedule();
    sendJson(res, 200, store.getDeliverySummary(groupId));
    return;
  }

  sendJson(res, 404, { error: "Recurso não encontrado." });
}

if (require.main === module) {
  loadEnvFile();
  const databasePath = process.env.DATABASE_PATH
    ? path.resolve(process.env.DATABASE_PATH)
    : path.join(ROOT, "data", "amigo-secreto.sqlite");
  const { server } = createApp({
    databasePath,
    resumeOnStart: true,
  });
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => {
    console.log(`Amigo Secreto disponível em http://localhost:${port}`);
    if (!smtpConfigured()) {
      console.log("SMTP não configurado. Os sorteios serão salvos e os envios ficarão pendentes de reenvio.");
    }
  });
}

module.exports = {
  createApp,
  loadEnvFile,
  resolvePublicFile,
  resolveAllowedOrigins,
  DEFAULT_ALLOWED_ORIGINS,
};
