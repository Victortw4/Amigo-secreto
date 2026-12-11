(function () {
  // Origem HTTPS do Node, sem caminho e sem barra final.
  // Deixe vazio até o backend publicado existir. O Client.js recusa o
  // GitHub Pages nessa situação em vez de chamar o próprio domínio.
  const API_PUBLICA = "https://xhtml-floors-suggesting-thompson.trycloudflare.com";
  var host = window.location.hostname;
  var base = host === "victortw4.github.io" ? API_PUBLICA : "";
  window.AMIGO_SECRETO_API_BASE = String(base || "").replace(/\/+$/, "");
})();
