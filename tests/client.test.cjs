const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const clientSource = fs.readFileSync(path.join(__dirname, "..", "Client.js"), "utf8");
const htmlSource = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const stylesSource = fs.readFileSync(path.join(__dirname, "..", "Styles.css"), "utf8");
const STORAGE_KEY = "amigoSecretoGrupos";

class Element {
  constructor(id = "") {
    this.id = id;
    this.value = "";
    this.hidden = false;
    this.disabled = false;
    this.dataset = {};
    this.attributes = {};
    this.children = [];
    this.listeners = new Map();
    this.style = {};
    this.width = 720;
    this.height = 720;
    this.canvasCalls = { clips: 0, fillText: [], rotations: [] };
    this.className = "";
    this.classList = {
      add: (...classNames) => {
        this.className = [...new Set([...this.className.split(/\s+/), ...classNames])]
          .filter(Boolean)
          .join(" ");
      },
      remove: (...classNames) => {
        const blocked = new Set(classNames);
        this.className = this.className
          .split(/\s+/)
          .filter(existing => existing && !blocked.has(existing))
          .join(" ");
      },
      contains: className => this.className.split(/\s+/).includes(className),
      toggle: (className, force) => {
        const has = this.classList.contains(className);
        const shouldHave = force === undefined ? !has : Boolean(force);
        if (shouldHave) {
          this.classList.add(className);
        } else {
          this.classList.remove(className);
        }
        return shouldHave;
      },
    };
    this._innerHTML = "";
    this.textContent = "";
    this.parentElement = null;
    this.files = [];
    this.title = "";
    this.required = false;
    this.context2d = {
      clearRect() {},
      beginPath() {},
      arc() {},
      fill() {},
      stroke() {},
      moveTo() {},
      closePath() {},
      clip: () => {
        this.canvasCalls.clips += 1;
      },
      save() {},
      translate() {},
      rotate: angle => this.canvasCalls.rotations.push(angle),
      measureText: text => ({ width: String(text).length * 6 }),
      fillText: (text, x, y, maxWidth) =>
        this.canvasCalls.fillText.push({ text, x, y, maxWidth }),
      restore() {},
    };
  }

  set innerHTML(value) {
    this._innerHTML = value;
    this.children = [];
  }

  get innerHTML() {
    return this._innerHTML;
  }

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  append(...elements) {
    elements.forEach(element => {
      element.parentElement = this;
    });
    this.children.push(...elements);
  }

  appendChild(element) {
    if (element.parentElement) {
      element.parentElement.children = element.parentElement.children.filter(
        child => child !== element
      );
    }
    element.parentElement = this;
    this.children.push(element);
    return element;
  }

  remove() {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter(
        child => child !== this
      );
      this.parentElement = null;
    }
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  focus() {}

  select() {}

  getContext() {
    return this.context2d;
  }

  getBoundingClientRect() {
    const index = Number(this.dataset?.index || 0);
    return {
      left: 40 + index * 160,
      top: 80,
      right: 180 + index * 160,
      bottom: 300,
      width: 140,
      height: 220,
      x: 40 + index * 160,
      y: 80,
    };
  }

  reset() {
    this.value = "";
  }

