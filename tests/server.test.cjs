const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const { createApp } = require("../server");
const { classifySendError } = require("../lib/delivery");
const { createMailer } = require("../lib/mailer");

function people(names) {
  return names.map(name => ({ name, email: `${name.toLowerCase()}@example.com` }));
}

function recordingMailer() {
  const sent = [];
  return {
    sent,
    async send(message) {
      sent.push(message);
      if (message.to.startsWith("falha")) {
        const error = new Error("550 destinatário rejeitado");
        error.responseCode = 550;
        error.command = "RCPT TO";
        throw error;
      }
      if (message.to.startsWith("incerto")) {
        const error = new Error("conexão encerrada depois do DATA");
        error.code = "ECONNRESET";
        error.command = "DATA";
        throw error;
      }
      if (message.to.startsWith("temporario")) {
        const error = new Error("450 tente mais tarde");
        error.responseCode = 450;
        error.command = "RCPT TO";
        throw error;
      }
    },
  };
}

async function startApp(databasePath, mailer = recordingMailer(), allowedOrigins) {
  const app = createApp({
    databasePath,
    mailer,
    resumeOnStart: false,
    ...(allowedOrigins ? { allowedOrigins } : {}),
  });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const { port } = app.server.address();
  return {
    app,
    mailer,
    base: `http://127.0.0.1:${port}`,
  };
}

async function stopApp(app) {
  await new Promise((resolve, reject) => {
    app.server.close(error => (error ? reject(error) : resolve()));
  });
  app.store.close();
}

