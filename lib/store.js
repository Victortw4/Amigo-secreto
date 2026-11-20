const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomBytes, randomUUID, timingSafeEqual } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { derange } = require("./draw");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUMMY_TOKEN_HASH = hashToken("amigo-secreto-comparacao-interna");

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

function generateToken() {
  return randomBytes(32).toString("base64url");
}

function tokensMatch(token, expectedHash) {
  const actual = Buffer.from(hashToken(token || ""), "utf8");
  const expected = Buffer.from(String(expectedHash || ""), "utf8");
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeEmail(value) {
  return String(value ?? "").trim();
}

function sameText(left, right) {
  return left.toLocaleLowerCase() === right.toLocaleLowerCase();
}

function emailValid(email) {
  return EMAIL_PATTERN.test(email) && email.length <= 254 && !/[\r\n]/.test(email);
}

function assertPerson(name, email, { requireEmail }) {
  if (!name || name.length > 100 || /[\r\n]/.test(name)) {
    fail(400, "Informe um nome de participante válido.");
  }
  if (requireEmail && !emailValid(email)) {
    fail(400, `Informe um e-mail válido para ${name}.`);
  }
  if (email && !emailValid(email)) {
    fail(400, `Informe um e-mail válido para ${name}.`);
  }
}

function isoNow() {
  return new Date().toISOString();
}

function openStore(databasePath) {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const db = new DatabaseSync(databasePath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      drawn_at TEXT
    );

    CREATE TABLE IF NOT EXISTS participants (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assignments (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      giver_id TEXT NOT NULL REFERENCES participants(id),
      receiver_id TEXT NOT NULL REFERENCES participants(id),
      created_at TEXT NOT NULL,
      revealed_at TEXT,
      UNIQUE(group_id, giver_id),
      UNIQUE(group_id, receiver_id)
    );

    CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      participant_id TEXT NOT NULL REFERENCES participants(id),
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      claim_id TEXT,
      last_error TEXT,
      last_attempt_at TEXT,
      sent_at TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(group_id, participant_id)
    );
  `);

  const assignmentColumns = db.prepare("PRAGMA table_info(assignments)").all();
  if (!assignmentColumns.some(column => column.name === "revealed_at")) {
    db.exec("ALTER TABLE assignments ADD COLUMN revealed_at TEXT");
  }

  function withTransaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch (rollbackError) {
        console.error("Não foi possível desfazer a transação.", rollbackError);
      }
      throw error;
    }
  }

  function rowToParticipant(row) {
    return {
      id: row.id,
      name: row.name,
      email: row.email,
    };
  }

  function listParticipantRows(groupId) {
    return db
      .prepare(
        `SELECT id, name, email
         FROM participants
         WHERE group_id = ?
         ORDER BY created_at ASC, name ASC`
      )
      .all(groupId);
  }

  function getGroupRow(groupId) {
    return db.prepare("SELECT * FROM groups WHERE id = ?").get(groupId) || null;
  }

  function publicGroup(groupRow) {
    const participants = listParticipantRows(groupRow.id).map(rowToParticipant);
    const ready =
      !groupRow.drawn_at &&
      participants.length >= 2 &&
      participants.every(person => emailValid(person.email)) &&
      new Set(participants.map(person => person.email.toLocaleLowerCase())).size ===
        participants.length;
    return {
      id: groupRow.id,
      name: groupRow.name,
      drawn: Boolean(groupRow.drawn_at),
      drawnAt: groupRow.drawn_at,
      ready,
      participantCount: participants.length,
      participants,
    };
  }

  function assertUndrawn(groupRow) {
    if (groupRow.drawn_at) {
      fail(409, "Este grupo já foi sorteado e não pode ser alterado.");
    }
  }

  function assertUnique(groupId, name, email, ignoredId = null) {
    const people = listParticipantRows(groupId).filter(person => person.id !== ignoredId);
    if (people.some(person => sameText(person.name, name))) {
      fail(400, "Esse participante já foi cadastrado nesse grupo.");
    }
    if (email && people.some(person => sameText(person.email, email))) {
      fail(400, "Esse e-mail já foi usado por outro participante do grupo.");
    }
  }

  function insertParticipant(groupId, name, email) {
    const id = randomUUID();
    db.prepare(
      `INSERT INTO participants (id, group_id, name, email, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, groupId, name, email, isoNow());
    return id;
  }

  function insertDraw(groupId, people, receivers) {
    const now = isoNow();
    const insertAssignment = db.prepare(
      `INSERT INTO assignments (
         id, group_id, giver_id, receiver_id, created_at
       ) VALUES (?, ?, ?, ?, ?)`
    );
    const insertDelivery = db.prepare(
      `INSERT INTO deliveries (
         id, group_id, participant_id, status, attempts, updated_at
       ) VALUES (?, ?, ?, 'pending', 0, ?)`
    );
    people.forEach((person, index) => {
      insertAssignment.run(randomUUID(), groupId, person.id, receivers[index].id, now);
      insertDelivery.run(randomUUID(), groupId, person.id, now);
    });
    db.prepare("UPDATE groups SET drawn_at = ? WHERE id = ?").run(now, groupId);
    return now;
  }

  function createGroup({ name, participants = [], existingDraw = null }) {
    const groupName = normalizeName(name);
    if (!groupName || groupName.length > 60) {
      fail(400, "Informe um nome para o grupo.");
    }

    const people = participants.map(person => ({
      name: normalizeName(person?.name),
      email: normalizeEmail(person?.email),
    }));
    people.forEach(person => assertPerson(person.name, person.email, { requireEmail: false }));
    people.forEach((person, index) => {
      if (people.some((other, otherIndex) => otherIndex !== index && sameText(other.name, person.name))) {
        fail(400, "Esse participante já foi cadastrado nesse grupo.");
      }
      if (
        person.email &&
        people.some(
          (other, otherIndex) =>
            otherIndex !== index && other.email && sameText(other.email, person.email)
        )
      ) {
        fail(400, "Esse e-mail já foi usado por outro participante do grupo.");
      }
    });

    if (existingDraw && !people.every(person => emailValid(person.email))) {
      fail(400, "Preencha um e-mail válido para cada participante antes de preservar o sorteio.");
    }

    const token = generateToken();
    return withTransaction(() => {
      const groupId = randomUUID();
      const now = isoNow();
      db.prepare(
        `INSERT INTO groups (id, name, token_hash, created_at)
         VALUES (?, ?, ?, ?)`
      ).run(groupId, groupName, hashToken(token), now);

      people.forEach(person => insertParticipant(groupId, person.name, person.email));

      if (existingDraw) {
        const stored = listParticipantRows(groupId);
        const receivers = resolveExistingDraw(stored, existingDraw);
        insertDraw(groupId, stored, receivers);
      }

      const group = publicGroup(getGroupRow(groupId));
      return { ...group, token };
    });
  }

  function resolveExistingDraw(people, existingDraw) {
    if (!Array.isArray(existingDraw) || existingDraw.length !== people.length) {
      fail(400, "O sorteio salvo não corresponde aos participantes atuais.");
    }

    const byName = new Map(people.map(person => [person.name.toLocaleLowerCase(), person]));
    const usedGivers = new Set();
    const usedReceivers = new Set();
    const receivers = people.map(person => {
      const entry = existingDraw.find(item =>
        sameText(normalizeName(item?.giver), person.name)
      );
      const receiverName = normalizeName(entry?.receiver);
      const receiver = byName.get(receiverName.toLocaleLowerCase());
      if (
        !entry ||
        !receiver ||
        receiver.id === person.id ||
        usedGivers.has(person.id) ||
        usedReceivers.has(receiver.id)
      ) {
        fail(400, "O sorteio salvo não corresponde aos participantes atuais.");
      }
      usedGivers.add(person.id);
      usedReceivers.add(receiver.id);
      return receiver;
    });
    return receivers;
  }

  function authorize(groupId, token) {
    const groupRow = getGroupRow(groupId);
    const matches = tokensMatch(token, groupRow ? groupRow.token_hash : DUMMY_TOKEN_HASH);
    if (!groupRow || !matches) {
      fail(401, "Acesso não autorizado.");
    }
    return groupRow;
  }

  function renameGroup(groupId, name) {
    const groupName = normalizeName(name);
    if (!groupName || groupName.length > 60) {
      fail(400, "Informe um nome para o grupo.");
    }
    return withTransaction(() => {
      const groupRow = getGroupRow(groupId);
      if (!groupRow) {
        fail(401, "Acesso não autorizado.");
      }
      db.prepare("UPDATE groups SET name = ? WHERE id = ?").run(groupName, groupId);
      return publicGroup(getGroupRow(groupId));
    });
  }

  function addParticipant(groupId, input) {
    const name = normalizeName(input?.name);
    const email = normalizeEmail(input?.email);
    assertPerson(name, email, { requireEmail: true });
    return withTransaction(() => {
      const groupRow = getGroupRow(groupId);
      if (!groupRow) {
        fail(401, "Acesso não autorizado.");
      }
      assertUndrawn(groupRow);
      assertUnique(groupId, name, email);
      const id = insertParticipant(groupId, name, email);
      return {
        participant: { id, name, email },
        group: publicGroup(getGroupRow(groupId)),
      };
    });
  }

  function updateParticipant(groupId, participantId, input) {
    const email = normalizeEmail(input?.email);
    const hasName = Object.prototype.hasOwnProperty.call(input || {}, "name");
    const name = hasName ? normalizeName(input.name) : null;
    return withTransaction(() => {
      const groupRow = getGroupRow(groupId);
      if (!groupRow) {
        fail(401, "Acesso não autorizado.");
      }
      assertUndrawn(groupRow);
      const current = db
        .prepare("SELECT * FROM participants WHERE id = ? AND group_id = ?")
        .get(participantId, groupId);
      if (!current) {
        fail(404, "Participante não encontrado.");
      }
      const nextName = name === null ? current.name : name;
      const nextEmail = Object.prototype.hasOwnProperty.call(input || {}, "email")
        ? email
        : current.email;
      assertPerson(nextName, nextEmail, { requireEmail: true });
      assertUnique(groupId, nextName, nextEmail, participantId);
      db.prepare("UPDATE participants SET name = ?, email = ? WHERE id = ?").run(
        nextName,
        nextEmail,
        participantId
      );
      return publicGroup(getGroupRow(groupId));
    });
  }

  function removeParticipant(groupId, participantId) {
    return withTransaction(() => {
      const groupRow = getGroupRow(groupId);
      if (!groupRow) {
        fail(401, "Acesso não autorizado.");
      }
      assertUndrawn(groupRow);
      const result = db
        .prepare("DELETE FROM participants WHERE id = ? AND group_id = ?")
        .run(participantId, groupId);
      if (result.changes !== 1) {
        fail(404, "Participante não encontrado.");
      }
      return publicGroup(getGroupRow(groupId));
    });
  }

  function deleteGroup(groupId) {
    return withTransaction(() => {
      const groupRow = getGroupRow(groupId);
      if (!groupRow) {
        fail(401, "Acesso não autorizado.");
      }
      db.prepare("DELETE FROM deliveries WHERE group_id = ?").run(groupId);
      db.prepare("DELETE FROM assignments WHERE group_id = ?").run(groupId);
      db.prepare("DELETE FROM participants WHERE group_id = ?").run(groupId);
      db.prepare("DELETE FROM groups WHERE id = ?").run(groupId);
      return { deleted: true };
    });
  }

  function draw(groupId) {
    return withTransaction(() => {
      const groupRow = getGroupRow(groupId);
      if (!groupRow) {
        fail(401, "Acesso não autorizado.");
      }
      if (groupRow.drawn_at) {
        fail(409, "Este grupo já foi sorteado.");
      }
      const people = listParticipantRows(groupId);
      if (people.length < 2) {
        fail(400, "Adicione pelo menos dois participantes.");
      }
      if (!people.every(person => emailValid(person.email))) {
        fail(400, "Todos os participantes precisam de um e-mail válido.");
      }
      const emails = new Set(people.map(person => person.email.toLocaleLowerCase()));
      if (emails.size !== people.length) {
        fail(400, "Há e-mails duplicados neste grupo.");
      }
      const receivers = derange(people);
      const drawnAt = insertDraw(groupId, people, receivers);
      return {
        drawn: true,
        participantCount: people.length,
        drawnAt,
      };
    });
  }

  function getDeliverySummary(groupId) {
    const groupRow = getGroupRow(groupId);
    if (!groupRow) {
      fail(401, "Acesso não autorizado.");
    }
    if (!groupRow.drawn_at) {
      fail(409, "O sorteio ainda não foi realizado.");
    }

    const rows = db
      .prepare(
        `SELECT d.status, d.attempts, d.last_error, d.last_attempt_at,
                p.id AS participant_id, p.name, p.email
         FROM deliveries d
         JOIN participants p ON p.id = d.participant_id
         WHERE d.group_id = ?
         ORDER BY p.created_at ASC, p.name ASC`
      )
      .all(groupId);

    const counts = {
      participantCount: rows.length,
      sent: 0,
      pending: 0,
      sending: 0,
      failed: 0,
      uncertain: 0,
    };
    const failures = [];
    rows.forEach(row => {
      if (Object.prototype.hasOwnProperty.call(counts, row.status)) {
        counts[row.status] += 1;
      }
      if (row.status === "failed" || row.status === "uncertain") {
        failures.push({
          participantId: row.participant_id,
          name: row.name,
          email: row.email,
          status: row.status,
          attempts: row.attempts,
          lastError: row.last_error,
          lastAttemptAt: row.last_attempt_at,
        });
      }
    });

    let status = "completed";
    if (counts.sending > 0) {
      status = "sending";
    } else if (counts.pending > 0) {
      status = "queued";
    } else if (counts.failed > 0 || counts.uncertain > 0) {
      status = "partial";
    }

    return { ...counts, status, failures };
  }

  function resend(groupId, participantId, { acceptUncertain = false } = {}) {
    return withTransaction(() => {
      const groupRow = getGroupRow(groupId);
      if (!groupRow || !groupRow.drawn_at) {
        fail(409, "O sorteio ainda não foi realizado.");
      }
      const delivery = db
        .prepare(
          `SELECT id, status
           FROM deliveries
           WHERE group_id = ? AND participant_id = ?`
        )
        .get(groupId, participantId);
      if (!delivery) {
        fail(404, "Envio não encontrado.");
      }
      if (delivery.status === "uncertain" && !acceptUncertain) {
        fail(
          409,
          "O envio anterior pode ter sido entregue. Confirme para reenviar mesmo assim."
        );
      }
      if (delivery.status !== "failed" && delivery.status !== "uncertain") {
        fail(409, "Este e-mail não está disponível para reenvio.");
      }
      const updated = db
        .prepare(
          `UPDATE deliveries
           SET status = 'pending', claim_id = NULL, updated_at = ?
           WHERE id = ? AND status = ?`
        )
        .run(isoNow(), delivery.id, delivery.status);
      if (updated.changes !== 1) {
        fail(409, "Este e-mail não está disponível para reenvio.");
      }
      return getDeliverySummary(groupId);
    });
  }

  function claimNextPending() {
    return withTransaction(() => {
      const next = db
        .prepare(
          `SELECT id
           FROM deliveries
           WHERE status = 'pending'
           ORDER BY updated_at ASC, id ASC
           LIMIT 1`
        )
        .get();
      if (!next) {
        return null;
      }
      const claimId = randomUUID();
      const now = isoNow();
      const updated = db
        .prepare(
          `UPDATE deliveries
           SET status = 'sending',
               attempts = attempts + 1,
               claim_id = ?,
               last_attempt_at = ?,
               updated_at = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(claimId, now, now, next.id);
      if (updated.changes !== 1) {
        return null;
      }
      return db
        .prepare(
          `SELECT d.id AS deliveryId,
                  d.claim_id AS claimId,
                  d.attempts AS attempts,
                  giver.name AS participantName,
                  giver.email AS email,
                  receiver.name AS secretName,
                  groups.name AS groupName
           FROM deliveries d
           JOIN participants giver ON giver.id = d.participant_id
           JOIN assignments a
             ON a.group_id = d.group_id AND a.giver_id = d.participant_id
           JOIN participants receiver ON receiver.id = a.receiver_id
           JOIN groups ON groups.id = d.group_id
           WHERE d.id = ?`
        )
        .get(next.id);
    });
  }

  function completeSend(deliveryId, claimId) {
    const now = isoNow();
    return db
      .prepare(
        `UPDATE deliveries
         SET status = 'sent',
             claim_id = NULL,
             last_error = NULL,
             sent_at = ?,
             updated_at = ?
         WHERE id = ? AND claim_id = ? AND status = 'sending'`
      )
      .run(now, now, deliveryId, claimId);
  }

  function finishAttempt(deliveryId, claimId, outcome, message) {
    const current = db
      .prepare("SELECT attempts FROM deliveries WHERE id = ? AND claim_id = ?")
      .get(deliveryId, claimId);
    if (!current) {
      return { changes: 0 };
    }
    let status = outcome;
    if (status === "pending" && current.attempts >= 5) {
      status = "failed";
    }
    if (!["pending", "failed", "uncertain"].includes(status)) {
      status = "uncertain";
    }
    return db
      .prepare(
        `UPDATE deliveries
         SET status = ?,
             claim_id = NULL,
             last_error = ?,
             updated_at = ?
         WHERE id = ? AND claim_id = ? AND status = 'sending'`
      )
      .run(status, String(message || "Falha no envio.").slice(0, 500), isoNow(), deliveryId, claimId);
  }

  function recoverInterrupted() {
    const result = db
      .prepare(
        `UPDATE deliveries
         SET status = 'uncertain',
             claim_id = NULL,
             last_error = ?,
             updated_at = ?
         WHERE status = 'sending'`
      )
      .run(
        "A conexão foi interrompida durante o envio. O resultado é incerto e o e-mail não será reenviado automaticamente.",
        isoNow()
      );
    return result.changes;
  }

  function assertDrawn(groupRow) {
    if (!groupRow?.drawn_at) {
      fail(409, "O sorteio ainda não foi realizado.");
    }
  }

  function getRevealBoard(groupId) {
    const groupRow = getGroupRow(groupId);
    if (!groupRow) {
      fail(401, "Acesso não autorizado.");
    }
    assertDrawn(groupRow);
    const rows = db
      .prepare(
        `SELECT giver.id AS participantId,
                giver.name AS name,
                a.revealed_at AS revealedAt
         FROM assignments a
         JOIN participants giver ON giver.id = a.giver_id
         WHERE a.group_id = ?
         ORDER BY giver.created_at ASC, giver.name ASC`
      )
      .all(groupId);
    const cards = rows.map(row => ({
      participantId: row.participantId,
      name: row.name,
      revealed: Boolean(row.revealedAt),
    }));
    return {
      cards,
      revealedCount: cards.filter(card => card.revealed).length,
      total: cards.length,
    };
  }

  function revealParticipant(groupId, participantId) {
    return withTransaction(() => {
      const groupRow = getGroupRow(groupId);
      if (!groupRow) {
        fail(401, "Acesso não autorizado.");
      }
      assertDrawn(groupRow);
      const assignment = db
        .prepare(
          `SELECT a.id AS assignmentId,
                  a.revealed_at AS revealedAt,
                  giver.id AS participantId,
                  giver.name AS participantName,
                  receiver.name AS recipientName
           FROM assignments a
           JOIN participants giver ON giver.id = a.giver_id
           JOIN participants receiver ON receiver.id = a.receiver_id
           WHERE a.group_id = ? AND a.giver_id = ?`
        )
        .get(groupId, participantId);
      if (!assignment) {
        fail(404, "Participante não encontrado neste sorteio.");
      }
      let revealedAt = assignment.revealedAt;
      if (!revealedAt) {
        revealedAt = isoNow();
        const updated = db
          .prepare(
            `UPDATE assignments
             SET revealed_at = ?
             WHERE id = ? AND revealed_at IS NULL`
          )
          .run(revealedAt, assignment.assignmentId);
        if (updated.changes !== 1) {
          const current = db
            .prepare("SELECT revealed_at FROM assignments WHERE id = ?")
            .get(assignment.assignmentId);
          revealedAt = current?.revealed_at || revealedAt;
        }
      }
      return {
        participantId: assignment.participantId,
        name: assignment.participantName,
        recipientName: assignment.recipientName,
        revealedAt,
      };
    });
  }

  function resetReveals(groupId) {
    return withTransaction(() => {
      const groupRow = getGroupRow(groupId);
      if (!groupRow) {
        fail(401, "Acesso não autorizado.");
      }
      assertDrawn(groupRow);
      db.prepare("UPDATE assignments SET revealed_at = NULL WHERE group_id = ?").run(groupId);
      return getRevealBoard(groupId);
    });
  }

  function close() {
    db.close();
  }

  return {
    addParticipant,
    authorize,
    claimNextPending,
    close,
    completeSend,
    createGroup,
    deleteGroup,
    draw,
    finishAttempt,
    getDeliverySummary,
    getGroup(groupId) {
      const groupRow = getGroupRow(groupId);
      return groupRow ? publicGroup(groupRow) : null;
    },
    getRevealBoard,
    recoverInterrupted,
    removeParticipant,
    renameGroup,
    resend,
    resetReveals,
    revealParticipant,
    updateParticipant,
  };
}

module.exports = { openStore, tokensMatch, hashToken };