  closest(selector) {
    let current = this;
    while (current) {
      const classNames = String(current.className || "").split(/\s+/);
      if (
        String(selector)
          .split(",")
          .map(value => value.trim())
          .some(part => {
            if (part.startsWith(".")) {
              return part
                .slice(1)
                .split(".")
                .every(name => classNames.includes(name));
            }
            return false;
          })
      ) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const classes = selector.split(",").map(value => value.trim().replace(/^\./, ""));
    return descendants(this).filter(element =>
      classes.some(className => element.className.split(/\s+/).includes(className))
    );
  }
}

function descendants(element) {
  return element.children.flatMap(child => [child, ...descendants(child)]);
}

function visibleText(element) {
  if (!element) {
    return "";
  }
  return [element.textContent || "", ...element.children.map(visibleText)].join(" ");
}

function createMemoryApi() {
  const groups = new Map();
  const requests = [];
  let sequence = 0;

  function publish(group, { includeToken = false } = {}) {
    return {
      id: group.id,
      ...(includeToken ? { token: group.token } : {}),
      name: group.name,
      drawn: group.drawn,
      drawnAt: group.drawn ? "2026-11-04T00:00:00.000Z" : null,
      ready: !group.drawn && group.participants.length >= 2,
      participantCount: group.participants.length,
      participants: group.participants.map(person => ({ ...person })),
    };
  }

  function summary(group) {
    const count = status => group.deliveries.filter(item => item.status === status).length;
    const pending = count("pending");
    const sending = count("sending");
    const failed = count("failed");
    const uncertain = count("uncertain");
    let status = "completed";
    if (sending > 0) {
      status = "sending";
    } else if (pending > 0) {
      status = "queued";
    } else if (failed > 0 || uncertain > 0) {
      status = "partial";
    }
    return {
      participantCount: group.participants.length,
      sent: count("sent"),
      pending,
      sending,
      failed,
      uncertain,
      status,
      failures: group.deliveries
        .filter(item => item.status === "failed" || item.status === "uncertain")
        .map(item => ({ ...item })),
    };
  }

  function rememberDeliveries(group) {
    group.deliveries = group.participants.map(person => ({
      participantId: person.id,
      name: person.name,
      email: person.email,
      status: person.email.startsWith("falha") ? "failed" : "sent",
      attempts: 1,
      lastError: person.email.startsWith("falha") ? "550 destinatário rejeitado" : null,
    }));
  }

  return {
    requests,
    groups,
    async fetch(url, options = {}) {
      const method = options.method || "GET";
      const token = String(options.headers?.Authorization || "").replace(/^Bearer\s+/i, "");
      const body = options.body ? JSON.parse(options.body) : {};
      const requested = String(url);
      const pathName = /^https?:\/\//i.test(requested) ? new URL(requested).pathname : requested;
      requests.push({ method, path: requested, body, token, credentials: options.credentials });
      const json = (status, data) => ({
        ok: status >= 200 && status < 300,
        status,
        async json() {
          return data;
        },
      });
      if (method === "GET" && pathName === "/api/health") {
        return json(200, { ok: true, smtpConfigured: false });
      }

      if (method === "POST" && pathName === "/api/groups") {
        const id = `server-${++sequence}`;
        const participants = (body.participants || []).map((person, index) => ({
          id: `${id}-p${index + 1}`,
          name: String(person.name || "").trim(),
          email: String(person.email || "").trim(),
        }));
        const group = {
          id,
          token: `token-${id}`,
          name: body.name,
          participants,
          drawn: false,
          assignments: null,
          deliveries: [],
        };
        if (body.existingDraw) {
          group.drawn = true;
          group.assignments = body.existingDraw.map(item => ({ ...item }));
          rememberDeliveries(group);
        }
        groups.set(id, group);
        return json(201, publish(group, { includeToken: true }));
      }

      const match = pathName.match(/^\/api\/groups\/([^/]+)(?:\/(.*))?$/);
      if (!match) {
        return json(404, { error: "Recurso não encontrado." });
      }
      const group = groups.get(decodeURIComponent(match[1]));
      if (!group || token !== group.token) {
        return json(401, { error: "Acesso não autorizado." });
      }
      const rest = match[2] || "";

      if (!rest && method === "GET") {
        return json(200, publish(group));
      }
      if (!rest && method === "PATCH") {
        group.name = body.name;
        return json(200, publish(group));
      }
      if (!rest && method === "DELETE") {
        groups.delete(group.id);
        return json(200, { deleted: true });
      }
      if (rest === "participants" && method === "POST") {
        if (group.drawn) {
          return json(409, { error: "Este grupo já foi sorteado e não pode ser alterado." });
        }
        const participant = {
          id: `${group.id}-p${group.participants.length + 1}`,
          name: String(body.name || "").trim(),
          email: String(body.email || "").trim(),
        };
        group.participants.push(participant);
        return json(201, { participant, group: publish(group) });
      }
      if (rest === "draw" && method === "POST") {
        if (group.drawn) {
          return json(409, { error: "Este grupo já foi sorteado." });
        }
        const rotated = group.participants.map(
          (_, index) => group.participants[(index + 1) % group.participants.length]
        );
        group.assignments = group.participants.map((person, index) => ({
          giver: person.name,
          receiver: rotated[index].name,
        }));
        group.drawn = true;
        rememberDeliveries(group);
        return json(200, {
          drawn: true,
          participantCount: group.participants.length,
          drawnAt: "2026-11-04T00:00:00.000Z",
        });
      }
      if (rest === "delivery" && method === "GET") {
        return json(200, summary(group));
      }
      if (rest === "delivery/resume" && method === "POST") {
        return json(200, summary(group));
      }
      const resend = rest.match(/^deliveries\/([^/]+)\/resend$/);
      if (resend && method === "POST") {
        const delivery = group.deliveries.find(
          item => item.participantId === decodeURIComponent(resend[1])
        );
        if (!delivery) {
          return json(404, { error: "Envio não encontrado." });
        }
        if (delivery.status === "uncertain" && !body.acceptUncertain) {
          return json(409, {
            error: "O envio anterior pode ter sido entregue. Confirme para reenviar mesmo assim.",
          });
        }
        delivery.status = "sent";
        delivery.lastError = null;
        return json(200, summary(group));
      }
      if (rest === "reveal" && method === "GET") {
        if (!group.drawn) {
          return json(409, { error: "O sorteio ainda não foi realizado." });
        }
        group.revealed = group.revealed || {};
        const cards = group.participants.map(person => ({
          participantId: person.id,
          name: person.name,
          revealed: Boolean(group.revealed[person.id]),
        }));
        return json(200, {
          cards,
          revealedCount: cards.filter(card => card.revealed).length,
          total: cards.length,
        });
      }
      if (rest === "reveal/reset" && method === "POST") {
        if (!group.drawn) {
          return json(409, { error: "O sorteio ainda não foi realizado." });
        }
        group.revealed = {};
        const cards = group.participants.map(person => ({
          participantId: person.id,
          name: person.name,
          revealed: false,
        }));
        return json(200, {
          cards,
          revealedCount: 0,
          total: cards.length,
        });
      }
      const revealMatch = rest.match(/^participants\/([^/]+)\/reveal$/);
      if (revealMatch && method === "POST") {
        if (!group.drawn) {
          return json(409, { error: "O sorteio ainda não foi realizado." });
        }
        const participantId = decodeURIComponent(revealMatch[1]);
        const person = group.participants.find(item => item.id === participantId);
        if (!person) {
          return json(404, { error: "Participante não encontrado neste sorteio." });
        }
        const assignment = (group.assignments || []).find(item => item.giver === person.name);
        if (!assignment) {
          return json(404, { error: "Participante não encontrado neste sorteio." });
        }
        group.revealed = group.revealed || {};
        group.revealed[participantId] = true;
        return json(200, {
          participantId,
          name: person.name,
          recipientName: assignment.receiver,
          revealedAt: "2026-11-04T00:00:00.000Z",
        });
      }
      return json(404, { error: "Recurso não encontrado." });
    },
  };
}

function createApp(savedState = null, api = createMemoryApi(), options = {}) {
  const elements = new Map();
  const storage = new Map(savedState ? [[STORAGE_KEY, JSON.stringify(savedState)]] : []);
  let ready;
  let generatedId = 0;
  const animationFrames = [];
  const timers = [];
  const readers = [];
  const images = [];
  const document = {
    body: new Element("body"),
    createElement: () => new Element(),
    getElementById(id) {
      if (!elements.has(id)) {
        elements.set(id, new Element(id));
      }
      return elements.get(id);
    },
    querySelectorAll(selector) {
      return Array.from(elements.values()).flatMap(element => element.querySelectorAll(selector));
    },
    addEventListener(type, listener) {
      if (type === "DOMContentLoaded") {
        ready = listener;
      }
    },
  };
  const localStorage = {
    getItem: key => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value),
  };
  const window = {
    location: options.location || {},
    AMIGO_SECRETO_API_BASE: options.apiBase,
    setTimeout: (callback, delay) => {
      timers.push({ callback, delay });
      return timers.length;
    },
    clearTimeout() {},
    requestAnimationFrame: callback => {
      animationFrames.push(callback);
      return animationFrames.length;
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  const errors = [];
  const context = {
    document,
    localStorage,
    navigator: { clipboard: { writeText: async () => {} } },
    window,
    fetch: (url, options) => api.fetch(url, options),
    crypto: { randomUUID: () => `test-group-${++generatedId}` },
    console: { error: (...args) => errors.push(args) },
    Math,
    Date,
    Map,
    Set,
    Object,
    String,
    Number,
    Promise,
    JSON,
    encodeURIComponent,
    decodeURIComponent,
    FileReader: class {
      constructor() {
        readers.push(this);
      }

      readAsDataURL(file) {
        this.file = file;
      }
    },
    Image: class {
      constructor() {
        images.push(this);
      }
    },
  };

  vm.runInNewContext(clientSource, context, { filename: "Client.js" });
  ready();

  return {
    context,
    document,
    elements,
    storage,
    window,
    errors,
    timers,
    readers,
    images,
    api,
    animationFrames,
    storedState: () => JSON.parse(storage.get(STORAGE_KEY)),
    async finishAnimation() {
      let guard = 0;
      let clock = 0;
      while (guard < 800 && (animationFrames.length > 0 || timers.length > 0)) {
        const frames = animationFrames.splice(0, animationFrames.length);
        frames.forEach(frame => {
          clock += 1000;
          frame(clock);
        });
        const pending = timers.splice(0, timers.length).sort((a, b) => a.delay - b.delay);
        pending.forEach(timer => timer.callback());
        await Promise.resolve();
        guard += 1;
      }
    },
  };
}

async function addParticipant(app, name, email = `${String(name).replace(/\s+/g, ".").toLowerCase()}@example.com`) {
  app.document.getElementById("participante").value = name;
  app.document.getElementById("emailParticipante").value = email;
  await app.context.adicionarParticipante();
}

async function waitForModal(app) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!app.document.getElementById("modalRoot").hidden) {
      return;
    }
    await Promise.resolve();
  }
  assert.fail("expected a modal dialog to open");
}

