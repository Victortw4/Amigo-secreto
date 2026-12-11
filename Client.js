const nomeInput = document.getElementById("participante");
const emailInput = document.getElementById("emailParticipante");
const add = document.getElementById("adicionar");
const lista = document.getElementById("listaParticipantes");
const contador = document.getElementById("contador");
const botaoSortear = document.getElementById("sortear");
const botaoEmbaralhar = document.getElementById("embaralharCartas");
const botaoResetarRevelacao = document.getElementById("resetarRevelacao");
const mensagem = document.getElementById("mensagem-sorteio");
const resumoNotificacoes = document.getElementById("resumoNotificacoes");
const progressoSorteio = document.getElementById("progressoSorteio");
const progressoRevelacao = document.getElementById("progressoRevelacao");
const inputImagem = document.getElementById("imagemFundo");
const statusImagem = document.getElementById("statusImagem");
const toastContainer = document.getElementById("toastContainer");
const palcoCartas = document.getElementById("palcoCartas");
const gradeCartas = document.getElementById("gradeCartas");
const statusCartas = document.getElementById("statusCartas");
const painelEnvio = document.getElementById("painelEnvio");
const listaFalhas = document.getElementById("listaFalhas");
const referenciaGrupo = document.getElementById("referenciaGrupo");
const botaoCopiarChave = document.getElementById("copiarChave");
const STORAGE_KEY = "amigoSecretoGrupos";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Target choreography budget (~2.8–3.3s). Visual-only; never touches assignments. */
const DURACAO_EMBARALHAMENTO = 3000;
const COREOGRAFIA_EMBARALHAMENTO = {
  inicial: 280,
  verticais: 420,
  horizontais: 420,
  diagonais: 460,
  mosaico: 680,
  rapidas: 500,
  convergencia: 460,
};
const ICONE_PRESENTE = `
  <svg class="carta-presente" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
    <rect x="10" y="28" width="44" height="28" rx="4" fill="currentColor" opacity="0.92"/>
    <rect x="8" y="20" width="48" height="10" rx="3" fill="currentColor"/>
    <rect x="29" y="20" width="6" height="36" fill="#2a2140"/>
    <path d="M32 20c-6-8-14-8-14-2s6 8 14 8c8 0 14-2 14-8s-8-6-14 2z" fill="#f5f3fa" opacity="0.9"/>
  </svg>
`;

let state = { grupos: [], grupoSelecionado: null };
let grupoEmEdicaoId = null;
let participantes = [];
let emails = new Map();
let acaoEmAndamento = false;
let armazenamentoInvalido = false;
let cartasEmbaralhando = false;
let revelacaoEmAndamento = null;
let acompanhamento = 0;
let pollTimer = null;
/** @type {Map<string, { participantId: string, name: string, revealed: boolean, recipientName?: string }>} */
let cartasEstado = new Map();
/** Visual-only display order of participantIds. Never affects server assignments. */
let ordemVisualCartas = [];
const nomesImagensAplicadas = new Map();

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

function iniciaisDoNome(nome) {
  const partes = normalizarTexto(nome).split(" ").filter(Boolean);
  if (!partes.length) {
    return "?";
  }
  if (partes.length === 1) {
    return partes[0].slice(0, 2).toLocaleUpperCase();
  }
  return `${partes[0][0]}${partes[partes.length - 1][0]}`.toLocaleUpperCase();
}

const modalRoot = document.getElementById("modalRoot");
const modalTitulo = document.getElementById("modalTitulo");
const modalMensagem = document.getElementById("modalMensagem");
const modalCampos = document.getElementById("modalCampos");
const modalPrimario = document.getElementById("modalPrimario");
const modalSecundario = document.getElementById("modalSecundario");
if (modalRoot) {
  modalRoot.hidden = true;
  modalRoot.setAttribute("aria-hidden", "true");
}

/** @type {{ resolve: (value: unknown) => void, dismissible: boolean, previousFocus: Element | null } | null} */
let modalAtivo = null;

function showToast(message, type = "info", duration = 4200) {
  const tipo = ["success", "error", "warning"].includes(type) ? type : "warning";
  const estilos = {
    success: { icone: "✓", role: "status", live: "polite" },
    error: { icone: "!", role: "alert", live: "assertive" },
    warning: { icone: "⚠", role: "alert", live: "assertive" },
  };
  const estilo = estilos[tipo];
  const duplicata = [...toastContainer.children].some(
    item => item.dataset.type === tipo && item.children?.[1]?.textContent === message
  );
  if (duplicata) {
    return;
  }

  const toast = document.createElement("div");
  const icone = document.createElement("span");
  const texto = document.createElement("span");
  const fechar = document.createElement("button");

  toast.className = "toast";
  toast.dataset.type = tipo;
  toast.setAttribute("role", estilo.role);
  toast.setAttribute("aria-live", estilo.live);
  icone.className = "toast-icon";
  icone.setAttribute("aria-hidden", "true");
  icone.textContent = estilo.icone;
  texto.textContent = message;
  fechar.type = "button";
  fechar.className = "toast-fechar";
  fechar.setAttribute("aria-label", "Fechar notificação");
  fechar.textContent = "×";
  fechar.addEventListener("click", () => {
    toast.classList.add("saindo");
    window.setTimeout(() => toast.remove(), 180);
  });
  toast.append(icone, texto, fechar);
  toastContainer.appendChild(toast);

  window.setTimeout(() => {
    if (!toast.parentElement) {
      return;
    }
    toast.classList.add("saindo");
    window.setTimeout(() => toast.remove(), 200);
  }, duration);
}

function closeModal(resultado) {
  if (!modalAtivo) {
    return;
  }
  const { resolve, previousFocus } = modalAtivo;
  const campos = lerCamposModal();
  modalAtivo = null;
  modalRoot.hidden = true;
  modalRoot.setAttribute("aria-hidden", "true");
  modalCampos.hidden = true;
  modalCampos.innerHTML = "";
  modalSecundario.hidden = true;
  if (previousFocus && typeof previousFocus.focus === "function") {
    previousFocus.focus();
  }
  if (resultado && typeof resultado === "object" && resultado.ok) {
    resolve({ ...resultado, fields: campos });
    return;
  }
  resolve(resultado);
}

function showModal({
  title,
  message,
  primaryLabel = "Entendi",
  secondaryLabel = null,
  dismissible = true,
  fields = null,
} = {}) {
  if (!modalRoot || !modalPrimario || !modalTitulo || !modalMensagem) {
    showToast(message || title || "Não foi possível abrir o diálogo.", "warning");
    return Promise.resolve(false);
  }
  if (modalAtivo) {
    closeModal(false);
  }

  return new Promise(resolve => {
    modalAtivo = {
      resolve,
      dismissible: Boolean(dismissible),
      previousFocus: document.activeElement || null,
    };
    modalTitulo.textContent = title || "";
    modalMensagem.textContent = message || "";
    modalPrimario.textContent = primaryLabel;
    if (secondaryLabel) {
      modalSecundario.hidden = false;
      modalSecundario.textContent = secondaryLabel;
    } else {
      modalSecundario.hidden = true;
    }

    modalCampos.innerHTML = "";
    if (fields?.length) {
      modalCampos.hidden = false;
      fields.forEach(campo => {
        const label = document.createElement("label");
        const input = document.createElement("input");
        label.className = "modal-label";
        label.htmlFor = campo.id;
        label.textContent = campo.label;
        input.id = campo.id;
        input.type = campo.type || "text";
        input.value = campo.value || "";
        input.maxLength = campo.maxLength || 254;
        input.autocomplete = campo.autocomplete || "off";
        input.className = "modal-input";
        if (campo.required) {
          input.required = true;
        }
        modalCampos.append(label, input);
      });
    } else {
      modalCampos.hidden = true;
    }

    modalRoot.hidden = false;
    modalRoot.setAttribute("aria-hidden", "false");
    const primeiroCampo = [...modalCampos.children].find(elemento =>
      elemento.classList?.contains?.("modal-input")
    );
    (primeiroCampo || modalPrimario).focus();
  });
}

function showValidationModal(title, message) {
  return showModal({
    title,
    message,
    primaryLabel: "Entendi",
    dismissible: true,
  });
}

function showConfirmationModal(
  title,
  message,
  { confirmLabel = "Confirmar", cancelLabel = "Cancelar", dismissible = false } = {}
) {
  return showModal({
    title,
    message,
    primaryLabel: confirmLabel,
    secondaryLabel: cancelLabel,
    dismissible,
  });
}

function lerCamposModal() {
  const dados = {};
  [...modalCampos.children]
    .filter(elemento => elemento.classList?.contains?.("modal-input") || elemento.tagName === "INPUT")
    .forEach(input => {
      if (input.id) {
        dados[input.id] = input.value;
      }
    });
  return dados;
}

function atualizarStatusImagem(grupo, mensagemTemporaria = "") {
  if (mensagemTemporaria) {
    statusImagem.textContent = mensagemTemporaria;
    statusImagem.title = mensagemTemporaria;
    return;
  }

  const nomeImagem = grupo ? nomesImagensAplicadas.get(grupo.id) : "";
  const status = nomeImagem
    ? `Imagem aplicada: ${nomeImagem}`
    : grupo?.imagemFundo
      ? "Imagem de fundo aplicada"
      : "Nenhuma imagem selecionada";
  statusImagem.textContent = status;
  statusImagem.title = status;
}

function normalizarTexto(valor) {
  return String(valor ?? "")
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ");
}

function emailValido(email) {
  return EMAIL_PATTERN.test(email) && email.length <= 254 && !/[\r\n]/.test(email);
}

function criarIdLocal() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `grupo-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function criarGrupoLocal(nome, listaInicial = []) {
  return {
    id: criarIdLocal(),
    serverId: null,
    adminToken: null,
    nome,
    participantes: listaInicial.map(normalizarTexto),
    emails: {},
    participantIds: {},
    imagemFundo: null,
    drawn: false,
    sorteio: null,
  };
}

function getGrupoSelecionado() {
  return state.grupos.find(grupo => grupo.id === state.grupoSelecionado) || null;
}

function atualizarAvisoDeArmazenamento() {
  if (armazenamentoInvalido) {
    resumoNotificacoes.textContent =
      "Os dados salvos não puderam ser lidos e foram preservados sem sobrescrita. As alterações desta sessão não serão persistidas.";
  }
}

function dadosPersistidos() {
  return {
    grupos: state.grupos.map(grupo => {
      const persistido = {
        id: grupo.id,
        serverId: grupo.serverId || null,
        adminToken: grupo.adminToken || null,
        nome: grupo.nome,
        participantes: grupo.participantes,
        emails: grupo.emails,
        participantIds: grupo.participantIds || {},
        imagemFundo: grupo.imagemFundo || null,
        drawn: Boolean(grupo.drawn),
      };
      if (!grupo.serverId && !grupo.drawn && grupo.sorteio) {
        persistido.sorteio = {
          atribuicoes: grupo.sorteio.atribuicoes,
        };
      }
      return persistido;
    }),
    grupoSelecionado: state.grupoSelecionado,
  };
}

function salvarEstado() {
  if (armazenamentoInvalido) {
    atualizarAvisoDeArmazenamento();
    return false;
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(dadosPersistidos()));
    return true;
  } catch (erro) {
    console.error("Não foi possível salvar os grupos.", erro);
    resumoNotificacoes.textContent =
      "Não foi possível salvar as alterações neste navegador. Verifique o espaço disponível e tente novamente.";
    return false;
  }
}

function sorteioValido(sorteio, nomes) {
  const atribuicoes = sorteio?.atribuicoes;
  if (!Array.isArray(atribuicoes) || atribuicoes.length !== nomes.length) {
    return null;
  }

  const pessoas = new Set(nomes);
  const origens = new Set();
  const destinos = new Set();
  const valido = atribuicoes.every(atribuicao => {
    if (
      !atribuicao ||
      typeof atribuicao.nome !== "string" ||
      typeof atribuicao.sorteado !== "string" ||
      !pessoas.has(atribuicao.nome) ||
      !pessoas.has(atribuicao.sorteado) ||
      atribuicao.nome === atribuicao.sorteado ||
      origens.has(atribuicao.nome) ||
      destinos.has(atribuicao.sorteado)
    ) {
      return false;
    }
    origens.add(atribuicao.nome);
    destinos.add(atribuicao.sorteado);
    return true;
  });

  return valido && origens.size === nomes.length && destinos.size === nomes.length
    ? atribuicoes
    : null;
}

function sincronizarEstadoDoGrupo() {
  const grupo = getGrupoSelecionado();
  if (!grupo) {
    return;
  }
  grupo.participantes = [...participantes];
  grupo.emails = Object.fromEntries(emails);
}

function sincronizarInterfaceComGrupo() {
  const grupo = getGrupoSelecionado();
  if (!grupo) {
    participantes = [];
    emails = new Map();
    return;
  }
  participantes = Array.isArray(grupo.participantes) ? [...grupo.participantes] : [];
  emails = new Map(
    Object.entries(grupo.emails && typeof grupo.emails === "object" ? grupo.emails : {})
  );
}

function validarNomeDoGrupo(nome, idIgnorado = null) {
  const valor = normalizarTexto(nome);
  if (!valor) {
    return { valido: false, mensagem: "Informe um nome para o grupo." };
  }
  const nomeNormalizado = valor.toLocaleLowerCase();
  const duplicado = state.grupos.some(grupo => {
    return (
      grupo.id !== idIgnorado &&
      normalizarTexto(grupo.nome).toLocaleLowerCase() === nomeNormalizado
    );
  });
  if (duplicado) {
    return { valido: false, mensagem: "Já existe um grupo com esse nome. Escolha outro." };
  }
  return { valido: true, mensagem: "" };
}

function emailsProntos() {
  return (
    participantes.length >= 2 &&
    participantes.every(nome => emailValido(emails.get(nome) || "")) &&
    new Set(participantes.map(nome => (emails.get(nome) || "").toLocaleLowerCase())).size ===
      participantes.length
  );
}

function pararAcompanhamento() {
  acompanhamento += 1;
  window.clearTimeout(pollTimer);
  pollTimer = null;
}

function baseDaApi() {
  return String(window.AMIGO_SECRETO_API_BASE || "").replace(/\/+$/, "");
}

function resolverUrlDaApi(urlPath) {
  if (!String(urlPath || "").startsWith("/")) {
    const falha = new Error("Caminho de API inválido.");
    falha.status = 0;
    throw falha;
  }
  const base = baseDaApi();
  const protocol = window.location && window.location.protocol ? window.location.protocol : "";
  const host = window.location && window.location.hostname ? window.location.hostname : "";
  if (host === "victortw4.github.io" && !base) {
    const falha = new Error(
      "A API não está configurada para o site publicado. Defina a URL HTTPS em config.js."
    );
    falha.status = 0;
    throw falha;
  }
  if (protocol === "https:" && base.startsWith("http://")) {
    const falha = new Error("A API precisa ser acessada por HTTPS.");
    falha.status = 0;
    throw falha;
  }
  return base ? `${base}${urlPath}` : urlPath;
}

async function api(urlPath, { method = "GET", token, body } = {}) {
  const destino = resolverUrlDaApi(urlPath);
  let response;
  try {
    response = await fetch(destino, {
      method,
      credentials: "omit",
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (erro) {
    console.error("Falha de rede.", erro);
    const falha = new Error("Não foi possível conectar ao servidor.");
    falha.status = 0;
    throw falha;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    let detalhe = data.error || "";
    if (!detalhe) {
      if (response.status === 404) {
        detalhe =
          "Recurso não encontrado no servidor. Reinicie o servidor Node.js (`npm start`) e tente novamente.";
      } else if (response.status === 401) {
        detalhe = "Acesso não autorizado.";
      } else if (response.status === 405) {
        detalhe =
          "Método HTTP não permitido para este endereço. Abra o Amigo Secreto pelo servidor Node (`npm start`), não por Live Server nem arquivo estático.";
      } else if (response.status === 409) {
        detalhe = "A operação não pode ser concluída no estado atual do grupo.";
      } else {
        detalhe = `A operação falhou (HTTP ${response.status}).`;
      }
    } else if (response.status === 405) {
      detalhe = `${detalhe} Confirme que a página foi aberta em http://localhost:3000 via npm start.`;
    }
    const falha = new Error(detalhe);
    falha.status = response.status;
    falha.path = urlPath;
    falha.method = method;
    throw falha;
  }
  return data;
}