async function request(base, urlPath, { method = "GET", token, body } = {}) {
  const response = await fetch(`${base}${urlPath}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  return { status: response.status, data };
}

function readRows(databasePath, sql) {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

function tempDatabase() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amigo-secreto-"));
  return {
    directory,
    databasePath: path.join(directory, "amigo.sqlite"),
  };
}

test("classifies SMTP failures before and after the message is handed off", () => {
  assert.equal(
    classifySendError({ code: "ECONNECTION", command: "CONN", message: "offline" }),
    "failed"
  );
  assert.equal(
    classifySendError({ responseCode: 550, command: "RCPT TO", message: "no" }),
    "failed"
  );
  assert.equal(
    classifySendError({ responseCode: 450, command: "RCPT TO", message: "later" }),
    "pending"
  );
  assert.equal(
    classifySendError({ code: "ECONNRESET", command: "DATA", message: "reset" }),
    "uncertain"
  );
});

test("draws on the server, hides pairs, blocks a second draw, and keeps the result after reopen", async () => {
  const { directory, databasePath } = tempDatabase();
  const mailer = recordingMailer();
  const running = await startApp(databasePath, mailer);
  const created = await request(running.base, "/api/groups", {
    method: "POST",
    body: { name: "Família", participants: people(["Ana", "Bruno", "Caio"]) },
  });
  assert.equal(created.status, 201);
  assert.ok(created.data.token);
  assert.equal(created.data.drawn, false);
  assert.equal(created.data.ready, true);

  const missing = await request(running.base, `/api/groups/${created.data.id}`);
  assert.equal(missing.status, 401);
  const wrong = await request(running.base, `/api/groups/${created.data.id}`, {
    token: "token-errado",
  });
  assert.equal(wrong.status, 401);

  const draw = await request(running.base, `/api/groups/${created.data.id}/draw`, {
    method: "POST",
    token: created.data.token,
  });
  assert.equal(draw.status, 200);
  assert.equal(draw.data.participantCount, 3);
  assert.equal("assignments" in draw.data, false);
  await running.app.delivery.processQueue();

  const duplicate = await request(running.base, `/api/groups/${created.data.id}/draw`, {
    method: "POST",
    token: created.data.token,
  });
  assert.equal(duplicate.status, 409);

  const group = await request(running.base, `/api/groups/${created.data.id}`, {
    token: created.data.token,
  });
  const delivery = await request(running.base, `/api/groups/${created.data.id}/delivery`, {
    token: created.data.token,
  });
  const visible = JSON.stringify({ group: group.data, delivery: delivery.data, draw: draw.data });
  assert.doesNotMatch(visible, /receiver|secretName|sorteado|atribuic|token_hash/i);
  assert.equal(delivery.data.sent, 3);
  assert.equal(delivery.data.failed, 0);
  assert.equal(mailer.sent.length, 3);
  assert.deepEqual(
    mailer.sent.map(message => message.to).sort(),
    ["ana@example.com", "bruno@example.com", "caio@example.com"]
  );
  mailer.sent.forEach(message => {
    const others = ["Ana", "Bruno", "Caio"].filter(name => name !== message.participantName);
    assert.equal(others.filter(name => name === message.secretName).length, 1);
    assert.notEqual(message.secretName, message.participantName);
    const foreignSecrets = mailer.sent
      .filter(other => other.to !== message.to)
      .map(other => other.secretName)
      .filter(secret => secret !== message.participantName && secret !== message.secretName);
    foreignSecrets.forEach(secret => {
      assert.notEqual(message.secretName, secret);
    });
  });

  const renamed = await request(running.base, `/api/groups/${created.data.id}`, {
    method: "PATCH",
    token: created.data.token,
    body: { name: "Amigos VIP" },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.name, "Amigos VIP");
  assert.equal(renamed.data.drawn, true);

  const added = await request(
    running.base,
    `/api/groups/${created.data.id}/participants`,
    {
      method: "POST",
      token: created.data.token,
      body: { name: "Duda", email: "duda@example.com" },
    }
  );
  assert.equal(added.status, 409);

  await stopApp(running.app);
  const stored = readRows(
    databasePath,
    `SELECT groups.token_hash AS tokenHash, groups.name AS name, giver.name AS giver, receiver.name AS receiver
     FROM groups
     JOIN assignments ON assignments.group_id = groups.id
     JOIN participants giver ON giver.id = assignments.giver_id
     JOIN participants receiver ON receiver.id = assignments.receiver_id`
  );
  assert.equal(stored.length, 3);
  assert.equal(stored[0].name, "Amigos VIP");
  assert.notEqual(stored[0].tokenHash, created.data.token);
  assert.equal(stored[0].tokenHash.length, 64);
  assert.ok(stored.every(row => row.giver !== row.receiver));
  assert.equal(new Set(stored.map(row => row.receiver)).size, 3);

  const reopened = await startApp(databasePath, recordingMailer());
  const again = await request(reopened.base, `/api/groups/${created.data.id}/delivery`, {
    token: created.data.token,
  });
  assert.equal(again.status, 200);
  assert.equal(again.data.sent, 3);
  const secondDraw = await request(reopened.base, `/api/groups/${created.data.id}/draw`, {
    method: "POST",
    token: created.data.token,
  });
  assert.equal(secondDraw.status, 409);
  const removed = await request(reopened.base, `/api/groups/${created.data.id}`, {
    method: "DELETE",
    token: created.data.token,
  });
  assert.equal(removed.status, 200);
  assert.equal(removed.data.deleted, true);
  const gone = await request(reopened.base, `/api/groups/${created.data.id}`, {
    token: created.data.token,
  });
  assert.equal(gone.status, 401);
  await stopApp(reopened.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("keeps pending mail on disk and resumes it without another draw", async () => {
  const { directory, databasePath } = tempDatabase();
  const first = createApp({
    databasePath,
    resumeOnStart: false,
    mailer: recordingMailer(),
  });
  const created = first.store.createGroup({
    name: "Escritório",
    participants: people(["Ana", "Bruno"]),
  });
  first.store.draw(created.id);
  assert.equal(first.store.getDeliverySummary(created.id).pending, 2);
  first.store.close();

  const mailer = recordingMailer();
  const second = await startApp(databasePath, mailer);
  assert.equal(second.app.store.getDeliverySummary(created.id).pending, 2);
  const resumed = await request(second.base, `/api/groups/${created.id}/delivery/resume`, {
    method: "POST",
    token: created.token,
  });
  assert.equal(resumed.status, 200);
  await second.app.delivery.processQueue();
  const summary = second.app.store.getDeliverySummary(created.id);
  assert.equal(summary.sent, 2);
  assert.equal(summary.pending, 0);
  assert.equal(mailer.sent.length, 2);
  const assignmentsBefore = readRows(
    databasePath,
    "SELECT giver_id, receiver_id FROM assignments ORDER BY giver_id"
  );
  const redraw = await request(second.base, `/api/groups/${created.id}/draw`, {
    method: "POST",
    token: created.token,
  });
  assert.equal(redraw.status, 409);
  assert.deepEqual(
    readRows(databasePath, "SELECT giver_id, receiver_id FROM assignments ORDER BY giver_id"),
    assignmentsBefore
  );
  await stopApp(second.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("records SMTP rejection, uncertain delivery, and manual retry without changing pairs", async () => {
  const { directory, databasePath } = tempDatabase();
  const mailer = recordingMailer();
  const running = await startApp(databasePath, mailer);
  const created = await request(running.base, "/api/groups", {
    method: "POST",
    body: {
      name: "Amigos",
      participants: [
        { name: "Ana", email: "falha@example.com" },
        { name: "Bruno", email: "incerto@example.com" },
        { name: "Caio", email: "caio@example.com" },
      ],
    },
  });
  assert.equal(
    (
      await request(running.base, `/api/groups/${created.data.id}/draw`, {
        method: "POST",
        token: created.data.token,
      })
    ).status,
    200
  );
  await running.app.delivery.processQueue();
  let summary = running.app.store.getDeliverySummary(created.data.id);
  assert.equal(summary.sent, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.uncertain, 1);
  assert.equal(mailer.sent.length, 3);
  const pairs = readRows(
    databasePath,
    "SELECT giver_id, receiver_id FROM assignments ORDER BY giver_id"
  );

  await running.app.delivery.processQueue();
  assert.equal(mailer.sent.length, 3);

  const failed = summary.failures.find(item => item.status === "failed");
  const uncertain = summary.failures.find(item => item.status === "uncertain");
  const blocked = await request(
    running.base,
    `/api/groups/${created.data.id}/deliveries/${uncertain.participantId}/resend`,
    { method: "POST", token: created.data.token, body: {} }
  );
  assert.equal(blocked.status, 409);
  assert.equal(mailer.sent.length, 3);

  const resentFailed = await request(
    running.base,
    `/api/groups/${created.data.id}/deliveries/${failed.participantId}/resend`,
    { method: "POST", token: created.data.token, body: {} }
  );
  assert.equal(resentFailed.status, 200);
  await running.app.delivery.processQueue();
  const resentUncertain = await request(
    running.base,
    `/api/groups/${created.data.id}/deliveries/${uncertain.participantId}/resend`,
    {
      method: "POST",
      token: created.data.token,
      body: { acceptUncertain: true },
    }
  );
  assert.equal(resentUncertain.status, 200);
  await running.app.delivery.processQueue();
  summary = running.app.store.getDeliverySummary(created.data.id);
  assert.equal(summary.sent, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.uncertain, 1);
  assert.equal(mailer.sent.length, 5);
  assert.deepEqual(
    readRows(databasePath, "SELECT giver_id, receiver_id FROM assignments ORDER BY giver_id"),
    pairs
  );
  const publicDelivery = await request(running.base, `/api/groups/${created.data.id}/delivery`, {
    token: created.data.token,
  });
  assert.equal(publicDelivery.data.failures.length, 2);
  assert.equal(
    publicDelivery.data.failures.some(item => "secret" in item || "receiver" in item),
    false
  );

  await stopApp(running.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("stops automatic retry after repeated temporary SMTP failures", async () => {
  const { directory, databasePath } = tempDatabase();
  const mailer = recordingMailer();
  const running = await startApp(databasePath, mailer);
  const created = running.app.store.createGroup({
    name: "Temporário",
    participants: [
      { name: "Ana", email: "temporario@example.com" },
      { name: "Bruno", email: "bruno@example.com" },
    ],
  });
  running.app.store.draw(created.id);
  await running.app.delivery.processQueue();
  const summary = running.app.store.getDeliverySummary(created.id);
  assert.equal(summary.sent, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.pending, 0);
  assert.equal(mailer.sent.filter(message => message.to.startsWith("temporario")).length, 5);
  await stopApp(running.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("turns an interrupted send into an uncertain delivery and does not send it again", async () => {
  const { directory, databasePath } = tempDatabase();
  let release = () => {};
  let paused = true;
  const sent = [];
  const mailer = {
    sent,
    send(message) {
      sent.push(message);
      if (!paused) {
        return Promise.resolve();
      }
      return new Promise(resolve => {
        release = () => {
          paused = false;
          resolve();
        };
      });
    },
  };
  const running = await startApp(databasePath, mailer);
  const created = running.app.store.createGroup({
    name: "Rede",
    participants: people(["Ana", "Bruno"]),
  });
  running.app.store.draw(created.id);
  const processing = running.app.delivery.processQueue();
  while (running.app.store.getDeliverySummary(created.id).sending === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(running.app.store.recoverInterrupted(), 1);
  release();
  await processing;
  const summary = running.app.store.getDeliverySummary(created.id);
  assert.equal(summary.uncertain, 1);
  assert.equal(summary.sent, 1);
  const calls = sent.length;
  await running.app.delivery.processQueue();
  assert.equal(sent.length, calls);
  await stopApp(running.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("imports a valid legacy draw and rejects a draw that assigns someone to themselves", async () => {
  const { directory, databasePath } = tempDatabase();
  const running = await startApp(databasePath, recordingMailer());
  const imported = await request(running.base, "/api/groups", {
    method: "POST",
    body: {
      name: "Antigo",
      participants: people(["Ana", "Bruno"]),
      existingDraw: [
        { giver: "Ana", receiver: "Bruno" },
        { giver: "Bruno", receiver: "Ana" },
      ],
    },
  });
  assert.equal(imported.status, 201);
  assert.equal(imported.data.drawn, true);
  assert.equal(JSON.stringify(imported.data).includes("Bruno"), true);
  assert.doesNotMatch(JSON.stringify(imported.data), /receiver|existingDraw|sorteado/i);
  await running.app.delivery.processQueue();
  assert.equal(running.app.store.getDeliverySummary(imported.data.id).sent, 2);

  const invalid = await request(running.base, "/api/groups", {
    method: "POST",
    body: {
      name: "Inválido",
      participants: people(["Ana", "Bruno"]),
      existingDraw: [
        { giver: "Ana", receiver: "Ana" },
        { giver: "Bruno", receiver: "Bruno" },
      ],
    },
  });
  assert.equal(invalid.status, 400);
  const stored = readRows(databasePath, "SELECT name FROM groups ORDER BY name");
  assert.deepEqual(stored.map(row => row.name), ["Antigo"]);
  await stopApp(running.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("requires valid emails and refuses duplicate participants before the draw", async () => {
  const { directory, databasePath } = tempDatabase();
  const running = await startApp(databasePath);
  const created = await request(running.base, "/api/groups", {
    method: "POST",
    body: { name: "Grupo", participants: [] },
  });
  const token = created.data.token;
  const missing = await request(running.base, `/api/groups/${created.data.id}/participants`, {
    method: "POST",
    token,
    body: { name: "Ana", email: "" },
  });
  assert.equal(missing.status, 400);
  await request(running.base, `/api/groups/${created.data.id}/participants`, {
    method: "POST",
    token,
    body: { name: "Ana", email: "ana@example.com" },
  });
  const duplicate = await request(running.base, `/api/groups/${created.data.id}/participants`, {
    method: "POST",
    token,
    body: { name: " ana ", email: "outra@example.com" },
  });
  assert.equal(duplicate.status, 400);
  const sameEmail = await request(running.base, `/api/groups/${created.data.id}/participants`, {
    method: "POST",
    token,
    body: { name: "Bruno", email: "ANA@example.com" },
  });
  assert.equal(sameEmail.status, 400);
  const early = await request(running.base, `/api/groups/${created.data.id}/draw`, {
    method: "POST",
    token,
  });
  assert.equal(early.status, 400);
  await stopApp(running.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("builds an individual festive message without another participant's result", async () => {
  let captured;
  const mailer = createMailer({
    from: "Amigo Secreto <nao-responda@example.com>",
    transport: {
      async sendMail(message) {
        captured = message;
      },
    },
  });
  await mailer.send({
    to: "ana@example.com",
    participantName: "Ana <script>",
    groupName: "Família",
    secretName: "Bruno",
  });
  assert.equal(captured.to, "ana@example.com");
  assert.match(captured.subject, /Família/);
  assert.doesNotMatch(captured.subject, /Bruno/);
  assert.match(captured.text, /Olá, Ana <script>!/);
  assert.match(captured.text, /Bruno/);
  assert.doesNotMatch(captured.text, /Caio/);
  assert.match(captured.html, /Ana &lt;script&gt;/);
  assert.match(captured.html, /Bruno/);
  assert.doesNotMatch(captured.html, /<script>/);
  assert.match(captured.html, /#121218/);
  assert.match(captured.html, /#8b5cf6/);
});

test("rejects wrong HTTP methods on reveal routes with 405 and Allow", async () => {
  const { directory, databasePath } = tempDatabase();
  const running = await startApp(databasePath);
  const created = await request(running.base, "/api/groups", {
    method: "POST",
    body: { name: "Métodos", participants: people(["Ana", "Bruno"]) },
  });
  await request(running.base, `/api/groups/${created.data.id}/draw`, {
    method: "POST",
    token: created.data.token,
  });
  const ana = created.data.participants[0].id;

  const boardPost = await request(running.base, `/api/groups/${created.data.id}/reveal`, {
    method: "POST",
    token: created.data.token,
    body: {},
  });
  assert.equal(boardPost.status, 405);
  assert.match(boardPost.data.error, /GET/);
  assert.doesNotMatch(JSON.stringify(boardPost.data), /recipientName|receiver/i);

  const revealGet = await request(
    running.base,
    `/api/groups/${created.data.id}/participants/${ana.id}/reveal`,
    {
      method: "GET",
      token: created.data.token,
    }
  );
  assert.equal(revealGet.status, 405);
  assert.match(revealGet.data.error, /POST/);

  const resetGet = await request(running.base, `/api/groups/${created.data.id}/reveal/reset`, {
    method: "GET",
    token: created.data.token,
  });
  assert.equal(resetGet.status, 405);
  assert.match(resetGet.data.error, /POST/);

  const boardGet = await request(running.base, `/api/groups/${created.data.id}/reveal`, {
    token: created.data.token,
  });
  assert.equal(boardGet.status, 200);
  assert.equal(boardGet.data.total, 2);

  await stopApp(running.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("reveals one assignment at a time, persists reveal state, and resets without redrawing", async () => {
  const { directory, databasePath } = tempDatabase();
  const mailer = recordingMailer();
  const running = await startApp(databasePath, mailer);
  const created = await request(running.base, "/api/groups", {
    method: "POST",
    body: { name: "Família", participants: people(["Ana", "Bruno", "Caio"]) },
  });
  await request(running.base, `/api/groups/${created.data.id}/draw`, {
    method: "POST",
    token: created.data.token,
  });
  await running.app.delivery.processQueue();

  const board = await request(running.base, `/api/groups/${created.data.id}/reveal`, {
    token: created.data.token,
  });
  assert.equal(board.status, 200);
  assert.equal(board.data.total, 3);
  assert.equal(board.data.revealedCount, 0);
  assert.equal(board.data.cards.length, 3);
  assert.ok(board.data.cards.every(card => card.revealed === false));
  assert.doesNotMatch(JSON.stringify(board.data), /recipientName|receiver|secretName/i);

  const ana = created.data.participants.find(person => person.name === "Ana");
  const first = await request(
    running.base,
    `/api/groups/${created.data.id}/participants/${ana.id}/reveal`,
    {
      method: "POST",
      token: created.data.token,
    }
  );
  assert.equal(first.status, 200);
  assert.equal(first.data.name, "Ana");
  assert.ok(first.data.recipientName);
  assert.notEqual(first.data.recipientName, "Ana");
  assert.ok(["Bruno", "Caio"].includes(first.data.recipientName));

  const boardAfter = await request(running.base, `/api/groups/${created.data.id}/reveal`, {
    token: created.data.token,
  });
  assert.equal(boardAfter.data.revealedCount, 1);
  assert.equal(
    boardAfter.data.cards.find(card => card.participantId === ana.id).revealed,
    true
  );
  assert.doesNotMatch(JSON.stringify(boardAfter.data), /recipientName|receiver|secretName/i);

  const again = await request(
    running.base,
    `/api/groups/${created.data.id}/participants/${ana.id}/reveal`,
    {
      method: "POST",
      token: created.data.token,
    }
  );
  assert.equal(again.status, 200);
  assert.equal(again.data.recipientName, first.data.recipientName);

  const assignmentsBefore = readRows(
    databasePath,
    "SELECT giver_id, receiver_id FROM assignments ORDER BY giver_id"
  );
  const reset = await request(running.base, `/api/groups/${created.data.id}/reveal/reset`, {
    method: "POST",
    token: created.data.token,
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.data.revealedCount, 0);
  assert.deepEqual(
    readRows(databasePath, "SELECT giver_id, receiver_id FROM assignments ORDER BY giver_id"),
    assignmentsBefore
  );

  await stopApp(running.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("serves the existing page and does not expose the server or database", async () => {
  const { directory, databasePath } = tempDatabase();
  const running = await startApp(databasePath);
  const page = await fetch(`${running.base}/`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /id="palcoCartas"/);
  assert.doesNotMatch(html, /id="roletaCanvas"/);
  assert.equal((await fetch(`${running.base}/server.js`)).status, 404);
  assert.equal((await fetch(`${running.base}/.env`)).status, 404);
  assert.equal((await fetch(`${running.base}/data/amigo.sqlite`)).status, 404);
  const health = await request(running.base, "/api/health");
  assert.equal(health.data.ok, true);
  assert.equal(health.data.smtpConfigured, false);
  assert.equal("pass" in health.data, false);
  const config = await fetch(`${running.base}/config.js`);
  assert.equal(config.status, 200);
  const configText = await config.text();
  assert.match(configText, /AMIGO_SECRETO_API_BASE/);
  assert.doesNotMatch(configText, /SMTP_/);
  assert.equal((await fetch(`${running.base}/.env.example`)).status, 404);
  await stopApp(running.app);
  fs.rmSync(directory, { recursive: true, force: true });
});

test("preflight allows only configured origins and the health check hides SMTP and pairs", async () => {
  const { directory, databasePath } = tempDatabase();
  const restricted = tempDatabase();
  const running = await startApp(databasePath, recordingMailer(), [
    "https://victortw4.github.io",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ]);
  const closed = await startApp(restricted.databasePath, recordingMailer(), ["https://outro.example"]);
  try {
    const allowed = await fetch(`${running.base}/api/groups`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://victortw4.github.io",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    });
    assert.equal(allowed.status, 204);
    assert.equal(await allowed.text(), "");
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://victortw4.github.io");
    assert.match(allowed.headers.get("access-control-allow-methods"), /POST/);
    assert.match(allowed.headers.get("access-control-allow-headers"), /Authorization/);
    assert.equal(allowed.headers.get("access-control-allow-credentials"), null);

    const denied = await fetch(`${running.base}/api/groups`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(denied.status, 204);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);

    const health = await fetch(`${running.base}/api/health`, {
      headers: { Origin: "https://victortw4.github.io" },
    });
    const healthText = await health.text();
    const healthData = JSON.parse(healthText);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get("access-control-allow-origin"), "https://victortw4.github.io");
    assert.equal(healthData.ok, true);
    assert.deepEqual(Object.keys(healthData).sort(), ["node", "ok", "smtpConfigured"]);
    assert.equal("assignments" in healthData, false);

    const created = await fetch(`${running.base}/api/groups`, {
      method: "POST",
      headers: {
        Origin: "https://victortw4.github.io",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "CORS", participants: [] }),
    });
    const createdData = await created.json();
    assert.equal(created.status, 201);
    assert.equal(created.headers.get("access-control-allow-origin"), "https://victortw4.github.io");
    assert.equal("assignments" in createdData, false);
    assert.equal(createdData.drawn, false);

    const anonymous = await fetch(`${running.base}/api/groups/${createdData.id}`, {
      headers: { Origin: "https://victortw4.github.io", Accept: "application/json" },
    });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.headers.get("access-control-allow-origin"), "https://victortw4.github.io");

    const blocked = await fetch(`${closed.base}/api/health`, {
      headers: { Origin: "https://victortw4.github.io" },
    });
    assert.equal(blocked.status, 200);
    assert.equal(blocked.headers.get("access-control-allow-origin"), null);
  } finally {
    await stopApp(running.app);
    await stopApp(closed.app);
    fs.rmSync(directory, { recursive: true, force: true });
    fs.rmSync(restricted.directory, { recursive: true, force: true });
  }
});