async function confirmDraw(app) {
  await waitForModal(app);
  const primary = app.document.getElementById("modalPrimario");
  assert.match(primary.textContent, /Sortear/);
  return primary.listeners.get("click")();
}

async function confirmAndFinish(app) {
  const done = app.context.iniciarSorteio();
  assert.ok(done && typeof done.then === "function", "draw flow should return a promise");
  await confirmDraw(app);
  let settled = false;
  let settlementError = null;
  done.then(
    () => {
      settled = true;
    },
    error => {
      settled = true;
      settlementError = error;
    }
  );
  let started = false;
  for (let attempt = 0; attempt < 2000; attempt += 1) {
    if (app.animationFrames.length > 0 || app.timers.length > 0) {
      started = true;
      await app.finishAnimation();
    }
    await Promise.resolve();
    if (settled) {
      assert.ok(started, "the card shuffle should start after the server draw");
      if (settlementError) {
        throw settlementError;
      }
      return;
    }
  }
  assert.fail(
    `the card shuffle did not finish (started=${started}, settled=${settled}, status=${app.document.getElementById("statusCartas").textContent}, resumo=${app.document.getElementById("resumoNotificacoes").textContent}, progresso=${app.document.getElementById("progressoSorteio").textContent}, cards=${app.document.getElementById("gradeCartas").children.length}, errors=${JSON.stringify(app.errors)})`
  );
}