async function verificarDisponibilidadeDoBackend() {
  try {
    const saude = await api("/api/health");
    if (!saude || saude.ok !== true) {
      const falha = new Error("O servidor da API não está disponível.");
      falha.status = 0;
      throw falha;
    }
  } catch (erro) {
    if (armazenamentoInvalido) {
      return;
    }
    resumoNotificacoes.textContent = erro.message || "Não foi possível conectar ao servidor.";
  }
}

function aplicarGrupoRemoto(grupo, remoto) {
  grupo.nome = remoto.name;
  grupo.drawn = Boolean(remoto.drawn);
  grupo.participantes = remoto.participants.map(person => person.name);
  grupo.emails = Object.fromEntries(remoto.participants.map(person => [person.name, person.email]));
  grupo.participantIds = Object.fromEntries(
    remoto.participants.map(person => [person.name, person.id])
  );
  if (grupo.drawn) {
    grupo.sorteio = null;
  }
}

function grupoApartirDoServidor(criado, imagemFundo = null) {
  const grupo = criarGrupoLocal(criado.name);
  grupo.id = criado.id;
  grupo.serverId = criado.id;
  grupo.adminToken = criado.token || null;
  grupo.imagemFundo = imagemFundo;
  aplicarGrupoRemoto(grupo, criado);
  return grupo;
}

function resetarFormularioGrupo() {
  const formGrupo = document.getElementById("formGrupo");
  const nomeGrupo = document.getElementById("nomeGrupo");
  const erroGrupo = document.getElementById("erroGrupo");
  const salvarGrupoButton = document.getElementById("salvarGrupo");
  const cancelarGrupoButton = document.getElementById("cancelarGrupo");
  formGrupo.reset();
  erroGrupo.textContent = "";
  grupoEmEdicaoId = null;
  salvarGrupoButton.textContent = "Criar grupo";
  cancelarGrupoButton.hidden = true;
  nomeGrupo.focus();
}

function renderizarListaGrupos() {
  const listaGrupos = document.getElementById("listaGrupos");
  listaGrupos.innerHTML = "";

  if (!state.grupos.length) {
    const item = document.createElement("li");
    item.textContent = "Nenhum grupo cadastrado.";
    listaGrupos.appendChild(item);
    return;
  }

  state.grupos.forEach(grupo => {
    const item = document.createElement("li");
    item.className = `grupo-item${grupo.id === state.grupoSelecionado ? " ativo" : ""}`;

    const botaoSelecao = document.createElement("button");
    botaoSelecao.type = "button";
    botaoSelecao.className = "grupo-selecao";
    botaoSelecao.textContent = grupo.nome;
    botaoSelecao.dataset.id = grupo.id;
    botaoSelecao.dataset.acao = "selecionar";
    botaoSelecao.disabled = acaoEmAndamento;

    const botaoEditar = document.createElement("button");
    botaoEditar.type = "button";
    botaoEditar.className = "botao-editar";
    botaoEditar.textContent = "✎";
    botaoEditar.title = `Editar ${grupo.nome}`;
    botaoEditar.dataset.id = grupo.id;
    botaoEditar.dataset.acao = "editar";
    botaoEditar.disabled = acaoEmAndamento;

    const botaoExcluir = document.createElement("button");
    botaoExcluir.type = "button";
    botaoExcluir.className = "botao-excluir";
    botaoExcluir.textContent = "✕";
    botaoExcluir.title = `Excluir ${grupo.nome}`;
    botaoExcluir.dataset.id = grupo.id;
    botaoExcluir.dataset.acao = "excluir";
    botaoExcluir.disabled = acaoEmAndamento;

    item.append(botaoSelecao, botaoEditar, botaoExcluir);
    listaGrupos.appendChild(item);
  });
}

function renderizarImagemDeFundo() {
  const grupo = getGrupoSelecionado();
  const imagem = grupo?.imagemFundo || "";
  if (!imagem) {
    document.body.style.backgroundImage = "none";
    document.body.classList.remove("com-imagem");
    return;
  }
  document.body.style.backgroundImage = `url("${imagem}")`;
  document.body.classList.add("com-imagem");
}

function iniciaisDoNome(nome) {
  const partes = String(nome).trim().split(/\s+/).filter(Boolean);
  if (!partes.length) {
    return "?";
  }
  const primeira = Array.from(partes[0])[0] || "";
  const ultima = partes.length > 1 ? Array.from(partes.at(-1))[0] || "" : "";
  return `${primeira}${ultima}`.toLocaleUpperCase("pt-BR");
}

function renderizarParticipantes() {
  lista.innerHTML = "";
  participantes.forEach((nome, indice) => {
    const item = document.createElement("li");
    const avatar = document.createElement("span");
    const info = document.createElement("div");
    const nomeTexto = document.createElement("span");
    const emailTexto = document.createElement("span");
    const emailLabel = document.createElement("label");
    const emailInputParticipante = document.createElement("input");
    const acoes = document.createElement("div");
    const botaoEditar = document.createElement("button");
    const botaoRemover = document.createElement("button");
    const email = emails.get(nome) || "";

    item.className = "participante-item";
    avatar.className = "avatar-participante";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = iniciaisDoNome(nome);
    info.className = "participante-info";
    nomeTexto.className = "nome-participante";
    nomeTexto.textContent = nome;
    nomeTexto.title = nome;
    emailTexto.className = "email-participante-texto";
    emailTexto.textContent = email || "Sem e-mail";
    emailTexto.title = email || "Sem e-mail";
    emailLabel.className = "email-participante visualmente-oculto";
    emailLabel.htmlFor = `emailParticipante-${indice}`;
    emailLabel.textContent = "E-mail";
    emailInputParticipante.type = "email";
    emailInputParticipante.id = `emailParticipante-${indice}`;
    emailInputParticipante.maxLength = 254;
    emailInputParticipante.required = true;
    emailInputParticipante.className = "email-participante-input";
    emailInputParticipante.value = email;
    emailInputParticipante.title = email;
    emailInputParticipante.placeholder = "E-mail";
    emailInputParticipante.setAttribute("aria-label", `E-mail de ${nome}`);
    emailInputParticipante.dataset.index = String(indice);
    emailInputParticipante.tabIndex = -1;
    acoes.className = "acoes-participante";
    botaoEditar.type = "button";
    botaoEditar.className = "editar-participante";
    botaoEditar.textContent = "Editar";
    botaoEditar.setAttribute("aria-label", `Editar ${nome}`);
    botaoEditar.dataset.index = String(indice);
    botaoRemover.type = "button";
    botaoRemover.className = "remover-participante";
    botaoRemover.textContent = "Excluir";
    botaoRemover.setAttribute("aria-label", `Excluir ${nome}`);
    botaoRemover.dataset.index = String(indice);
    info.append(nomeTexto, emailTexto);
    acoes.append(botaoEditar, botaoRemover);
    item.append(avatar, info, emailLabel, emailInputParticipante, acoes);
    lista.appendChild(item);
  });

  const quantidade = participantes.length;
  contador.textContent =
    quantidade === 0
      ? "0 cadastrados"
      : `${quantidade} cadastrado${quantidade === 1 ? "" : "s"}`;
}

function renderizarPainel(resumo) {
  const grupo = getGrupoSelecionado();
  const painelFalhas = document.getElementById("painelFalhas");
  const linhaFalhas = document.getElementById("linhaFalhas");
  const tituloFalhas = document.getElementById("tituloFalhas");
  painelEnvio.hidden = !grupo?.drawn;
  if (!grupo?.drawn) {
    listaFalhas.innerHTML = "";
    if (painelFalhas) {
      painelFalhas.hidden = true;
    }
    return;
  }

  const pendentes = resumo ? resumo.pending + resumo.sending : null;
  const falhas = resumo?.failures || [];
  document.getElementById("totalParticipantes").textContent = String(
    resumo ? resumo.participantCount : participantes.length
  );
  document.getElementById("totalEnviados").textContent = resumo ? String(resumo.sent) : "…";
  document.getElementById("totalPendentes").textContent =
    pendentes === null ? "…" : String(pendentes);
  document.getElementById("totalFalhas").textContent = resumo ? String(resumo.failed) : "…";
  document.getElementById("totalIncertos").textContent = resumo ? String(resumo.uncertain) : "…";
  document.getElementById("linhaIncertos").hidden = !resumo || resumo.uncertain === 0;
  if (linhaFalhas) {
    linhaFalhas.classList.toggle("linha-com-falha", Boolean(resumo?.failed));
    linhaFalhas.classList.toggle("metrica-destaque", Boolean(resumo?.failed));
  }
  document.getElementById("statusProcessamento").textContent = resumo
    ? textoProcessamento(resumo)
    : "Consultando o andamento no servidor.";

  listaFalhas.innerHTML = "";
  falhas.forEach(falha => {
    const item = document.createElement("li");
    const cabecalho = document.createElement("div");
    const nome = document.createElement("strong");
    const email = document.createElement("span");
    const detalhe = document.createElement("small");
    const botao = document.createElement("button");
    item.className =
      falha.status === "uncertain" ? "falha-item falha-incerta" : "falha-item falha-erro";
    cabecalho.className = "falha-cabecalho";
    nome.className = "falha-nome";
    email.className = "falha-email";
    nome.textContent = falha.name || "Participante";
    email.textContent = falha.email || "E-mail não informado";
    detalhe.textContent =
      falha.status === "uncertain"
        ? "Resultado incerto. Reenviar pode duplicar a mensagem."
        : falha.lastError || "Falha no envio.";
    botao.type = "button";
    botao.className = "botao-reenviar";
    botao.textContent = falha.status === "uncertain" ? "Reenviar mesmo assim" : "Reenviar";
    botao.dataset.participantId = falha.participantId;
    botao.dataset.status = falha.status;
    cabecalho.append(nome, email);
    item.append(cabecalho, detalhe, botao);
    listaFalhas.appendChild(item);
  });

  if (painelFalhas) {
    const quantidade = falhas.length;
    painelFalhas.hidden = quantidade === 0;
    if (tituloFalhas) {
      const soIncertos = quantidade > 0 && falhas.every(item => item.status === "uncertain");
      tituloFalhas.textContent = soIncertos
        ? quantidade === 1
          ? "1 e-mail com resultado incerto"
          : `${quantidade} e-mails com resultado incerto`
        : quantidade === 1
          ? "1 e-mail falhou"
          : `${quantidade} e-mails falharam`;
    }
  }
}

function textoProcessamento(resumo) {
  if (resumo.status === "completed") {
    return "Todos os e-mails foram enviados.";
  }
  if (resumo.status === "sending" || resumo.status === "queued") {
    return "O servidor está enviando os e-mails.";
  }
  const falhas = resumo.failures || [];
  if (resumo.failed > 0) {
    const emails = falhas
      .filter(item => item.status === "failed")
      .map(item => item.email)
      .filter(Boolean);
    if (emails.length === 1) {
      return `Falha no envio para ${emails[0]}. Veja os detalhes abaixo para reenviar.`;
    }
    if (emails.length > 1) {
      return `${emails.length} e-mails falharam (${emails.join(", ")}). Veja os detalhes abaixo.`;
    }
    return "Alguns e-mails falharam e podem ser reenviados. Veja a lista abaixo.";
  }
  if (resumo.uncertain > 0) {
    return "Há envios com resultado incerto. Eles não serão repetidos automaticamente.";
  }
  return "Processamento concluído.";
}