test("shuffles cards by exchanging visual positions without redrawing assignments", () => {
  assert.match(clientSource, /async function orquestrarEmbaralhamentoMagico/);
  assert.match(clientSource, /faseCruzamentoDePares/);
  assert.match(clientSource, /faseMosaicoEmbaralhamento/);
  assert.match(clientSource, /easeInOutCubic/);
  assert.match(clientSource, /bezierQuadratica/);
  assert.match(clientSource, /ordemVisualCartas/);
  assert.match(clientSource, /COREOGRAFIA_EMBARALHAMENTO/);
  assert.match(clientSource, /DURACAO_EMBARALHAMENTO\s*=\s*3000/);
  assert.doesNotMatch(clientSource, /dataset\.shuffleToX/);
  assert.match(stylesSource, /\.carta-participante\.embaralhando-frente/);
  assert.match(htmlSource, /id="modalRoot"/);
});

test("keeps participant names horizontal and cards sized like real cards", () => {
  assert.match(stylesSource, /\.carta-nome\s*,\s*\.carta-destinatario\s*\{[\s\S]*writing-mode:\s*horizontal-tb/s);
  assert.match(stylesSource, /\.carta-nome\s*,\s*\.carta-destinatario\s*\{[\s\S]*overflow-wrap:\s*normal/s);
  assert.doesNotMatch(
    stylesSource.match(/\.carta-nome\s*,\s*\.carta-destinatario\s*\{[\s\S]*?\}/)[0],
    /overflow-wrap:\s*anywhere/
  );
  assert.match(clientSource, /Use a div instead of <button>/);
  assert.match(stylesSource, /\.carta-participante\s*\{[\s\S]*min-width:\s*var\(--card-width\)/s);
  assert.match(stylesSource, /\.carta-face\s*\{[\s\S]*align-items:\s*stretch/s);
  assert.match(stylesSource, /\.palco-cartas\s*\{[\s\S]*place-items:\s*center/s);
});

test("keeps the three-column page, card stage, and festive layout", () => {
  const sidebar = htmlSource.match(/<aside class="sidebar"[\s\S]*?<\/aside>/)[0];
  assert.doesNotMatch(sidebar, /id="cadastro"/);
  assert.match(sidebar, /id="imagemFundo"/);
  assert.match(sidebar, /id="listaGrupos"/);
  assert.match(
    htmlSource,
    /<main class="conteudo-principal">[\s\S]*<\/main>\s*<aside class="painel-participantes"[\s\S]*<section id="cadastro">/
  );
  assert.match(htmlSource, /id="palcoCartas"/);
  assert.match(htmlSource, /id="gradeCartas"/);
  assert.doesNotMatch(htmlSource, /id="roletaCanvas"/);
  assert.match(htmlSource, /Sorteio realizado com sucesso!/);
  assert.match(stylesSource, /\.carta-participante/);
  assert.match(stylesSource, /#listaParticipantes\s*\{[\s\S]*?overflow-y:\s*auto/s);
  assert.match(stylesSource, /\.palco-cartas\.sorteio-finalizado/);
  assert.doesNotMatch(clientSource, /\balert\s*\(/);
  assert.doesNotMatch(clientSource, /mailto:/);
});

test("shows non-blocking toasts with distinct type, accessibility, and dismissal", () => {
  const app = createApp();
  app.context.showToast("Imagem inválida.", "warning");
  const container = app.document.getElementById("toastContainer");
  const [toast] = container.children;
  assert.equal(toast.dataset.type, "warning");
  assert.equal(toast.attributes.role, "alert");
  assert.equal(toast.children[1].textContent, "Imagem inválida.");
  assert.equal(app.timers[0].delay, 4200);
  app.timers.shift().callback();
  assert.ok(toast.classList.contains("saindo"));
  app.timers.shift().callback();
  assert.equal(container.children.length, 0);
});

test("requires a valid email and rejects duplicate participants via modal", async () => {
  const app = createApp();
  const invalido = addParticipant(app, "Ana", "");
  await waitForModal(app);
  assert.match(app.document.getElementById("modalMensagem").textContent, /e-mail válido/i);
  assert.deepEqual(Array.from(app.context.getGrupoSelecionado().participantes), []);
  app.document.getElementById("modalPrimario").listeners.get("click")();
  await invalido;

  await addParticipant(app, "Ana", "ana@example.com");
  const duplicado = addParticipant(app, " ana ", "outra@example.com");
  await waitForModal(app);
  assert.match(app.document.getElementById("modalMensagem").textContent, /já foi cadastrado/);
  app.document.getElementById("modalPrimario").listeners.get("click")();
  await duplicado;
  const emailDuplicado = addParticipant(app, "Bruno", "ANA@example.com");
  await waitForModal(app);
  assert.match(app.document.getElementById("modalMensagem").textContent, /e-mail já foi usado/);
  app.document.getElementById("modalPrimario").listeners.get("click")();
  await emailDuplicado;
  assert.deepEqual(Array.from(app.context.getGrupoSelecionado().participantes), ["Ana"]);
});

test("confirms group deletion through modal actions and reports success", async () => {
  const app = createApp();
  app.document.getElementById("nomeGrupo").value = "Amigos";
  await app.context.salvarGrupo({ preventDefault() {} });
  const idGrupo = app.storedState().grupos[1].id;
  const quantidadeAntes = app.storedState().grupos.length;
  const botaoExcluir = app.document.getElementById("listaGrupos").children[1].children[2];
  const exclusao = app.context.excluirGrupo(idGrupo);
  await waitForModal(app);
  assert.match(app.document.getElementById("modalMensagem").textContent, /Amigos/);
  app.document.getElementById("modalSecundario").listeners.get("click")();
  await exclusao;
  assert.equal(app.storedState().grupos.length, quantidadeAntes);

  const confirmar = app.context.excluirGrupo(idGrupo);
  await waitForModal(app);
  app.document.getElementById("modalPrimario").listeners.get("click")();
  await confirmar;
  assert.equal(app.storedState().grupos.some(grupo => grupo.id === idGrupo), false);
  assert.equal(app.api.groups.has(idGrupo), false);
  assert.ok(
    app.document.getElementById("toastContainer").children.some(toast =>
      toast.children[1].textContent.includes("removido")
    )
  );
  void botaoExcluir;
});

test("blocks deletion while another action is running and allows deleting drawn groups", async () => {
  const app = createApp();
  app.context.excluirGrupo("grupo-inexistente");
  assert.match(
    app.document.getElementById("toastContainer").children[0].children[1].textContent,
    /não foi encontrado/
  );
  app.context.definirAcaoEmAndamento(true);
  await app.context.excluirGrupo(app.context.getGrupoSelecionado().id);
  assert.ok(
    app.document.getElementById("toastContainer").children.some(toast =>
      toast.children[1].textContent.includes("Aguarde")
    )
  );

  app.context.definirAcaoEmAndamento(false);
  app.document.getElementById("nomeGrupo").value = "Sorteado";
  await app.context.salvarGrupo({ preventDefault() {} });
  const idGrupo = app.storedState().grupos.find(item => item.nome === "Sorteado").id;
  app.context.selecionarGrupo(idGrupo);
  const grupo = app.context.getGrupoSelecionado();
  grupo.drawn = true;
  app.api.groups.get(grupo.id).drawn = true;
  const exclusao = app.context.excluirGrupo(grupo.id);
  await waitForModal(app);
  assert.match(app.document.getElementById("modalMensagem").textContent, /já foi sorteado/);
  app.document.getElementById("modalPrimario").listeners.get("click")();
  await exclusao;
  assert.equal(app.storedState().grupos.some(item => item.id === grupo.id), false);
  assert.equal(app.api.groups.has(grupo.id), false);
});

test("warns when the draw starts with fewer than two participants and can be cancelled", async () => {
  const app = createApp();
  app.document.getElementById("sortear").listeners.get("click")();
  await waitForModal(app);
  assert.match(
    app.document.getElementById("modalMensagem").textContent,
    /pelo menos dois participantes/
  );
  app.document.getElementById("modalPrimario").listeners.get("click")();

  await addParticipant(app, "Ana");
  await addParticipant(app, "Bruno");
  app.context.iniciarSorteio();
  await waitForModal(app);
  app.document.getElementById("modalSecundario").listeners.get("click")();
  assert.equal(app.context.getGrupoSelecionado().drawn, false);
  assert.equal(app.api.requests.some(request => request.path.endsWith("/draw")), false);
});

test("does not apply a pending draw confirmation after switching groups", async () => {
  const app = createApp();
  await addParticipant(app, "Ana");
  await addParticipant(app, "Bruno");
  const fluxo = app.context.iniciarSorteio();
  await waitForModal(app);
  app.document.getElementById("nomeGrupo").value = "Outro grupo";
  await app.context.salvarGrupo({ preventDefault() {} });
  app.document.getElementById("modalPrimario").listeners.get("click")();
  await fluxo;
  assert.equal(app.context.getGrupoSelecionado().drawn, false);
  assert.ok(
    app.document.getElementById("toastContainer").children.some(toast =>
      toast.children[1].textContent.includes("grupo selecionado mudou")
    )
  );
});

test("shuffles cards once, stores no pairs in the browser, and shows only delivery totals", async () => {
  const app = createApp();
  await addParticipant(app, "Ana", "ana@example.com");
  await addParticipant(app, "Bruno", "bruno@example.com");
  await addParticipant(app, "Caio", "caio@example.com");
  assert.match(app.document.getElementById("progressoSorteio").textContent, /pronto para o sorteio/);

  await confirmAndFinish(app);

  const group = app.storedState().grupos.find(item => item.drawn);
  assert.equal(group.sorteio, undefined);
  assert.equal(JSON.stringify(group).includes("sorteado"), false);
  assert.equal(app.document.getElementById("sortear").hidden, true);
  assert.match(app.document.getElementById("statusCartas").textContent, /Pronto para revelar/);
  assert.equal(app.document.getElementById("totalParticipantes").textContent, "3");
  assert.equal(app.document.getElementById("totalEnviados").textContent, "3");
  assert.equal(app.document.getElementById("totalFalhas").textContent, "0");
  assert.ok(app.api.requests.some(request => request.path.endsWith("/reveal")));
  assert.doesNotMatch(
    [
      app.document.getElementById("mensagem-sorteio").textContent,
      app.document.getElementById("statusCartas").textContent,
      app.document.getElementById("progressoSorteio").textContent,
      app.document.getElementById("resumoNotificacoes").textContent,
      visibleText(app.document.getElementById("painelEnvio")),
    ].join(" "),
    /sorteado|receiver|tirou|recipientName/i
  );
  assert.equal(app.api.requests.filter(request => request.path.endsWith("/draw")).length, 1);

  const reloaded = createApp(app.storedState(), app.api);
  await reloaded.context.reconciliarComServidor();
  assert.equal(reloaded.document.getElementById("sortear").hidden, true);
  assert.match(reloaded.document.getElementById("statusCartas").textContent, /Pronto para revelar/);
  assert.equal(JSON.stringify(reloaded.storedState()).includes("sorteado"), false);
  assert.equal(reloaded.api.requests.filter(request => request.path.endsWith("/draw")).length, 1);
});

test("migrates a legacy local draw without drawing again or dropping participants", async () => {
  const app = createApp({
    grupos: [
      {
        id: "legacy",
        nome: "Família",
        participantes: ["Ana", "Bruno"],
        emails: { Ana: "ana@example.com", Bruno: "bruno@example.com" },
        sorteio: {
          atribuicoes: [
            { nome: "Ana", sorteado: "Bruno" },
            { nome: "Bruno", sorteado: "Ana" },
          ],
        },
      },
    ],
    grupoSelecionado: "legacy",
  });
  assert.equal(app.storedState().grupos[0].id, "legacy");
  await confirmAndFinish(app);

  const created = app.api.requests.find(request => request.path === "/api/groups");
  assert.deepEqual(created.body.existingDraw, [
    { giver: "Ana", receiver: "Bruno" },
    { giver: "Bruno", receiver: "Ana" },
  ]);
  assert.equal(app.api.requests.some(request => request.path.endsWith("/draw")), false);
  const stored = app.storedState().grupos[0];
  assert.equal(stored.drawn, true);
  assert.equal(stored.sorteio, undefined);
  assert.deepEqual(stored.participantes, ["Ana", "Bruno"]);
  assert.deepEqual(app.api.groups.get(stored.serverId).assignments, created.body.existingDraw);
});

test("shows a failed recipient and resends only that message", async () => {
  const app = createApp();
  await addParticipant(app, "Ana", "falha@example.com");
  await addParticipant(app, "Bruno", "bruno@example.com");
  await confirmAndFinish(app);

  assert.equal(app.document.getElementById("totalFalhas").textContent, "1");
  assert.equal(app.document.getElementById("totalEnviados").textContent, "1");
  assert.equal(app.document.getElementById("painelFalhas").hidden, false);
  assert.match(app.document.getElementById("tituloFalhas").textContent, /1 e-mail falhou/);
  assert.match(
    app.document.getElementById("statusProcessamento").textContent,
    /falha@example\.com/i
  );
  const button = app.document.getElementById("listaFalhas").children[0].children[2];
  assert.equal(button.textContent, "Reenviar");
  assert.match(visibleText(app.document.getElementById("listaFalhas")), /Ana/);
  assert.match(visibleText(app.document.getElementById("listaFalhas")), /falha@example\.com/i);
  assert.doesNotMatch(visibleText(app.document.getElementById("listaFalhas")), /Bruno/);
  const before = app.api.groups.get(app.storedState().grupos[0].serverId).assignments;
  await app.context.reenviarFalha(button.dataset.participantId, "failed");
  assert.equal(app.document.getElementById("totalFalhas").textContent, "0");
  assert.equal(app.document.getElementById("totalEnviados").textContent, "2");
  assert.deepEqual(app.api.groups.get(app.storedState().grupos[0].serverId).assignments, before);
});

test("loads legacy groups without email and does not overwrite malformed storage", async () => {
  const app = createApp({
    grupos: [{ id: "legacy", nome: "Família", participantes: [" Ana ", "Bruno"], imagemFundo: null }],
    grupoSelecionado: "legacy",
  });
  assert.deepEqual(app.storedState().grupos[0].participantes, [" Ana ", "Bruno"]);
  assert.equal("emails" in app.storedState().grupos[0], false);
  assert.equal(app.document.getElementById("contador").textContent, "2 cadastrados");
  assert.equal(app.document.getElementById("sortear").disabled, true);
  assert.match(app.document.getElementById("progressoSorteio").textContent, /e-mail válido/);

  app.storage.set(STORAGE_KEY, "{not-json");
  app.context.carregarEstado();
  app.document.getElementById("nomeGrupo").value = "Novo";
  await app.context.salvarGrupo({ preventDefault() {} });
  assert.equal(app.storage.get(STORAGE_KEY), "{not-json");
  assert.match(app.document.getElementById("resumoNotificacoes").textContent, /preservados/);
});

test("supports editing and selecting groups", async () => {
  const app = createApp();
  const groupName = app.document.getElementById("nomeGrupo");
  groupName.value = "Escritório";
  await app.context.salvarGrupo({ preventDefault() {} });
  const workGroupId = app.storedState().grupos[1].id;
  app.context.iniciarEdicaoDeGrupo(workGroupId);
  groupName.value = "Colegas";
  await app.context.salvarGrupo({ preventDefault() {} });
  assert.equal(app.storedState().grupos[1].nome, "Colegas");
  app.context.selecionarGrupo(app.storedState().grupos[0].id);
  assert.equal(app.document.getElementById("nomeGrupoAtivo").textContent, "Meu grupo");
  app.context.selecionarGrupo(workGroupId);
  assert.equal(app.document.getElementById("nomeGrupoAtivo").textContent, "Colegas");

  const grupo = app.context.getGrupoSelecionado();
  grupo.drawn = true;
  app.api.groups.get(workGroupId).drawn = true;
  app.context.renderizarListaGrupos();
  const botaoEditar = app.document
    .getElementById("listaGrupos")
    .children.find(item => item.children[0]?.dataset?.id === workGroupId)
    .children.find(button => button.dataset.acao === "editar");
  const botaoExcluir = app.document
    .getElementById("listaGrupos")
    .children.find(item => item.children[0]?.dataset?.id === workGroupId)
    .children.find(button => button.dataset.acao === "excluir");
  assert.equal(botaoEditar.disabled, false);
  assert.equal(botaoExcluir.disabled, false);
  app.context.iniciarEdicaoDeGrupo(workGroupId);
  groupName.value = "Colegas VIP";
  await app.context.salvarGrupo({ preventDefault() {} });
  assert.equal(app.storedState().grupos.find(item => item.id === workGroupId).nome, "Colegas VIP");
});

test("renders participant cards for the selected group and scales with group size", async () => {
  const app = createApp();
  const grade = app.document.getElementById("gradeCartas");
  assert.equal(app.document.getElementById("sortear").disabled, true);
  await addParticipant(app, "Ana Maria");
  assert.equal(app.document.getElementById("sortear").disabled, true);
  await addParticipant(app, "Bruno");
  assert.equal(app.document.getElementById("sortear").disabled, false);

  app.context.renderizarGrupoAtual();
  assert.equal(grade.children.length, 2);
  assert.equal(grade.dataset.count, "2");
  assert.ok(
    grade.children.some(card => String(card.attributes["aria-label"] || "").includes("Ana Maria"))
  );

  for (let indice = 0; indice < 18; indice += 1) {
    await addParticipant(app, `Participante ${indice + 1}`);
  }
  app.context.renderizarGrupoAtual();
  assert.equal(grade.children.length, 20);
  assert.equal(grade.dataset.count, "20");
});

test("edits and deletes participants through modals before the draw", async () => {
  const app = createApp();
  await addParticipant(app, "Ana", "ana@example.com");
  await addParticipant(app, "Bruno", "bruno@example.com");
  const editar = app.document.getElementById("listaParticipantes").children[0].children
    .find(child => child.className === "acoes-participante")
    .children.find(button => button.className === "editar-participante");
  const edicao = app.context.editarParticipante(Number(editar.dataset.index));
  await waitForModal(app);
  const campos = app.document
    .getElementById("modalCampos")
    .children.filter(child => String(child.className || "").includes("modal-input"));
  assert.equal(campos.length, 2);
  campos[0].value = "Ana Clara";
  campos[1].value = "ana.clara@example.com";
  app.document.getElementById("modalPrimario").listeners.get("click")();
  await edicao;
  assert.deepEqual(Array.from(app.context.getGrupoSelecionado().participantes), [
    "Ana Clara",
    "Bruno",
  ]);
  assert.equal(app.context.getGrupoSelecionado().emails["Ana Clara"], "ana.clara@example.com");

  const remocao = app.context.removerParticipante(1);
  await waitForModal(app);
  assert.match(app.document.getElementById("modalMensagem").textContent, /Bruno/);
  app.document.getElementById("modalPrimario").listeners.get("click")();
  await remocao;
  assert.deepEqual(Array.from(app.context.getGrupoSelecionado().participantes), ["Ana Clara"]);
});

test("exchanges card order for 2, 3, 6 and 10 participants and keeps reveal working", async () => {
  for (const total of [2, 3, 6, 10]) {
    const app = createApp();
    const names = Array.from({ length: total }, (_, index) => `P${index + 1}`);
    for (const name of names) {
      await addParticipant(app, name, `${name.toLowerCase()}@example.com`);
    }
    const grade = app.document.getElementById("gradeCartas");
    await confirmAndFinish(app);
    const cardNames = grade.children.map(card => {
      const label = String(card.attributes["aria-label"] || "");
      const match = label.match(/carta de (.+)$/i) || label.match(/Participante (.+)$/i);
      return match ? match[1] : label;
    });
    assert.equal(grade.children.length, total, `expected ${total} cards after shuffle`);
    assert.deepEqual(
      [...cardNames].sort(),
      [...names].sort(),
      "shuffle must keep the same participants"
    );
    const group = app.api.groups.get(app.storedState().grupos[0].serverId);
    assert.equal(group.assignments.length, total);
    assert.equal(app.api.requests.filter(request => request.path.endsWith("/draw")).length, 1);
    const first = group.participants[0];
    const assignment = group.assignments.find(item => item.giver === first.name);
    await app.context.revelarCarta(first.id);
    assert.ok(
      app.api.requests.some(
        request =>
          request.method === "POST" &&
          request.path === `/api/groups/${group.id}/participants/${first.id}/reveal`
      )
    );
    assert.ok(assignment.receiver);
    assert.equal(
      app.api.requests.filter(request => request.path.endsWith("/draw")).length,
      1,
      "shuffle must not trigger another draw"
    );
  }
});

test("reveals one card at a time without exposing other recipients", async () => {
  const app = createApp();
  await addParticipant(app, "Ana", "ana@example.com");
  await addParticipant(app, "Bruno", "bruno@example.com");
  await addParticipant(app, "Caio", "caio@example.com");
  await confirmAndFinish(app);

  const group = app.api.groups.get(app.storedState().grupos[0].serverId);
  const ana = group.participants.find(person => person.name === "Ana");
  const assignment = group.assignments.find(item => item.giver === "Ana");
  await app.context.revelarCarta(ana.id);

  assert.ok(
    app.api.requests.some(
      request =>
        request.method === "POST" &&
        request.path === `/api/groups/${group.id}/participants/${ana.id}/reveal`
    )
  );
  assert.equal(
    app.api.requests.filter(request => /\/participants\/[^/]+\/reveal$/.test(request.path)).length,
    1
  );
  assert.doesNotMatch(JSON.stringify(app.storedState()), /recipientName|revealedAt/);
  assert.equal(
    app.api.requests.some(
      request =>
        request.method === "GET" &&
        request.path.endsWith("/reveal") &&
        JSON.stringify(request).includes(assignment.receiver)
    ),
    false
  );
});

test("updates selected image status and applies or rejects image files", () => {
  const app = createApp();
  const input = app.document.getElementById("imagemFundo");
  const status = app.document.getElementById("statusImagem");
  input.files = [{ name: "background.jpg", type: "image/jpeg", size: 1024 }];
  app.context.tratarImagemDoGrupo({ target: input });
  assert.equal(status.textContent, "Imagem selecionada: background.jpg");
  app.readers[0].result = "data:image/jpeg;base64,abc";
  app.readers[0].onload();
  app.images[0].onload();
  assert.equal(status.textContent, "Imagem aplicada: background.jpg");
  assert.equal(app.storedState().grupos[0].imagemFundo, "data:image/jpeg;base64,abc");

  input.files = [{ name: "document.pdf", type: "application/pdf", size: 100 }];
  app.context.tratarImagemDoGrupo({ target: input });
  assert.equal(app.document.getElementById("toastContainer").children.at(-1).dataset.type, "warning");

  app.context.removerImagemDoGrupo();
  assert.equal(app.context.getGrupoSelecionado().imagemFundo, null);
  assert.equal(app.document.getElementById("toastContainer").children.at(-1).dataset.type, "success");
  const before = app.storage.get(STORAGE_KEY);
  app.context.removerImagemDoGrupo();
  assert.equal(app.storage.get(STORAGE_KEY), before);
  assert.equal(
    app.document.getElementById("toastContainer").children.at(-1).children[1].textContent,
    "Nenhuma imagem de fundo encontrada."
  );
});

test("config.js keeps local development same-origin and only publishes an https API base", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "config.js"), "utf8");
  const configured = source.match(/API_PUBLICA = "([^"]*)"/)[1];
  if (configured) {
    assert.match(configured, /^https:\/\/[^/]+(?::\d+)?$/);
  }

  function baseFor(hostname) {
    const window = { location: { hostname } };
    vm.runInNewContext(source, { window }, { filename: "config.js" });
    return window.AMIGO_SECRETO_API_BASE;
  }

  assert.equal(baseFor("localhost"), "");
  assert.equal(baseFor("127.0.0.1"), "");
  assert.equal(baseFor("victortw4.github.io"), configured.replace(/\/+$/, ""));
});

test("api() uses the absolute base, refuses insecure http, and does not call Pages without a base", async () => {
  const pages = createApp(null, createMemoryApi(), {
    location: { protocol: "https:", hostname: "victortw4.github.io" },
    apiBase: "",
  });
  const before = pages.api.requests.length;
  await assert.rejects(
    () => pages.context.api("/api/health"),
    /não está configurada para o site publicado/
  );
  assert.equal(pages.api.requests.length, before);

  const insecure = createApp(null, createMemoryApi(), {
    location: { protocol: "https:", hostname: "localhost" },
    apiBase: "http://api.example.com",
  });
  const insecureBefore = insecure.api.requests.length;
  await assert.rejects(() => insecure.context.api("/api/groups"), /HTTPS/);
  assert.equal(insecure.api.requests.length, insecureBefore);

  const remote = createApp(null, createMemoryApi(), {
    location: { protocol: "https:", hostname: "localhost" },
    apiBase: "https://api.example.com/",
  });
  const health = await remote.context.api("/api/health");
  assert.equal(health.ok, true);
  assert.ok(
    remote.api.requests.some(
      request => request.path === "https://api.example.com/api/health" && request.credentials === "omit"
    )
  );
});

test("a connection failure does not create a local substitute group", async () => {
  const api = createMemoryApi();
  api.fetch = async () => {
    throw new Error("offline");
  };
  const app = createApp(null, api);
  app.document.getElementById("nomeGrupo").value = "Família";
  await app.context.salvarGrupo({ preventDefault() {} });
  assert.equal(
    app.document.getElementById("erroGrupo").textContent,
    "Não foi possível conectar ao servidor."
  );
  assert.doesNotMatch(app.document.getElementById("listaGrupos").textContent, /Família/);
  assert.equal(String(app.storage.get(STORAGE_KEY) || "").includes("Família"), false);
});