function limparEstadoDasCartas() {
  cartasEstado = new Map();
  ordemVisualCartas = [];
  revelacaoEmAndamento = null;
  palcoCartas.classList.remove("revelacao-completa");
}

function sincronizarOrdemVisual(cards) {
  const idsValidos = new Set(cards.map(card => card.participantId));
  ordemVisualCartas = ordemVisualCartas.filter(id => idsValidos.has(id));
  cards.forEach(card => {
    if (!ordemVisualCartas.includes(card.participantId)) {
      ordemVisualCartas.push(card.participantId);
    }
  });
}

function ordenarCardsParaExibicao(cards) {
  if (!cards.length) {
    return cards;
  }
  sincronizarOrdemVisual(cards);
  const porId = new Map(cards.map(card => [card.participantId, card]));
  return ordemVisualCartas.map(id => porId.get(id)).filter(Boolean);
}

function sincronizarCartasLocais(grupo) {
  if (!grupo) {
    limparEstadoDasCartas();
    return [];
  }

  const cartasServidor = [...cartasEstado.values()].filter(
    card => card?.participantId && !String(card.participantId).startsWith("local-")
  );
  if (grupo.drawn && cartasServidor.length === participantes.length) {
    const porNome = new Map(cartasServidor.map(card => [card.name, card]));
    const base = participantes.map(nome => {
      const card = porNome.get(nome);
      if (!card) {
        return null;
      }
      return {
        participantId: card.participantId,
        name: card.name,
        revealed: Boolean(card.revealed),
        recipientName: card.recipientName,
      };
    });
    if (base.every(Boolean)) {
      const ordenadas = ordenarCardsParaExibicao(base);
      cartasEstado = new Map(ordenadas.map(card => [card.participantId, card]));
      return ordenadas;
    }
  }

  const cards = participantes.map((nome, index) => {
    const participantId =
      grupo.participantIds?.[nome] || `local-${grupo.id}-${index}-${nome}`;
    const existente =
      cartasEstado.get(participantId) ||
      [...cartasEstado.values()].find(card => card.name === nome);
    return {
      participantId: existente?.participantId || participantId,
      name: nome,
      revealed: Boolean(existente?.revealed),
      recipientName: existente?.recipientName,
    };
  });
  const ordenadas = ordenarCardsParaExibicao(cards);
  cartasEstado = new Map(ordenadas.map(card => [card.participantId, card]));
  return ordenadas;
}

function definirEstadoExperiencia(estado) {
  const painel = document.getElementById("experiencia");
  if (painel) {
    painel.dataset.estado = estado;
  }
}

function atualizarProgressoRevelacao() {
  const cards = [...cartasEstado.values()];
  const painel = document.getElementById("experiencia");
  if (!cards.length) {
    progressoRevelacao.textContent = "";
    if (painel?.dataset.estado === "revelando" || painel?.dataset.estado === "completo") {
      definirEstadoExperiencia("sorteado");
    }
    return;
  }
  const reveladas = cards.filter(card => card.revealed && card.recipientName).length;
  progressoRevelacao.textContent =
    reveladas === cards.length
      ? "Todas as cartas foram reveladas"
      : `${reveladas} de ${cards.length} cartas reveladas`;
  if (reveladas === cards.length) {
    definirEstadoExperiencia("completo");
    palcoCartas.classList.add("revelacao-completa");
  } else if (reveladas > 0) {
    definirEstadoExperiencia("revelando");
    palcoCartas.classList.remove("revelacao-completa");
  } else {
    palcoCartas.classList.remove("revelacao-completa");
  }
}

function criarElementoCarta(card, { interativa }) {
  // Use a div instead of <button>: browsers shrink-wrap complex button content,
  // which collapsed participant names to a single-character column.
  const carta = document.createElement("div");
  carta.className = "carta-participante";
  carta.dataset.participantId = card.participantId;
  carta.setAttribute("role", interativa ? "button" : "listitem");
  const aberta = Boolean(card.revealed && card.recipientName);
  if (aberta) {
    carta.classList.add("revelada");
  }
  if (interativa) {
    carta.classList.add("interativa");
    carta.tabIndex = 0;
    carta.setAttribute(
      "aria-label",
      aberta
        ? `${card.name}: amigo secreto revelado. Pressione Enter para ver novamente.`
        : `Abrir carta de ${card.name}`
    );
  } else {
    carta.setAttribute("aria-disabled", "true");
    carta.setAttribute("aria-label", `Participante ${card.name}`);
  }

  const destinatario = card.recipientName
    ? escapeHtml(card.recipientName)
    : '<span class="carta-aguardando">…</span>';

  carta.innerHTML = `
    <div class="carta-inner">
      <div class="carta-face carta-frente">
        <div class="carta-avatar" aria-hidden="true">${escapeHtml(iniciaisDoNome(card.name))}</div>
        <div class="carta-nome">${escapeHtml(card.name)}</div>
        ${ICONE_PRESENTE}
        <div class="carta-dica">${interativa ? "Clique para revelar" : "Aguardando sorteio"}</div>
      </div>
      <div class="carta-face carta-verso">
        <div class="carta-rotulo">Meu amigo secreto é...</div>
        <div class="carta-destinatario">${destinatario}</div>
        <div class="carta-dica">${escapeHtml(card.name)}</div>
      </div>
    </div>
  `;
  return carta;
}

function escapeHtml(valor) {
  return String(valor)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function calcularLayoutCartas(quantidade, larguraUtil, alturaUtil) {
  if (quantidade <= 0 || larguraUtil <= 0 || alturaUtil <= 0) {
    return { cols: 1, width: 160, height: 227, gap: 12, rows: 1 };
  }

  const minWidth = 96;
  const maxWidth = 260;
  const ratio = 1.42;
  const gaps = [8, 10, 12, 14, 16, 18, 22];
  let melhor = null;

  for (let cols = quantidade; cols >= 1; cols -= 1) {
    const rows = Math.ceil(quantidade / cols);
    for (const gap of gaps) {
      const widthBruto = Math.floor((larguraUtil - gap * (cols - 1)) / cols);
      if (widthBruto < minWidth) {
        continue;
      }
      const width = Math.min(maxWidth, widthBruto);
      const height = Math.floor(width * ratio);
      const totalWidth = cols * width + gap * (cols - 1);
      const totalHeight = rows * height + gap * (rows - 1);
      if (totalWidth > larguraUtil + 0.5 || totalHeight > alturaUtil + 0.5) {
        continue;
      }
      // Prefer fewer rows (horizontal fill), then larger cards.
      const score = width * 10 - rows * 100000 + cols;
      if (!melhor || score > melhor.score) {
        melhor = { cols, width, height, gap, rows, score };
      }
    }
  }

  if (melhor) {
    return melhor;
  }

  const cols = Math.min(quantidade, Math.max(1, Math.floor(larguraUtil / minWidth)));
  const rows = Math.ceil(quantidade / cols);
  const gap = 8;
  let width = Math.max(72, Math.floor((larguraUtil - gap * (cols - 1)) / cols));
  let height = Math.floor(width * ratio);
  const maxHeight = Math.max(96, Math.floor((alturaUtil - gap * (rows - 1)) / rows));
  if (height > maxHeight) {
    height = maxHeight;
    width = Math.max(72, Math.floor(height / ratio));
  }
  return { cols, width, height, gap, rows };
}

function aplicarLayoutCartas() {
  const quantidade = Number(gradeCartas.dataset.count) || 0;
  if (!quantidade || palcoCartas.classList.contains("vazio")) {
    return;
  }
  const rect =
    typeof palcoCartas.getBoundingClientRect === "function"
      ? palcoCartas.getBoundingClientRect()
      : { width: 640, height: 420 };
  let padX = 0;
  let padY = 0;
  if (typeof window.getComputedStyle === "function") {
    const estilo = window.getComputedStyle(palcoCartas);
    padX =
      (Number.parseFloat(estilo.paddingLeft) || 0) + (Number.parseFloat(estilo.paddingRight) || 0);
    padY =
      (Number.parseFloat(estilo.paddingTop) || 0) + (Number.parseFloat(estilo.paddingBottom) || 0);
  }
  const larguraUtil = Math.max(0, (rect.width || 640) - padX);
  const alturaUtil = Math.max(0, (rect.height || 420) - padY);
  const layout = calcularLayoutCartas(quantidade, larguraUtil, alturaUtil);
  const aplicarVariavel = (nome, valor) => {
    if (typeof gradeCartas.style?.setProperty === "function") {
      gradeCartas.style.setProperty(nome, valor);
      return;
    }
    gradeCartas.style[nome] = valor;
  };
  aplicarVariavel("--card-count", String(layout.cols));
  aplicarVariavel("--card-width", `${layout.width}px`);
  aplicarVariavel("--card-height", `${layout.height}px`);
  aplicarVariavel("--card-gap", `${layout.gap}px`);
  gradeCartas.dataset.rows = String(layout.rows);
}

function renderizarCartas(grupo, { animarEntrada = false } = {}) {
  const cards = sincronizarCartasLocais(grupo);
  const quantidade = cards.length;
  const interativa = Boolean(grupo?.drawn && grupo.serverId);
  gradeCartas.innerHTML = "";
  gradeCartas.dataset.count = String(quantidade);
  palcoCartas.classList.toggle("vazio", quantidade === 0);

  cards.forEach((card, index) => {
    const elemento = criarElementoCarta(card, { interativa });
    elemento.dataset.index = String(index);
    gradeCartas.appendChild(elemento);
  });

  aplicarLayoutCartas();
  atualizarProgressoRevelacao();

  if (cartasEmbaralhando) {
    statusCartas.textContent = "Embaralhando…";
    definirEstadoExperiencia("embaralhando");
  } else if (!grupo) {
    statusCartas.textContent = "Selecione um grupo";
    definirEstadoExperiencia("aguardando");
  } else if (grupo.drawn) {
    statusCartas.textContent = "Pronto para revelar";
    if (document.getElementById("experiencia")?.dataset.estado !== "completo") {
      definirEstadoExperiencia("sorteado");
    }
  } else if (quantidade < 2) {
    statusCartas.textContent = "Aguardando participantes";
    definirEstadoExperiencia("aguardando");
  } else if (!emailsProntos()) {
    statusCartas.textContent = "E-mails pendentes";
    definirEstadoExperiencia("aguardando");
  } else {
    statusCartas.textContent = "Pronto para sortear";
    definirEstadoExperiencia("pronto");
  }

  if (animarEntrada && quantidade && !prefersReducedMotion()) {
    gradeCartas.querySelectorAll(".carta-participante").forEach((carta, indice) => {
      carta.classList.add("carta-entrada");
      carta.style.setProperty("--entrada-delay", `${indice * 55}ms`);
    });
  }
}

async function carregarPainelDeRevelacao(grupo, { restaurar = true } = {}) {
  if (!grupo?.drawn || !grupo.serverId || !grupo.adminToken) {
    if (!grupo?.drawn) {
      limparEstadoDasCartas();
    }
    renderizarCartas(grupo);
    return null;
  }
  const board = await api(`/api/groups/${grupo.serverId}/reveal`, {
    method: "GET",
    token: grupo.adminToken,
  });
  const conhecidos = new Map(cartasEstado);
  cartasEstado = new Map(
    board.cards.map(card => {
      const anterior = conhecidos.get(card.participantId);
      return [
        card.participantId,
        {
          participantId: card.participantId,
          name: card.name,
          revealed: Boolean(card.revealed),
          recipientName:
            card.revealed && anterior?.recipientName ? anterior.recipientName : undefined,
        },
      ];
    })
  );
  grupo.participantIds = {
    ...(grupo.participantIds || {}),
    ...Object.fromEntries(board.cards.map(card => [card.name, card.participantId])),
  };
  renderizarCartas(grupo);
  if (restaurar) {
    const pendentes = board.cards.filter(card => card.revealed);
    for (const card of pendentes) {
      const local = cartasEstado.get(card.participantId);
      if (local?.recipientName) {
        continue;
      }
      try {
        await revelarCarta(card.participantId, { silencioso: true });
      } catch (erro) {
        console.error("Não foi possível restaurar a carta revelada.", erro);
      }
    }
  }
  return board;
}

function encontrarBotaoCarta(participantId) {
  const seguro =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(participantId)
      : String(participantId).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return (
    gradeCartas.querySelector(`[data-participant-id="${seguro}"]`) ||
    [...gradeCartas.querySelectorAll(".carta-participante")].find(
      carta => carta.dataset.participantId === participantId
    ) ||
    null
  );
}

function atualizarCartaNoDom(participantId) {
  const card = cartasEstado.get(participantId);
  const botao = encontrarBotaoCarta(participantId);
  if (!card || !botao) {
    return;
  }
  const destinatario = botao.querySelector(".carta-destinatario");
  if (destinatario && card.recipientName) {
    destinatario.textContent = card.recipientName;
  }
  if (card.revealed && card.recipientName) {
    botao.classList.add("revelada");
    botao.setAttribute(
      "aria-label",
      `${card.name}: amigo secreto revelado. Pressione Enter para ver novamente.`
    );
  }
  atualizarProgressoRevelacao();
}

async function revelarCarta(participantId, { silencioso = false } = {}) {
  const grupo = getGrupoSelecionado();
  if (!grupo?.serverId || !grupo.adminToken || !grupo.drawn) {
    return;
  }
  if (revelacaoEmAndamento === participantId) {
    return;
  }
  if (!participantId || String(participantId).startsWith("local-")) {
    const falha = new Error(
      "Não foi possível identificar o participante no servidor. Atualize o grupo e tente novamente."
    );
    if (!silencioso) {
      throw falha;
    }
    console.error(falha);
    return;
  }

  const card = cartasEstado.get(participantId);
  if (card?.revealed && card.recipientName) {
    const botao = encontrarBotaoCarta(participantId);
    botao?.classList.add("revelada");
    return;
  }

  revelacaoEmAndamento = participantId;
  try {
    const resultado = await api(
      `/api/groups/${grupo.serverId}/participants/${encodeURIComponent(participantId)}/reveal`,
      {
        method: "POST",
        token: grupo.adminToken,
      }
    );
    cartasEstado.set(participantId, {
      participantId: resultado.participantId,
      name: resultado.name,
      revealed: true,
      recipientName: resultado.recipientName,
    });
    const botao = encontrarBotaoCarta(participantId);
    if (botao) {
      botao.classList.add("revelando");
      atualizarCartaNoDom(participantId);
      window.setTimeout(() => {
        botao.classList.remove("revelando");
        botao.classList.add("revelada");
      }, prefersReducedMotion() ? 0 : 720);
    } else {
      renderizarCartas(grupo);
    }
    if (!silencioso) {
      showToast(`${resultado.name} revelou o amigo secreto!`, "success");
    }
  } finally {
    if (revelacaoEmAndamento === participantId) {
      revelacaoEmAndamento = null;
    }
  }
}

function esperarFrame() {
  return new Promise(resolve => {
    window.requestAnimationFrame(() => resolve());
  });
}

/** Time delay driven by rAF so test harnesses that only flush frames still progress. */
function esperarTempo(ms) {
  const alvo = Math.max(0, ms);
  return new Promise(resolve => {
    let inicio = null;
    function tick(agora) {
      if (inicio === null) {
        inicio = agora;
      }
      if (agora - inicio >= alvo) {
        resolve();
        return;
      }
      window.requestAnimationFrame(tick);
    }
    window.requestAnimationFrame(tick);
  });
}

function embaralharIds(ids) {
  const proxima = [...ids];
  for (let i = proxima.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const atual = proxima[i];
    proxima[i] = proxima[j];
    proxima[j] = atual;
  }
  return proxima;
}

function gerarPermutacaoVisual(atual) {
  if (atual.length < 2) {
    return [...atual];
  }
  let tentativa = embaralharIds(atual);
  let guard = 0;
  while (guard < 16 && tentativa.every((id, index) => id === atual[index])) {
    tentativa = embaralharIds(atual);
    guard += 1;
  }
  if (tentativa.every((id, index) => id === atual[index])) {
    tentativa = [...atual];
    const troca = tentativa[0];
    tentativa[0] = tentativa[1];
    tentativa[1] = troca;
  }
  return tentativa;
}

function dimensaoCartasPorQuantidade(quantidade) {
  if (quantidade <= 2) {
    return { width: 250, height: 350, gap: 28 };
  }
  if (quantidade <= 3) {
    return { width: 230, height: 330, gap: 22 };
  }
  if (quantidade <= 6) {
    return { width: 210, height: 300, gap: 18 };
  }
  if (quantidade <= 9) {
    return { width: 190, height: 280, gap: 16 };
  }
  if (quantidade <= 12) {
    return { width: 176, height: 260, gap: 14 };
  }
  return { width: 164, height: 244, gap: 12 };
}

function calcularSlotsGrade(quantidade, areaLargura, areaAltura, cartaW, cartaH, gap) {
  const colunas = Math.max(
    1,
    Math.min(quantidade, Math.floor((areaLargura + gap) / (cartaW + gap)) || 1)
  );
  const linhas = Math.ceil(quantidade / colunas);
  const gradeW = colunas * cartaW + Math.max(0, colunas - 1) * gap;
  const gradeH = linhas * cartaH + Math.max(0, linhas - 1) * gap;
  const origemX = Math.max(8, (areaLargura - gradeW) / 2);
  const origemY = Math.max(8, (areaAltura - gradeH) / 2);
  const slots = [];
  for (let indice = 0; indice < quantidade; indice += 1) {
    const coluna = indice % colunas;
    const linha = Math.floor(indice / colunas);
    slots.push({
      x: origemX + coluna * (cartaW + gap),
      y: origemY + linha * (cartaH + gap),
      coluna,
      linha,
      indice,
    });
  }
  return { slots, colunas, linhas };
}

function calcularPosicoesMosaico(quantidade, areaLargura, areaAltura, cartaW, cartaH) {
  const centroX = areaLargura / 2 - cartaW / 2;
  const centroY = areaAltura / 2 - cartaH / 2;
  const margemX = Math.max(6, cartaW * 0.08);
  const margemY = Math.max(6, cartaH * 0.06);
  const posicoes = [];
  for (let i = 0; i < quantidade; i += 1) {
    const angulo = (i / Math.max(1, quantidade)) * Math.PI * 2 * 1.37 + i * 0.55;
    const raioX = (areaLargura - cartaW) * (0.3 + (i % 3) * 0.07);
    const raioY = (areaAltura - cartaH) * (0.24 + (i % 2) * 0.09);
    let x = centroX + Math.cos(angulo) * raioX;
    let y = centroY + Math.sin(angulo * 1.12) * raioY;
    x = Math.min(areaLargura - cartaW - margemX, Math.max(margemX, x));
    y = Math.min(areaAltura - cartaH - margemY, Math.max(margemY, y));
    posicoes.push({
      x,
      y,
      rot: ((i % 2) * 2 - 1) * (8 + (i % 4) * 3),
      scale: 0.9 + (i % 3) * 0.05,
      z: 24 + (i % 7) * 4,
      depth: i % 2 === 0 ? "front" : "back",
      blur: quantidade >= 6,
    });
  }
  return posicoes;
}

function paresPorPasso(quantidade, colunas, modo) {
  const usados = new Set();
  const pares = [];
  const tentar = (a, b) => {
    if (a < 0 || b < 0 || a >= quantidade || b >= quantidade || a === b) {
      return;
    }
    if (usados.has(a) || usados.has(b)) {
      return;
    }
    usados.add(a);
    usados.add(b);
    pares.push([a, b]);
  };

  if (modo === "vertical") {
    for (let i = 0; i < quantidade; i += 1) {
      tentar(i, i + colunas);
    }
  } else if (modo === "horizontal") {
    for (let i = 0; i < quantidade; i += 1) {
      if (Math.floor(i / colunas) === Math.floor((i + 1) / colunas)) {
        tentar(i, i + 1);
      }
    }
  } else if (modo === "diagonal") {
    for (let i = 0; i < quantidade; i += 1) {
      tentar(i, i + colunas + 1);
      tentar(i, i + colunas - 1);
    }
  }

  if (!pares.length && quantidade >= 2) {
    for (let i = 0; i + 1 < quantidade; i += 2) {
      tentar(i, i + 1);
    }
  }
  if (!pares.length && quantidade >= 2) {
    tentar(0, 1);
  }
  return pares;
}

function limparEstilosEmbaralhamento(cartas) {
  cartas.forEach(carta => {
    carta.classList.remove(
      "embaralhando-item",
      "embaralhando-frente",
      "embaralhando-fundo",
      "embaralhando-rapido",
      "embaralhando-rastro"
    );
    carta.style.transition = "";
    carta.style.transform = "";
    carta.style.zIndex = "";
    carta.style.position = "";
    carta.style.left = "";
    carta.style.top = "";
    carta.style.width = "";
    carta.style.height = "";
    carta.style.margin = "";
    carta.style.filter = "";
    carta.style.boxShadow = "";
    carta.style.opacity = "";
  });
  gradeCartas.style.height = "";
  gradeCartas.style.minHeight = "";
  gradeCartas.style.position = "";
}

function estadoBase(x, y, extras = {}) {
  return {
    x,
    y,
    rot: 0,
    scale: 1,
    z: 20,
    depth: "mid",
    blur: false,
    ...extras,
  };
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function interpolar(a, b, t) {
  return a + (b - a) * t;
}

function bezierQuadratica(p0, p1, p2, t) {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
}

/**
 * Continuous rAF motion with easeInOutCubic and optional curved paths.
 * Visual order only — never touches server assignments, SQLite, or e-mail.
 */
async function animarEstadosEmbaralhamento(porId, deMapa, paraMapa, duracaoMs, { curvas = null } = {}) {
  const ids = [...paraMapa.keys()];
  const duracao = Math.max(80, duracaoMs);

  ids.forEach(id => {
    const carta = porId.get(id);
    if (!carta) {
      return;
    }
    carta.classList.add("embaralhando-item", "embaralhando-rastro");
    carta.style.transition = "none";
  });

  await esperarFrame();

  await new Promise(resolve => {
    let inicio = null;
    function quadro(agora) {
      if (inicio === null) {
        inicio = agora;
      }
      const bruto = Math.min(1, (agora - inicio) / duracao);
      const t = easeInOutCubic(bruto);

      ids.forEach(id => {
        const carta = porId.get(id);
        const de = deMapa.get(id) || estadoBase(0, 0);
        const para = paraMapa.get(id) || de;
        if (!carta) {
          return;
        }
        const curva = curvas?.get(id);
        const x = curva
          ? bezierQuadratica(de.x, curva.x, para.x, t)
          : interpolar(de.x, para.x, t);
        const y = curva
          ? bezierQuadratica(de.y, curva.y, para.y, t)
          : interpolar(de.y, para.y, t);
        const rot = interpolar(de.rot || 0, para.rot || 0, t);
        const scale = interpolar(de.scale ?? 1, para.scale ?? 1, t);
        const cruzando = Boolean(curva) && t > 0.28 && t < 0.72;
        const depth = t < 0.5 ? de.depth || "mid" : para.depth || "mid";
        const z = Math.round(interpolar(de.z || 20, para.z || 20, t));
        carta.classList.toggle(
          "embaralhando-frente",
          depth === "front" || (cruzando && (para.depth === "front" || de.depth === "front") && t < 0.55)
        );
        carta.classList.toggle("embaralhando-fundo", depth === "back");
        carta.classList.toggle("embaralhando-rapido", Boolean(para.blur) && t > 0.15 && t < 0.85);
        carta.style.zIndex = String(z);
        carta.style.transform = `translate(${x}px, ${y}px) rotate(${rot}deg) scale(${scale})`;
      });

      if (bruto < 1) {
        window.requestAnimationFrame(quadro);
        return;
      }
      ids.forEach(id => {
        const carta = porId.get(id);
        const para = paraMapa.get(id);
        if (!carta || !para) {
          return;
        }
        carta.classList.toggle("embaralhando-frente", para.depth === "front");
        carta.classList.toggle("embaralhando-fundo", para.depth === "back");
        carta.classList.remove("embaralhando-rapido");
        carta.style.zIndex = String(para.z ?? 20);
        carta.style.transform = `translate(${para.x}px, ${para.y}px) rotate(${
          para.rot || 0
        }deg) scale(${para.scale ?? 1})`;
      });
      resolve();
    }
    window.requestAnimationFrame(quadro);
  });
}

function prepararPalcoEmbaralhamento(cartas) {
  const gradeRect = gradeCartas.getBoundingClientRect();
  const palcoRect = palcoCartas.getBoundingClientRect();
  const areaLargura = Math.max(gradeRect.width || palcoRect.width || 640, 280);
  const areaAltura = Math.max(
    gradeRect.height || Math.min(palcoRect.height || 520, 640),
    260
  );
  const medida = dimensaoCartasPorQuantidade(cartas.length);
  const cartaW = cartas[0]?.getBoundingClientRect().width || medida.width;
  const cartaH = cartas[0]?.getBoundingClientRect().height || medida.height;
  const { slots, colunas } = calcularSlotsGrade(
    cartas.length,
    areaLargura,
    areaAltura,
    cartaW,
    cartaH,
    medida.gap
  );

  gradeCartas.style.position = "relative";
  gradeCartas.style.height = `${areaAltura}px`;
  gradeCartas.style.minHeight = `${areaAltura}px`;

  const porId = new Map();
  const posicoes = new Map();

  cartas.forEach((carta, indice) => {
    const rect = carta.getBoundingClientRect();
    const x = rect.left - gradeRect.left;
    const y = rect.top - gradeRect.top;
    const slot = slots[indice] || { x, y };
    carta.classList.add("embaralhando-item");
    carta.style.position = "absolute";
    carta.style.left = "0";
    carta.style.top = "0";
    carta.style.width = `${cartaW}px`;
    carta.style.height = `${cartaH}px`;
    carta.style.margin = "0";
    carta.style.transition = "none";
    carta.style.transform = `translate(${x}px, ${y}px)`;
    carta.style.zIndex = String(20 + indice);
    porId.set(carta.dataset.participantId, carta);
    posicoes.set(carta.dataset.participantId, estadoBase(x, y, { z: 20 + indice }));
    carta.dataset.shuffleSlot = String(indice);
    // Snap toward computed slot if mock/layout drift is tiny
    if (Math.hypot(x - slot.x, y - slot.y) < 4) {
      posicoes.set(
        carta.dataset.participantId,
        estadoBase(slot.x, slot.y, { z: 20 + indice })
      );
      carta.style.transform = `translate(${slot.x}px, ${slot.y}px)`;
    }
  });

  return {
    porId,
    posicoes,
    slots,
    colunas,
    areaLargura,
    areaAltura,
    cartaW,
    cartaH,
    gap: medida.gap,
  };
}

function ordemParaPosicoes(ordem, slots) {
  const mapa = new Map();
  ordem.forEach((id, indice) => {
    const slot = slots[indice] || slots[0];
    mapa.set(id, estadoBase(slot.x, slot.y, { z: 25 + indice }));
  });
  return mapa;
}

function aplicarTrocaEmOrdem(ordem, paresIndices) {
  const proxima = [...ordem];
  paresIndices.forEach(([a, b]) => {
    const temp = proxima[a];
    proxima[a] = proxima[b];
    proxima[b] = temp;
  });
  return proxima;
}

async function faseCruzamentoDePares(ctx, ordem, modo, duracaoMs) {
  const pares = paresPorPasso(ordem.length, ctx.colunas, modo);
  if (!pares.length) {
    return ordem;
  }
  const proxima = aplicarTrocaEmOrdem(ordem, pares);
  const origem = new Map(ctx.posicoes);
  const fim = ordemParaPosicoes(proxima, ctx.slots);
  const curvas = new Map();

  pares.forEach(([ia, ib], ordemPar) => {
    const idA = ordem[ia];
    const idB = ordem[ib];
    const deA = origem.get(idA);
    const deB = origem.get(idB);
    const paraA = fim.get(idA);
    const paraB = fim.get(idB);
    if (!deA || !deB || !paraA || !paraB) {
      return;
    }
    const diagonal = modo === "diagonal";
    const vertical = modo === "vertical";
    const mx = (deA.x + paraA.x) / 2;
    const my = (deA.y + paraA.y) / 2;
    const nx = (deB.x + paraB.x) / 2;
    const ny = (deB.y + paraB.y) / 2;
    const offset = vertical ? 28 : diagonal ? 34 : 22;
    curvas.set(idA, {
      x: mx + (diagonal ? offset : vertical ? 12 : 0),
      y: my + (vertical ? -offset : diagonal ? -16 : offset * 0.35),
    });
    curvas.set(idB, {
      x: nx - (diagonal ? offset : vertical ? 12 : 0),
      y: ny + (vertical ? offset : diagonal ? 16 : -offset * 0.35),
    });
    paraA.rot = diagonal ? 8 : vertical ? -5 : 6;
    paraB.rot = diagonal ? -7 : vertical ? 5 : -5;
    paraA.scale = 1;
    paraB.scale = 1;
    paraA.depth = "front";
    paraB.depth = "back";
    paraA.z = 70 + ordemPar;
    paraB.z = 18 + ordemPar;
    deA.depth = "mid";
    deB.depth = "mid";
  });

  await animarEstadosEmbaralhamento(ctx.porId, origem, fim, duracaoMs, { curvas });
  fim.forEach(estado => {
    estado.rot = 0;
    estado.scale = 1;
    estado.depth = "mid";
  });
  ctx.posicoes = fim;
  return proxima;
}

async function faseMosaicoEmbaralhamento(ctx, ordem, duracaoMs) {
  const espalhar = Math.max(180, Math.floor(duracaoMs * 0.46));
  const recolher = Math.max(180, duracaoMs - espalhar);
  const mosaico = calcularPosicoesMosaico(
    ordem.length,
    ctx.areaLargura,
    ctx.areaAltura,
    ctx.cartaW,
    ctx.cartaH
  );
  const estadosMosaico = new Map();
  const curvasEspalhar = new Map();
  ordem.forEach((id, indice) => {
    const de = ctx.posicoes.get(id) || estadoBase(0, 0);
    const para = mosaico[indice];
    estadosMosaico.set(id, para);
    curvasEspalhar.set(id, {
      x: (de.x + para.x) / 2 + ((indice % 2) * 2 - 1) * 24,
      y: (de.y + para.y) / 2 - 18,
    });
  });
  await animarEstadosEmbaralhamento(ctx.porId, ctx.posicoes, estadosMosaico, espalhar, {
    curvas: curvasEspalhar,
  });
  ctx.posicoes = estadosMosaico;

  const proxima = gerarPermutacaoVisual(ordem);
  const destino = ordemParaPosicoes(proxima, ctx.slots);
  const curvasRecolher = new Map();
  destino.forEach((estado, id) => {
    const atual = ctx.posicoes.get(id);
    const dx = (estado.x || 0) - (atual?.x || 0);
    estado.rot = Math.max(-8, Math.min(8, dx * 0.02));
    estado.scale = 1;
    estado.depth = "mid";
    estado.blur = false;
    estado.z = 28 + Math.max(0, proxima.indexOf(id));
    curvasRecolher.set(id, {
      x: ((atual?.x || 0) + estado.x) / 2,
      y: ((atual?.y || 0) + estado.y) / 2 - 20,
    });
  });
  await animarEstadosEmbaralhamento(ctx.porId, ctx.posicoes, destino, recolher, {
    curvas: curvasRecolher,
  });
  destino.forEach(estado => {
    estado.rot = 0;
  });
  ctx.posicoes = destino;
  return proxima;
}

async function faseTrocasRapidas(ctx, ordem, duracaoMs) {
  const rodadas = ordem.length <= 3 ? 2 : 3;
  const passo = Math.max(120, Math.floor(duracaoMs / rodadas));
  let atual = [...ordem];
  for (let i = 0; i < rodadas; i += 1) {
    atual = gerarPermutacaoVisual(atual);
    const origem = new Map(ctx.posicoes);
    const destino = ordemParaPosicoes(atual, ctx.slots);
    const curvas = new Map();
    destino.forEach((estado, id) => {
      const de = origem.get(id) || estadoBase(0, 0);
      const dx = (estado.x || 0) - de.x;
      const dy = (estado.y || 0) - de.y;
      estado.rot = Math.max(-10, Math.min(10, dx * 0.03));
      estado.scale = 1;
      estado.blur = i === rodadas - 1;
      estado.depth = Math.abs(dx) + Math.abs(dy) > 50 ? "front" : "mid";
      estado.z = 36 + ((i + Math.abs(Math.round(dx / 20))) % 10);
      curvas.set(id, {
        x: (de.x + estado.x) / 2 + ((i % 2) * 2 - 1) * 16,
        y: (de.y + estado.y) / 2 + ((id.length % 2) * 2 - 1) * 14,
      });
    });
    await animarEstadosEmbaralhamento(ctx.porId, origem, destino, passo, { curvas });
    destino.forEach(estado => {
      estado.rot = 0;
      estado.blur = false;
      estado.depth = "mid";
    });
    ctx.posicoes = destino;
  }
  return atual;
}

async function faseConvergenciaFinal(ctx, ordem, duracaoMs) {
  const origem = new Map(ctx.posicoes);
  const destino = ordemParaPosicoes(ordem, ctx.slots);
  const curvas = new Map();
  destino.forEach((estado, id) => {
    const de = origem.get(id) || estadoBase(0, 0);
    estado.rot = 0;
    estado.scale = 1;
    estado.blur = false;
    estado.depth = "mid";
    estado.z = 30 + Math.max(0, ordem.indexOf(id));
    curvas.set(id, {
      x: (de.x + estado.x) / 2,
      y: Math.min(de.y, estado.y) - 12,
    });
  });
  await animarEstadosEmbaralhamento(ctx.porId, origem, destino, duracaoMs, { curvas });
  ctx.posicoes = destino;
  return ordem;
}

async function orquestrarEmbaralhamentoMagico(cartas, ordemInicial) {
  const ctx = prepararPalcoEmbaralhamento(cartas);
  await esperarFrame();
  await esperarFrame();

  const timing = { ...COREOGRAFIA_EMBARALHAMENTO };
  if (cartas.length >= 8) {
    timing.mosaico += 60;
    timing.rapidas += 40;
  } else if (cartas.length <= 3) {
    timing.verticais += 40;
    timing.diagonais += 40;
    timing.mosaico -= 40;
  }

  let ordem = [...ordemInicial];
  const lift = new Map();
  ordem.forEach((id, indice) => {
    const atual = ctx.posicoes.get(id) || estadoBase(0, 0);
    lift.set(
      id,
      estadoBase(atual.x, atual.y - 8 - (indice % 3) * 3, {
        rot: ((indice % 2) * 2 - 1) * 3,
        scale: 1.03,
        z: 40 + indice,
        depth: "front",
      })
    );
  });
  await animarEstadosEmbaralhamento(ctx.porId, ctx.posicoes, lift, timing.inicial);
  ctx.posicoes = lift;

  ordem = await faseCruzamentoDePares(ctx, ordem, "vertical", timing.verticais);
  ordem = await faseCruzamentoDePares(ctx, ordem, "horizontal", timing.horizontais);
  ordem = await faseCruzamentoDePares(ctx, ordem, "diagonal", timing.diagonais);
  ordem = await faseMosaicoEmbaralhamento(ctx, ordem, timing.mosaico);
  ordem = await faseTrocasRapidas(ctx, ordem, timing.rapidas);
  ordem = await faseConvergenciaFinal(ctx, ordem, timing.convergencia);

  limparEstilosEmbaralhamento([...ctx.porId.values()]);
  return ordem;
}

async function animarEmbaralhamento() {
  const grupo = getGrupoSelecionado();
  const cartas = [...gradeCartas.querySelectorAll(".carta-participante")];
  if (cartas.length < 2) {
    renderizarCartas(grupo, { animarEntrada: true });
    palcoCartas.classList.add("sorteio-finalizado");
    return;
  }

  let ordem = cartas.map(carta => carta.dataset.participantId);
  if (ordemVisualCartas.length === cartas.length) {
    ordem = [...ordemVisualCartas];
  }

  if (prefersReducedMotion()) {
    ordemVisualCartas = gerarPermutacaoVisual(ordem);
    renderizarCartas(grupo, { animarEntrada: true });
    palcoCartas.classList.add("sorteio-finalizado");
    return;
  }

  cartasEmbaralhando = true;
  palcoCartas.classList.add("embaralhando");
  palcoCartas.classList.remove("sorteio-finalizado", "embaralhamento-impacto");
  statusCartas.textContent = "Embaralhando as cartas...";

  try {
    ordem = await orquestrarEmbaralhamentoMagico(cartas, ordem);
    ordemVisualCartas = [...ordem];
    cartasEmbaralhando = false;
    palcoCartas.classList.remove("embaralhando");
    renderizarCartas(getGrupoSelecionado());
    palcoCartas.classList.add("sorteio-finalizado", "embaralhamento-impacto");
    await esperarTempo(260);
    palcoCartas.classList.remove("embaralhamento-impacto");
  } catch (erro) {
    console.error("O embaralhamento das cartas foi interrompido.", erro);
    limparEstilosEmbaralhamento([...gradeCartas.querySelectorAll(".carta-participante")]);
    cartasEmbaralhando = false;
    palcoCartas.classList.remove("embaralhando", "embaralhamento-impacto");
    showToast(
      "O embaralhamento foi interrompido. O sorteio no servidor foi mantido.",
      "error"
    );
    if (ordem.length) {
      ordemVisualCartas = [...ordem];
    }
    renderizarCartas(getGrupoSelecionado());
  }
}

function atualizarInterfaceDoGrupo() {
  const grupo = getGrupoSelecionado();
  const nomeGrupoAtivo = document.getElementById("nomeGrupoAtivo");
  const erroParticipante = document.getElementById("erroParticipante");

  if (!grupo) {
    nomeGrupoAtivo.textContent = "Nenhum grupo";
    lista.innerHTML = "";
    contador.textContent = "0 cadastrados";
    const avisoBloqueioVazio = document.getElementById("avisoBloqueioParticipantes");
    if (avisoBloqueioVazio) {
      avisoBloqueioVazio.hidden = true;
    }
    nomeInput.disabled = true;
    emailInput.disabled = true;
    add.disabled = true;
    add.classList.remove("acao-bloqueada-sorteio");
    botaoSortear.disabled = true;
    botaoSortear.hidden = false;
    botaoEmbaralhar.hidden = true;
    botaoResetarRevelacao.hidden = true;
    referenciaGrupo.hidden = true;
    botaoCopiarChave.hidden = true;
    atualizarStatusImagem(null);
    limparEstadoDasCartas();
    renderizarCartas(null);
    renderizarPainel(null);
    progressoSorteio.textContent = "Adicione participantes para iniciar o sorteio.";
    mensagem.textContent = "Crie ou selecione um grupo para começar.";
    atualizarAvisoDeArmazenamento();
    return;
  }

  nomeGrupoAtivo.textContent = grupo.nome;
  referenciaGrupo.hidden = !grupo.serverId;
  referenciaGrupo.textContent = grupo.serverId ? `Identificador: ${grupo.serverId}` : "";
  botaoCopiarChave.hidden = !grupo.adminToken;
  renderizarParticipantes();
  renderizarImagemDeFundo();
  atualizarStatusImagem(grupo);
  renderizarCartas(grupo);
  renderizarPainel(grupo.delivery || null);

  const sorteioBloqueiaEdicao = Boolean(grupo.drawn);
  const edicaoBloqueada = acaoEmAndamento || sorteioBloqueiaEdicao;
  const avisoBloqueio = document.getElementById("avisoBloqueioParticipantes");
  if (avisoBloqueio) {
    avisoBloqueio.hidden = !sorteioBloqueiaEdicao;
  }
  nomeInput.disabled = edicaoBloqueada;
  emailInput.disabled = edicaoBloqueada;
  // Keep action buttons clickable when drawn so we can explain the lock via modal.
  add.disabled = acaoEmAndamento;
  add.classList.toggle("acao-bloqueada-sorteio", sorteioBloqueiaEdicao);
  add.title = sorteioBloqueiaEdicao
    ? "Indisponível: este grupo já foi sorteado"
    : "Adicionar participante";
  document.querySelectorAll(".editar-participante, .remover-participante").forEach(elemento => {
    elemento.disabled = acaoEmAndamento;
    elemento.classList.toggle("acao-bloqueada-sorteio", sorteioBloqueiaEdicao);
    const rotulo =
      elemento.getAttribute?.("aria-label") ||
      elemento.attributes?.["aria-label"] ||
      elemento.textContent ||
      "";
    elemento.title = sorteioBloqueiaEdicao
      ? "Indisponível: este grupo já foi sorteado"
      : rotulo;
  });
  document.querySelectorAll(".email-participante-input").forEach(elemento => {
    elemento.disabled = edicaoBloqueada;
  });
  document.getElementById("imagemFundo").disabled = acaoEmAndamento;
  document.getElementById("removerImagem").disabled = acaoEmAndamento;
  botaoSortear.hidden = Boolean(grupo.drawn);
  botaoSortear.disabled = acaoEmAndamento || cartasEmbaralhando || !emailsProntos();
  botaoSortear.textContent = acaoEmAndamento ? "Sorteando..." : "Sortear";
  botaoEmbaralhar.hidden = !grupo.drawn;
  botaoEmbaralhar.disabled = acaoEmAndamento || cartasEmbaralhando;
  botaoResetarRevelacao.hidden = !grupo.drawn;
  botaoResetarRevelacao.disabled = acaoEmAndamento || cartasEmbaralhando;
  erroParticipante.textContent = "";

  if (grupo.drawn) {
    mensagem.textContent = "Resultado no e-mail. Na festa, revele as cartas uma a uma.";
    progressoSorteio.textContent = grupo.delivery
      ? ""
      : `${participantes.length} participantes. Sorteio realizado com sucesso!`;
    atualizarAvisoDeArmazenamento();
    return;
  }

  if (participantes.length < 2) {
    progressoSorteio.textContent = "Adicione pelo menos dois participantes para iniciar o sorteio.";
    mensagem.textContent = "Cadastre participantes com e-mail para começar.";
  } else if (!emailsProntos()) {
    progressoSorteio.textContent = "Informe um e-mail válido e exclusivo para cada participante.";
    mensagem.textContent = "Falta o e-mail de algum participante.";
  } else {
    progressoSorteio.textContent = `${participantes.length} participantes. Grupo pronto para o sorteio.`;
    mensagem.textContent = "Tudo pronto. O sorteio acontece no servidor; as cartas animam a festa.";
  }
  atualizarAvisoDeArmazenamento();
}

function renderizarGrupoAtual() {
  sincronizarInterfaceComGrupo();
  atualizarInterfaceDoGrupo();
}

function normalizarGrupoSalvo(grupo) {
  const participantesSalvos = Array.isArray(grupo.participantes)
    ? grupo.participantes.map(normalizarTexto).filter(Boolean)
    : [];
  const emailsSalvos = new Map(
    Object.entries(grupo.emails && typeof grupo.emails === "object" ? grupo.emails : {})
  );
  const atribuicoesSalvas = sorteioValido(grupo.sorteio, participantesSalvos);
  const idsSalvos =
    grupo.participantIds && typeof grupo.participantIds === "object"
      ? grupo.participantIds
      : {};
  return {
    id: grupo.id || criarIdLocal(),
    serverId: typeof grupo.serverId === "string" ? grupo.serverId : null,
    adminToken: typeof grupo.adminToken === "string" ? grupo.adminToken : null,
    nome: normalizarTexto(grupo.nome || "Meu grupo"),
    participantes: participantesSalvos,
    emails: Object.fromEntries(
      participantesSalvos.map(nome => [nome, String(emailsSalvos.get(nome) || "")])
    ),
    participantIds: Object.fromEntries(
      participantesSalvos.map(nome => [nome, String(idsSalvos[nome] || "")]).filter(([, id]) => id)
    ),
    imagemFundo: grupo.imagemFundo || null,
    drawn: Boolean(grupo.drawn),
    sorteio:
      !grupo.serverId && !grupo.drawn && atribuicoesSalvas
        ? { atribuicoes: atribuicoesSalvas }
        : null,
  };
}

function carregarEstado() {
  try {
    const dados = localStorage.getItem(STORAGE_KEY);
    if (!dados) {
      const grupoPadrao = criarGrupoLocal("Meu grupo");
      state.grupos = [grupoPadrao];
      state.grupoSelecionado = grupoPadrao.id;
      return;
    }

    const salvos = JSON.parse(dados);
    if (!salvos || typeof salvos !== "object" || !Array.isArray(salvos.grupos) || !salvos.grupos.length) {
      throw new Error("Formato de grupos salvos inválido.");
    }

    state.grupos = salvos.grupos.map(normalizarGrupoSalvo);
    state.grupoSelecionado = state.grupos.some(grupo => grupo.id === salvos.grupoSelecionado)
      ? salvos.grupoSelecionado
      : state.grupos[0].id;
  } catch (erro) {
    console.error("Não foi possível carregar os grupos salvos.", erro);
    armazenamentoInvalido = true;
    resumoNotificacoes.textContent =
      "Os dados salvos não puderam ser lidos e foram preservados sem sobrescrita.";
    const grupoPadrao = criarGrupoLocal("Meu grupo");
    state.grupos = [grupoPadrao];
    state.grupoSelecionado = grupoPadrao.id;
  }
  sincronizarInterfaceComGrupo();
}

async function reconciliarComServidor() {
  let mudou = false;
  for (const grupo of state.grupos) {
    if (!grupo.serverId || !grupo.adminToken) {
      continue;
    }
    try {
      const remoto = await api(`/api/groups/${grupo.serverId}`, { token: grupo.adminToken });
      aplicarGrupoRemoto(grupo, remoto);
      mudou = true;
    } catch (erro) {
      console.error("Não foi possível atualizar o grupo no servidor.", erro);
    }
  }
  if (mudou) {
    salvarEstado();
    renderizarListaGrupos();
    renderizarGrupoAtual();
  }
  const grupo = getGrupoSelecionado();
  if (grupo?.drawn && grupo.serverId && grupo.adminToken) {
    try {
      await carregarPainelDeRevelacao(grupo);
    } catch (erro) {
      console.error("Não foi possível carregar as cartas reveladas.", erro);
    }
    await acompanharEnvio(grupo);
  }
}

async function salvarGrupo(event) {
  event.preventDefault();
  const nomeGrupo = document.getElementById("nomeGrupo");
  const erroGrupo = document.getElementById("erroGrupo");
  const nome = normalizarTexto(nomeGrupo.value);
  const validacao = validarNomeDoGrupo(nome, grupoEmEdicaoId);
  if (!validacao.valido) {
    erroGrupo.textContent = validacao.mensagem;
    return;
  }

  try {
    if (grupoEmEdicaoId) {
      const grupo = state.grupos.find(item => item.id === grupoEmEdicaoId);
      if (!grupo) {
        return;
      }
      if (grupo.serverId) {
        const remoto = await api(`/api/groups/${grupo.serverId}`, {
          method: "PATCH",
          token: grupo.adminToken,
          body: { name: nome },
        });
        aplicarGrupoRemoto(grupo, remoto);
      }
      grupo.nome = nome;
    } else {
      const criado = await api("/api/groups", {
        method: "POST",
        body: { name: nome, participants: [] },
      });
      const novoGrupo = grupoApartirDoServidor(criado);
      state.grupos.push(novoGrupo);
      state.grupoSelecionado = novoGrupo.id;
      limparEstadoDasCartas();
    }
  } catch (erro) {
    erroGrupo.textContent = erro.message;
    return;
  }

  resetarFormularioGrupo();
  salvarEstado();
  renderizarListaGrupos();
  renderizarGrupoAtual();
}

function iniciarEdicaoDeGrupo(id) {
  const grupo = state.grupos.find(item => item.id === id);
  if (!grupo || acaoEmAndamento) {
    return;
  }
  grupoEmEdicaoId = id;
  document.getElementById("nomeGrupo").value = grupo.nome;
  document.getElementById("erroGrupo").textContent = "";
  document.getElementById("salvarGrupo").textContent = "Salvar grupo";
  document.getElementById("cancelarGrupo").hidden = false;
  const campoNome = document.getElementById("nomeGrupo");
  campoNome.focus();
  if (typeof campoNome.scrollIntoView === "function") {
    campoNome.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function selecionarGrupo(id) {
  const grupo = state.grupos.find(item => item.id === id);
  if (!grupo || acaoEmAndamento) {
    return;
  }
  pararAcompanhamento();
  state.grupoSelecionado = id;
  limparEstadoDasCartas();
  palcoCartas.classList.remove("sorteio-finalizado");
  salvarEstado();
  renderizarListaGrupos();
  renderizarGrupoAtual();
  if (grupo.drawn && grupo.serverId && grupo.adminToken) {
    carregarPainelDeRevelacao(grupo).catch(erro => {
      console.error("Não foi possível carregar as cartas reveladas.", erro);
    });
    acompanharEnvio(grupo);
  }
}

async function excluirGrupo(id) {
  const grupo = state.grupos.find(item => item.id === id);
  if (!grupo) {
    showToast("O grupo não foi encontrado.", "error");
    return;
  }
  if (acaoEmAndamento) {
    showToast("Aguarde a conclusão da ação em andamento.", "warning");
    return;
  }
  const avisoSorteio = grupo.drawn
    ? " Este grupo já foi sorteado: a exclusão remove também o sorteio, os e-mails e os dados no servidor."
    : " Esta ação remove o cadastro local e, se sincronizado, também no servidor.";
  const confirmou = await showConfirmationModal(
    "Excluir grupo",
    `Deseja excluir o grupo "${grupo.nome}"?${avisoSorteio}`,
    { confirmLabel: "Excluir", cancelLabel: "Cancelar" }
  );
  if (!confirmou) {
    return;
  }
  await confirmarExclusaoDeGrupo(id);
}

async function confirmarExclusaoDeGrupo(id) {
  const grupo = state.grupos.find(item => item.id === id);
  if (!grupo || acaoEmAndamento) {
    showToast(
      grupo ? "Aguarde a conclusão da ação em andamento." : "O grupo não foi encontrado.",
      grupo ? "warning" : "error"
    );
    return;
  }
  if (grupo.serverId) {
    try {
      await api(`/api/groups/${grupo.serverId}`, {
        method: "DELETE",
        token: grupo.adminToken,
      });
    } catch (erro) {
      showToast(erro.message, "error");
      return;
    }
  }

  pararAcompanhamento();
  state.grupos = state.grupos.filter(item => item.id !== id);
  if (state.grupoSelecionado === id) {
    state.grupoSelecionado = state.grupos[0]?.id || null;
    limparEstadoDasCartas();
  }
  if (!state.grupos.length) {
    const novoGrupo = criarGrupoLocal("Meu grupo");
    state.grupos.push(novoGrupo);
    state.grupoSelecionado = novoGrupo.id;
  }
  const salvo = salvarEstado();
  renderizarListaGrupos();
  renderizarGrupoAtual();
  showToast(
    salvo ? "Grupo removido com sucesso!" : "Grupo removido nesta sessão, mas não foi possível salvar a alteração.",
    salvo ? "success" : "warning"
  );
}

async function adicionarParticipante() {
  const grupo = getGrupoSelecionado();
  const nome = normalizarTexto(nomeInput.value);
  const email = emailInput.value.trim();
  const erroParticipante = document.getElementById("erroParticipante");
  erroParticipante.textContent = "";

  if (!grupo) {
    await showValidationModal(
      "Nenhum grupo selecionado",
      "Crie ou selecione um grupo antes de incluir participantes."
    );
    return;
  }
  if (grupo.drawn) {
    await showValidationModal(
      "Sorteio já realizado",
      "Este grupo já foi sorteado. Não é possível adicionar, editar ou excluir participantes."
    );
    return;
  }
  if (!nome) {
    await showValidationModal("Nome obrigatório", "Digite o nome do participante.");
    nomeInput.focus();
    return;
  }
  if (!emailValido(email)) {
    await showValidationModal(
      "E-mail inválido",
      `Informe um e-mail válido para ${nome}.`
    );
    emailInput.focus();
    return;
  }
  const jaExiste = participantes.some(
    participante => normalizarTexto(participante).toLocaleLowerCase() === nome.toLocaleLowerCase()
  );
  if (jaExiste) {
    await showValidationModal(
      "Participante duplicado",
      "Esse participante já foi cadastrado nesse grupo."
    );
    return;
  }
  if (
    participantes.some(
      participante => (emails.get(participante) || "").toLocaleLowerCase() === email.toLocaleLowerCase()
    )
  ) {
    await showValidationModal(
      "E-mail duplicado",
      "Esse e-mail já foi usado por outro participante do grupo."
    );
    return;
  }

  let participantId = "";
  if (grupo.serverId) {
    try {
      const criado = await api(`/api/groups/${grupo.serverId}/participants`, {
        method: "POST",
        token: grupo.adminToken,
        body: { name: nome, email },
      });
      participantId = criado.participant.id;
    } catch (erro) {
      showToast(erro.message || "Não foi possível salvar as alterações.", "error");
      return;
    }
  }

  participantes.push(nome);
  emails.set(nome, email);
  grupo.participantIds = grupo.participantIds || {};
  if (participantId) {
    grupo.participantIds[nome] = participantId;
  }
  nomeInput.value = "";
  emailInput.value = "";
  sincronizarEstadoDoGrupo();
  salvarEstado();
  atualizarInterfaceDoGrupo();
  showToast("Participante adicionado com sucesso!", "success");
  nomeInput.focus();
}

async function editarParticipante(index) {
  const grupo = getGrupoSelecionado();
  if (!grupo) {
    return;
  }
  if (grupo.drawn) {
    await showValidationModal(
      "Sorteio já realizado",
      "Este grupo já foi sorteado. Não é possível editar participantes."
    );
    return;
  }
  if (acaoEmAndamento) {
    showToast("Aguarde a conclusão da ação em andamento.", "warning");
    return;
  }
  const nomeAtual = participantes[index];
  if (!nomeAtual) {
    return;
  }
  const emailAtual = emails.get(nomeAtual) || "";
  const resultado = await showModal({
    title: "Editar participante",
    message: "Atualize o nome e o e-mail do participante.",
    primaryLabel: "Salvar",
    secondaryLabel: "Cancelar",
    dismissible: false,
    fields: [
      {
        id: "modalNomeParticipante",
        label: "Nome",
        value: nomeAtual,
        maxLength: 100,
        required: true,
        autocomplete: "name",
      },
      {
        id: "modalEmailParticipante",
        label: "E-mail",
        type: "email",
        value: emailAtual,
        maxLength: 254,
        required: true,
        autocomplete: "email",
      },
    ],
  });
  if (!resultado?.ok) {
    return;
  }

  const nome = normalizarTexto(resultado.fields.modalNomeParticipante || "");
  const email = String(resultado.fields.modalEmailParticipante || "").trim();
  if (!nome) {
    await showValidationModal("Nome obrigatório", "Digite o nome do participante.");
    return;
  }
  if (!emailValido(email)) {
    await showValidationModal("E-mail inválido", `Informe um e-mail válido para ${nome}.`);
    return;
  }
  if (
    participantes.some(
      (participante, indice) =>
        indice !== index &&
        normalizarTexto(participante).toLocaleLowerCase() === nome.toLocaleLowerCase()
    )
  ) {
    await showValidationModal(
      "Participante duplicado",
      "Esse participante já foi cadastrado nesse grupo."
    );
    return;
  }
  if (
    participantes.some(
      (participante, indice) =>
        indice !== index &&
        (emails.get(participante) || "").toLocaleLowerCase() === email.toLocaleLowerCase()
    )
  ) {
    await showValidationModal(
      "E-mail duplicado",
      "Esse e-mail já foi usado por outro participante do grupo."
    );
    return;
  }

  const participantId = grupo.participantIds?.[nomeAtual];
  if (grupo.serverId && participantId) {
    try {
      const remoto = await api(`/api/groups/${grupo.serverId}/participants/${participantId}`, {
        method: "PATCH",
        token: grupo.adminToken,
        body: { name: nome, email },
      });
      aplicarGrupoRemoto(grupo, remoto);
      participantes = [...grupo.participantes];
      emails = new Map(Object.entries(grupo.emails || {}));
    } catch (erro) {
      showToast(erro.message || "Não foi possível salvar as alterações.", "error");
      return;
    }
  } else {
    participantes[index] = nome;
    emails.delete(nomeAtual);
    emails.set(nome, email);
    if (grupo.participantIds?.[nomeAtual]) {
      grupo.participantIds[nome] = grupo.participantIds[nomeAtual];
      delete grupo.participantIds[nomeAtual];
    }
    sincronizarEstadoDoGrupo();
  }

  salvarEstado();
  atualizarInterfaceDoGrupo();
  showToast("Participante atualizado com sucesso!", "success");
}

async function removerParticipante(index) {
  const grupo = getGrupoSelecionado();
  if (!grupo) {
    return;
  }
  if (grupo.drawn) {
    await showValidationModal(
      "Sorteio já realizado",
      "Este grupo já foi sorteado. Não é possível excluir participantes."
    );
    return;
  }
  if (acaoEmAndamento) {
    showToast("Aguarde a conclusão da ação em andamento.", "warning");
    return;
  }
  const nome = participantes[index];
  if (!nome) {
    return;
  }
  const confirmou = await showConfirmationModal(
    "Excluir participante",
    `Deseja excluir ${nome} deste grupo?`,
    { confirmLabel: "Excluir", cancelLabel: "Cancelar" }
  );
  if (!confirmou) {
    return;
  }
  if (grupo.serverId && grupo.participantIds?.[nome]) {
    try {
      await api(`/api/groups/${grupo.serverId}/participants/${grupo.participantIds[nome]}`, {
        method: "DELETE",
        token: grupo.adminToken,
      });
    } catch (erro) {
      showToast(erro.message || "Não foi possível salvar as alterações.", "error");
      return;
    }
  }
  participantes.splice(index, 1);
  emails.delete(nome);
  if (grupo.participantIds) {
    delete grupo.participantIds[nome];
  }
  sincronizarEstadoDoGrupo();
  salvarEstado();
  atualizarInterfaceDoGrupo();
  showToast("Participante removido com sucesso!", "success");
}

function coletarEmailsDosInputs() {
  const erros = [];
  lista.querySelectorAll(".email-participante-input").forEach(input => {
    const nome = participantes[Number(input.dataset.index)];
    const email = input.value.trim();
    const valido = emailValido(email);
    input.setAttribute("aria-invalid", String(!valido));
    if (!valido) {
      erros.push(nome);
    }
    if (
      valido &&
      participantes.some(
        (participante, indice) =>
          indice !== Number(input.dataset.index) &&
          (emails.get(participante) || "").toLocaleLowerCase() === email.toLocaleLowerCase()
      )
    ) {
      erros.push(nome);
      input.setAttribute("aria-invalid", "true");
    }
    emails.set(nome, email);
  });
  sincronizarEstadoDoGrupo();
  return erros;
}

async function sincronizarEmailsComServidor(grupo) {
  if (!grupo.serverId) {
    return;
  }
  for (const nome of participantes) {
    const participantId = grupo.participantIds?.[nome];
    if (!participantId) {
      continue;
    }
    const remoto = await api(`/api/groups/${grupo.serverId}/participants/${participantId}`, {
      method: "PATCH",
      token: grupo.adminToken,
      body: { email: emails.get(nome) || "" },
    });
    aplicarGrupoRemoto(grupo, remoto);
  }
}

function definirAcaoEmAndamento(ativa) {
  acaoEmAndamento = ativa;
  renderizarListaGrupos();
  atualizarInterfaceDoGrupo();
}

async function migrarGrupo(grupo) {
  const imagem = grupo.imagemFundo;
  const localId = grupo.id;
  const nomes = [...grupo.participantes];
  const mapaEmails = new Map(Object.entries(grupo.emails || {}));
  const participants = nomes.map(nome => ({
    name: nome,
    email: emails.get(nome) || mapaEmails.get(nome) || "",
  }));
  const body = { name: grupo.nome, participants };
  const atribuicoes = sorteioValido(grupo.sorteio, nomes);
  if (atribuicoes && participants.every(person => emailValido(person.email))) {
    body.existingDraw = atribuicoes.map(item => ({
      giver: item.nome,
      receiver: item.sorteado,
    }));
  }
  const criado = await api("/api/groups", { method: "POST", body });
  const preservarSorteioLocal = !criado.drawn && atribuicoes ? { atribuicoes } : null;
  grupo.id = criado.id;
  grupo.serverId = criado.id;
  grupo.adminToken = criado.token;
  grupo.imagemFundo = imagem;
  aplicarGrupoRemoto(grupo, criado);
  grupo.sorteio = preservarSorteioLocal;
  if (state.grupoSelecionado === localId) {
    state.grupoSelecionado = grupo.id;
  }
  participantes = [...grupo.participantes];
  emails = new Map(Object.entries(grupo.emails));
  salvarEstado();
  return grupo;
}

async function iniciarSorteio() {
  const grupo = getGrupoSelecionado();
  if (!grupo) {
    await showValidationModal(
      "Nenhum grupo selecionado",
      "Crie ou selecione um grupo antes de sortear."
    );
    return;
  }
  if (grupo.drawn) {
    await showValidationModal(
      "Sorteio já realizado",
      "Este grupo já foi sorteado. O resultado permanece no servidor e não pode ser substituído."
    );
    return;
  }
  if (acaoEmAndamento) {
    showToast("Aguarde a conclusão da ação em andamento.", "warning");
    return;
  }
  const erros = coletarEmailsDosInputs();
  if (participantes.length < 2) {
    await showValidationModal(
      "Participantes insuficientes",
      "Adicione pelo menos dois participantes para realizar o sorteio."
    );
    return;
  }
  if (erros.length || !emailsProntos()) {
    await showValidationModal(
      "E-mails pendentes",
      "Informe um e-mail válido e exclusivo para cada participante."
    );
    lista.querySelector(".email-participante-input[aria-invalid='true']")?.focus();
    return;
  }
  const nomesConfirmados = [...participantes];
  const confirmou = await showConfirmationModal(
    "Confirmar sorteio",
    `Sortear ${participantes.length} participantes do grupo "${grupo.nome}"? O resultado fica no servidor e não poderá ser substituído.`,
    { confirmLabel: "Sortear", cancelLabel: "Cancelar" }
  );
  if (!confirmou) {
    return;
  }
  return confirmarSorteio(grupo.id, nomesConfirmados);
}

async function confirmarSorteio(idGrupo, nomesConfirmados) {
  let grupo = state.grupos.find(item => item.id === idGrupo);
  if (!grupo) {
    showToast("O grupo não foi encontrado. Selecione um grupo e tente novamente.", "error");
    return;
  }
  if (acaoEmAndamento) {
    showToast("Aguarde a conclusão da ação em andamento.", "warning");
    return;
  }
  if (state.grupoSelecionado !== idGrupo) {
    showToast("O grupo selecionado mudou. Inicie o sorteio novamente.", "warning");
    return;
  }
  if (
    participantes.length !== nomesConfirmados.length ||
    participantes.some((nome, indice) => nome !== nomesConfirmados[indice])
  ) {
    showToast("A lista de participantes mudou. Inicie o sorteio novamente.", "warning");
    return;
  }
  if (grupo.drawn) {
    showToast("Este grupo já foi sorteado.", "warning");
    return;
  }

  definirAcaoEmAndamento(true);
  try {
    const erros = coletarEmailsDosInputs();
    if (erros.length || !emailsProntos()) {
      showToast("Informe um e-mail válido e exclusivo para cada participante.", "warning");
      return;
    }
    if (!grupo.serverId) {
      grupo = await migrarGrupo(grupo);
    } else {
      await sincronizarEmailsComServidor(grupo);
    }
    if (!grupo.drawn) {
      try {
        await api(`/api/groups/${grupo.serverId}/draw`, {
          method: "POST",
          token: grupo.adminToken,
        });
      } catch (erro) {
        if (erro.status !== 409) {
          throw erro;
        }
      }
      grupo.drawn = true;
      grupo.sorteio = null;
    }
    salvarEstado();
    await carregarPainelDeRevelacao(grupo, { restaurar: false });
    await animarEmbaralhamento();
    resumoNotificacoes.textContent = "Sorteio realizado com sucesso!";
  } catch (erro) {
    console.error("Não foi possível concluir o sorteio.", erro);
    showToast(erro.message || "Não foi possível concluir o sorteio.", "error");
    return;
  } finally {
    definirAcaoEmAndamento(false);
  }

  if (grupo.drawn && getGrupoSelecionado()?.serverId === grupo.serverId) {
    await acompanharEnvio(grupo);
  }
}

async function embaralharCartasManualmente() {
  const grupo = getGrupoSelecionado();
  if (!grupo?.drawn || cartasEmbaralhando || acaoEmAndamento) {
    return;
  }
  definirAcaoEmAndamento(true);
  try {
    await animarEmbaralhamento();
  } finally {
    definirAcaoEmAndamento(false);
  }
}

async function resetarRevelacaoVisual() {
  const grupo = getGrupoSelecionado();
  if (!grupo?.serverId || !grupo.adminToken || !grupo.drawn) {
    return;
  }
  const confirmou = await showConfirmationModal(
    "Reiniciar revelação",
    "Reiniciar a revelação das cartas? Os e-mails e o sorteio permanecem iguais.",
    { confirmLabel: "Reiniciar", cancelLabel: "Cancelar" }
  );
  if (!confirmou) {
    return;
  }
  try {
    const board = await api(`/api/groups/${grupo.serverId}/reveal/reset`, {
      method: "POST",
      token: grupo.adminToken,
    });
    cartasEstado = new Map(
      board.cards.map(card => [
        card.participantId,
        {
          participantId: card.participantId,
          name: card.name,
          revealed: false,
        },
      ])
    );
    palcoCartas.classList.remove("sorteio-finalizado");
    renderizarCartas(grupo, { animarEntrada: true });
    showToast("Revelação reiniciada. As cartas voltaram a ficar fechadas.", "success");
  } catch (erro) {
    showToast(erro.message || "Não foi possível reiniciar a revelação.", "error");
  }
}

async function acompanharEnvio(grupo) {
  if (!grupo?.serverId || !grupo.adminToken) {
    return;
  }
  const ticket = ++acompanhamento;
  window.clearTimeout(pollTimer);
  try {
    await api(`/api/groups/${grupo.serverId}/delivery/resume`, {
      method: "POST",
      token: grupo.adminToken,
    });
  } catch (erro) {
    console.error("Não foi possível retomar a fila de envio.", erro);
  }

  const atualizar = async () => {
    if (ticket !== acompanhamento || getGrupoSelecionado()?.serverId !== grupo.serverId) {
      return;
    }
    try {
      const resumo = await api(`/api/groups/${grupo.serverId}/delivery`, {
        token: grupo.adminToken,
      });
      if (ticket !== acompanhamento || getGrupoSelecionado()?.serverId !== grupo.serverId) {
        return;
      }
      grupo.delivery = resumo;
      renderizarPainel(resumo);
      progressoSorteio.textContent =
        resumo.pending + resumo.sending > 0
          ? "Envio em andamento no servidor."
          : "Sorteio realizado com sucesso!";
      if (resumo.pending > 0 || resumo.sending > 0) {
        pollTimer = window.setTimeout(atualizar, 1500);
      }
    } catch (erro) {
      console.error("Não foi possível consultar o andamento.", erro);
      if (ticket !== acompanhamento) {
        return;
      }
      resumoNotificacoes.textContent =
        "Não foi possível atualizar o andamento. O servidor continua o envio.";
      pollTimer = window.setTimeout(atualizar, 3000);
    }
  };

  await atualizar();
}

async function executarReenvio(grupo, participantId, acceptUncertain) {
  try {
    const resumo = await api(
      `/api/groups/${grupo.serverId}/deliveries/${participantId}/resend`,
      {
        method: "POST",
        token: grupo.adminToken,
        body: { acceptUncertain },
      }
    );
    grupo.delivery = resumo;
    renderizarPainel(resumo);
    await acompanharEnvio(grupo);
  } catch (erro) {
    showToast(erro.message, "error");
  }
}

async function reenviarFalha(participantId, status) {
  const grupo = getGrupoSelecionado();
  if (!grupo?.serverId || !participantId) {
    return;
  }
  if (status === "uncertain") {
    const confirmou = await showConfirmationModal(
      "Reenvio incerto",
      "Esse envio pode já ter sido entregue. Reenviar pode duplicar a mensagem.",
      { confirmLabel: "Reenviar mesmo assim", cancelLabel: "Cancelar" }
    );
    if (!confirmou) {
      return;
    }
    return executarReenvio(grupo, participantId, true);
  }
  return executarReenvio(grupo, participantId, false);
}

async function copiarChaveDoOrganizador() {
  const grupo = getGrupoSelecionado();
  if (!grupo?.adminToken) {
    return;
  }
  try {
    await navigator.clipboard.writeText(
      `Identificador: ${grupo.serverId}\nChave: ${grupo.adminToken}`
    );
    showToast("Chave copiada. Guarde-a para abrir o grupo em outro navegador.", "success");
  } catch (erro) {
    console.error("Não foi possível copiar a chave.", erro);
    showToast("Não foi possível copiar a chave do organizador.", "error");
  }
}

async function recuperarGrupoNoNavegador() {
  const erroRecuperar = document.getElementById("erroRecuperar");
  const id = document.getElementById("recuperarId").value.trim();
  const token = document.getElementById("recuperarToken").value.trim();
  if (!id || !token) {
    erroRecuperar.textContent = "Informe o identificador e a chave do organizador.";
    return;
  }
  try {
    const remoto = await api(`/api/groups/${encodeURIComponent(id)}`, { token });
    let grupo = state.grupos.find(item => item.serverId === remoto.id || item.id === remoto.id);
    if (!grupo) {
      grupo = criarGrupoLocal(remoto.name);
      state.grupos.push(grupo);
    }
    grupo.id = remoto.id;
    grupo.serverId = remoto.id;
    grupo.adminToken = token;
    aplicarGrupoRemoto(grupo, remoto);
    state.grupoSelecionado = grupo.id;
    salvarEstado();
    document.getElementById("recuperarToken").value = "";
    erroRecuperar.textContent = "";
    renderizarListaGrupos();
    renderizarGrupoAtual();
    if (grupo.drawn) {
      await acompanharEnvio(grupo);
    }
    showToast("Grupo recuperado neste navegador.", "success");
  } catch (erro) {
    erroRecuperar.textContent = erro.message;
  }
}

function tratarImagemDoGrupo(evento) {
  const arquivo = evento.target.files?.[0];
  const grupo = getGrupoSelecionado();
  if (!grupo) {
    return;
  }
  if (!arquivo) {
    atualizarStatusImagem(grupo);
    return;
  }
  atualizarStatusImagem(grupo, `Imagem selecionada: ${arquivo.name}`);
  if (!String(arquivo.type || "").startsWith("image/")) {
    showToast("Selecione um arquivo de imagem válido.", "warning");
    evento.target.value = "";
    atualizarStatusImagem(grupo);
    return;
  }
  if (arquivo.size > 5 * 1024 * 1024) {
    showToast("A imagem deve ter até 5 MB para ser armazenada.", "warning");
    evento.target.value = "";
    atualizarStatusImagem(grupo);
    return;
  }

  const leitor = new FileReader();
  leitor.onload = () => {
    if (typeof leitor.result !== "string" || !leitor.result) {
      showToast("Não foi possível aplicar a imagem selecionada.", "error");
      evento.target.value = "";
      atualizarStatusImagem(getGrupoSelecionado());
      return;
    }
    const imagem = new Image();
    imagem.onload = () => {
      grupo.imagemFundo = leitor.result;
      nomesImagensAplicadas.set(grupo.id, arquivo.name);
      const salvo = salvarEstado();
      renderizarImagemDeFundo();
      if (getGrupoSelecionado()?.id === grupo.id) {
        atualizarStatusImagem(grupo);
      }
      evento.target.value = "";
      showToast(
        salvo
          ? `Imagem aplicada: ${arquivo.name}`
          : "A imagem foi aplicada nesta sessão, mas não foi possível salvá-la neste navegador.",
        salvo ? "success" : "warning"
      );
    };
    imagem.onerror = () => {
      console.error("A imagem selecionada não pôde ser decodificada.");
      evento.target.value = "";
      atualizarStatusImagem(getGrupoSelecionado());
      showToast("Não foi possível aplicar a imagem selecionada.", "error");
    };
    imagem.src = leitor.result;
  };
  leitor.onerror = () => {
    console.error("Não foi possível ler a imagem selecionada.");
    evento.target.value = "";
    atualizarStatusImagem(getGrupoSelecionado());
    showToast("Não foi possível ler a imagem selecionada.", "error");
  };
  try {
    leitor.readAsDataURL(arquivo);
  } catch (erro) {
    console.error("Não foi possível iniciar a leitura da imagem.", erro);
    evento.target.value = "";
    atualizarStatusImagem(getGrupoSelecionado());
    showToast("Não foi possível ler a imagem selecionada.", "error");
  }
}

function removerImagemDoGrupo() {
  const grupo = getGrupoSelecionado();
  if (!grupo || acaoEmAndamento) {
    return;
  }
  if (!grupo.imagemFundo) {
    showToast("Nenhuma imagem de fundo encontrada.", "warning");
    return;
  }
  grupo.imagemFundo = null;
  nomesImagensAplicadas.delete(grupo.id);
  inputImagem.value = "";
  const salvo = salvarEstado();
  renderizarImagemDeFundo();
  atualizarStatusImagem(grupo);
  showToast(
    salvo ? "Imagem de fundo removida" : "Imagem removida nesta sessão, mas não foi possível salvar a alteração.",
    salvo ? "success" : "warning"
  );
}

function inicializarEventos() {
  const listaGrupos = document.getElementById("listaGrupos");
  const formGrupo = document.getElementById("formGrupo");
  const nomeGrupoInput = document.getElementById("nomeGrupo");
  const cancelarGrupoButton = document.getElementById("cancelarGrupo");
  const grupoButton = document.getElementById("novoGrupo");

  nomeInput.addEventListener("keydown", evento => {
    if (evento.key === "Enter") {
      evento.preventDefault();
      adicionarParticipante();
    }
  });
  emailInput.addEventListener("keydown", evento => {
    if (evento.key === "Enter") {
      evento.preventDefault();
      adicionarParticipante();
    }
  });
  nomeInput.addEventListener("input", () => {
    document.getElementById("erroParticipante").textContent = "";
  });
  emailInput.addEventListener("input", () => {
    document.getElementById("erroParticipante").textContent = "";
  });
  add.addEventListener("click", () => {
    adicionarParticipante();
  });
  lista.addEventListener("click", evento => {
    const botaoEditar = evento.target.closest(".editar-participante");
    if (botaoEditar) {
      editarParticipante(Number(botaoEditar.dataset.index));
      return;
    }
    const botaoRemover = evento.target.closest(".remover-participante");
    if (botaoRemover) {
      removerParticipante(Number(botaoRemover.dataset.index));
    }
  });

  modalPrimario.addEventListener("click", () => {
    if (!modalAtivo) {
      return;
    }
    if (!modalCampos.hidden) {
      closeModal({ ok: true });
      return;
    }
    closeModal(true);
  });
  modalSecundario.addEventListener("click", () => {
    closeModal(false);
  });
  modalRoot.addEventListener("click", evento => {
    if (!modalAtivo?.dismissible) {
      return;
    }
    if (evento.target?.dataset?.modalDismiss === "true" || evento.target?.closest?.("[data-modal-dismiss='true']")) {
      closeModal(false);
    }
  });
  document.addEventListener("keydown", evento => {
    if (evento.key !== "Escape" || !modalAtivo) {
      return;
    }
    if (!modalAtivo.dismissible) {
      return;
    }
    closeModal(false);
  });
  lista.addEventListener("input", evento => {
    const input = evento.target.closest(".email-participante-input");
    if (!input) {
      return;
    }
    input.removeAttribute("aria-invalid");
    document.getElementById("erroParticipante").textContent = "";
    const nome = participantes[Number(input.dataset.index)];
    const grupo = getGrupoSelecionado();
    if (!nome || !grupo || grupo.drawn) {
      return;
    }
    emails.set(nome, input.value.trim());
    sincronizarEstadoDoGrupo();
    salvarEstado();
    botaoSortear.disabled = acaoEmAndamento || !emailsProntos();
    renderizarCartas(grupo);
    if (participantes.length >= 2 && emailsProntos()) {
      progressoSorteio.textContent = `${participantes.length} participantes. Grupo pronto para o sorteio.`;
    } else if (participantes.length >= 2) {
      progressoSorteio.textContent = "Informe um e-mail válido e exclusivo para cada participante.";
    }
  });
  lista.addEventListener("change", evento => {
    const input = evento.target.closest(".email-participante-input");
    if (!input) {
      return;
    }
    const grupo = getGrupoSelecionado();
    const nome = participantes[Number(input.dataset.index)];
    const participantId = grupo?.participantIds?.[nome];
    if (!grupo?.serverId || !participantId || grupo.drawn) {
      return;
    }
    const email = input.value.trim();
    if (!emailValido(email)) {
      showValidationModal("E-mail inválido", `Informe um e-mail válido para ${nome}.`);
      return;
    }
    api(`/api/groups/${grupo.serverId}/participants/${participantId}`, {
      method: "PATCH",
      token: grupo.adminToken,
      body: { email },
    })
      .then(remoto => {
        aplicarGrupoRemoto(grupo, remoto);
        salvarEstado();
      })
      .catch(erro => {
        showToast(erro.message, "error");
      });
  });
  botaoSortear.addEventListener("click", () => {
    iniciarSorteio();
  });
  listaFalhas.addEventListener("click", evento => {
    const botao = evento.target.closest(".botao-reenviar");
    if (!botao) {
      return;
    }
    reenviarFalha(botao.dataset.participantId, botao.dataset.status);
  });
  listaGrupos.addEventListener("click", evento => {
    const botao = evento.target.closest("button[data-acao]");
    if (!botao || acaoEmAndamento) {
      return;
    }
    const { acao, id } = botao.dataset;
    if (acao === "selecionar") {
      selecionarGrupo(id);
    } else if (acao === "editar") {
      iniciarEdicaoDeGrupo(id);
    } else if (acao === "excluir") {
      excluirGrupo(id);
    }
  });
  formGrupo.addEventListener("submit", salvarGrupo);
  nomeGrupoInput.addEventListener("input", () => {
    document.getElementById("erroGrupo").textContent = "";
  });
  cancelarGrupoButton.addEventListener("click", resetarFormularioGrupo);
  grupoButton.addEventListener("click", () => {
    resetarFormularioGrupo();
    document.getElementById("nomeGrupo").focus();
  });
  document.getElementById("removerImagem").addEventListener("click", removerImagemDoGrupo);
  inputImagem.addEventListener("change", tratarImagemDoGrupo);
  botaoCopiarChave.addEventListener("click", () => {
    copiarChaveDoOrganizador();
  });
  document.getElementById("recuperarGrupo").addEventListener("click", () => {
    recuperarGrupoNoNavegador();
  });
  botaoEmbaralhar.addEventListener("click", () => {
    embaralharCartasManualmente();
  });
  botaoResetarRevelacao.addEventListener("click", () => {
    resetarRevelacaoVisual();
  });
  gradeCartas.addEventListener("click", evento => {
    const carta = evento.target.closest(".carta-participante.interativa");
    if (!carta || cartasEmbaralhando || acaoEmAndamento) {
      return;
    }
    revelarCarta(carta.dataset.participantId).catch(erro => {
      showToast(erro.message || "Não foi possível revelar a carta.", "error");
    });
  });
  gradeCartas.addEventListener("keydown", evento => {
    if (evento.key !== "Enter" && evento.key !== " ") {
      return;
    }
    const carta = evento.target.closest(".carta-participante.interativa");
    if (!carta || cartasEmbaralhando || acaoEmAndamento) {
      return;
    }
    evento.preventDefault();
    revelarCarta(carta.dataset.participantId).catch(erro => {
      showToast(erro.message || "Não foi possível revelar a carta.", "error");
    });
  });
  if (typeof ResizeObserver === "function") {
    const observadorPalco = new ResizeObserver(() => {
      if (cartasEmbaralhando) {
        return;
      }
      aplicarLayoutCartas();
    });
    observadorPalco.observe(palcoCartas);
  } else if (typeof window.addEventListener === "function") {
    window.addEventListener("resize", () => {
      if (!cartasEmbaralhando) {
        aplicarLayoutCartas();
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  carregarEstado();
  inicializarEventos();
  renderizarListaGrupos();
  renderizarGrupoAtual();
  reconciliarComServidor();
  verificarDisponibilidadeDoBackend();
});
