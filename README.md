# Amigo Secreto

Sorteio presencial com cartas animadas e envio individual dos resultados por e-mail.

Abra o site pelo servidor Node.js (`npm start`). A página mantém o layout em três
colunas: grupos à esquerda, a experiência de cartas no centro e participantes à
direita. O sorteio e os pares ficam no servidor; cada pessoa recebe o resultado
no próprio e-mail. Na festa, as cartas revelam o amigo secreto um a um.

## Revelação presencial

- Após o sorteio, as cartas embaralham e se organizam no palco.
- Só o nome do participante aparece na frente da carta.
- Ao clicar (ou pressionar Enter/Espaço) na própria carta, o organizador solicita
  apenas aquele resultado ao servidor e a carta gira em 3D.
- O estado de revelação é salvo no servidor (`revealed_at`) e sobrevive a
  atualizar a página; “Reiniciar revelação” fecha as cartas sem alterar o
  sorteio nem reenviar e-mails.

O GitHub Pages publica a página. O sorteio e os e-mails continuam no Node; `config.js` aponta a URL HTTPS da API. Veja [DEPLOYMENT.md](DEPLOYMENT.md). Para subir o processo local e restabelecer o site depois de uma queda de energia, reinício do computador ou interrupção do servidor, siga [Como iniciar e recuperar o servidor](#como-iniciar-e-recuperar-o-servidor).

## Como iniciar e recuperar o servidor

O frontend publicado no GitHub Pages só usa cadastro, sorteio e e-mail enquanto o backend desta máquina estiver no ar e acessível por HTTPS. Esta seção descreve como iniciar os dois processos e o que fazer quando o computador desliga ou o servidor é interrompido.

### Arquitetura atual

- O frontend está publicado no GitHub Pages, em `https://victortw4.github.io/Amigo-secreto/`.
- O backend é executado localmente com Node.js (`npm start`, que roda `node server.js`).
- O banco de dados é SQLite, no arquivo `data/amigo-secreto.sqlite` (ou no caminho de `DATABASE_PATH` no `.env`).
- O envio de e-mails usa o SMTP do Gmail (`smtp.gmail.com`) através do Nodemailer. As credenciais ficam só no `.env` do processo Node.
- O Cloudflare Quick Tunnel publica o backend local em uma URL HTTPS terminada em `trycloudflare.com`.
- O computador precisa permanecer ligado e conectado à internet. Se ele desligar, dormir sem rede ou se um dos terminais for encerrado, o site publicado deixa de alcançar o backend.

`config.js` só aplica `API_PUBLICA` quando o hostname é `victortw4.github.io`. Em `localhost` e `127.0.0.1`, `npm start` atende a página e a API na mesma origem.

### Pré-requisitos

- Windows.
- Node.js 22.13.1 ou superior. O `package.json` declara `engines.node` como `>=22.13.0`, pelo módulo `node:sqlite`. Em [DEPLOYMENT.md](DEPLOYMENT.md) esta máquina está registrada com o Node 22.13.1 instalado pelo nvm e com o Node 20.19.4 como padrão do terminal. O 20.19.4 não tem `node:sqlite`. Se `node -v` mostrar uma versão anterior à 22.13, execute `nvm use 22.13.1` naquele terminal antes de `npm start`.
- Dependências instaladas com `npm install` na raiz do projeto.
- Arquivo `.env` configurado a partir de `.env.example`. A lista de variáveis está em [DEPLOYMENT.md](DEPLOYMENT.md). O `.env` não entra no Git.
- Cloudflare Tunnel instalado. Nesta máquina o executável é `C:\Program Files (x86)\cloudflared\cloudflared.exe`.

### Inicialização do sistema

São dois terminais, os dois na raiz do projeto, e os dois precisam permanecer abertos enquanto o site publicado estiver em uso.

**Terminal 1 — Backend**

```powershell
nvm use 22.13.1
npm start
```

O `nvm use` só é necessário quando `node -v` não for 22.13.1 ou superior. O servidor escuta na porta definida por `PORT` no `.env`; o valor deste projeto é `3000`. A linha esperada no terminal é `Amigo Secreto disponível em http://localhost:3000`.

**Terminal 2 — Cloudflare Tunnel**

```powershell
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://localhost:3000
```

O Cloudflare exibe uma URL HTTPS terminada em `trycloudflare.com`. Esse é o endereço público do backend. O Quick Tunnel costuma gerar outra URL cada vez que o comando é iniciado. O terminal precisa permanecer aberto: fechar a janela encerra o túnel.

### Configuração da URL pública

O arquivo `config.js` contém a configuração `API_PUBLICA`: a origem HTTPS do Node, sem caminho e sem barra final.

```javascript
const API_PUBLICA = "https://SEU-ENDERECO.trycloudflare.com";
```

Quando o Quick Tunnel gerar uma URL diferente da que já está em `API_PUBLICA`:

1. Atualizar `API_PUBLICA` com a URL nova.
2. Salvar o arquivo.
3. Fazer commit somente de `config.js` e push para `main`:

```powershell
git add config.js
git commit -m "Atualiza a URL pública da API."
git push origin main
```

4. Aguardar a publicação do GitHub Pages. O cache observado no site foi de cerca de 10 minutos; se a página antiga continuar aparecendo, force a atualização no navegador.

Se a URL permanecer igual à que já está em `config.js`, não é necessário publicar novamente.

### Teste de funcionamento

Abra no navegador, trocando o endereço pelo que o túnel acabou de mostrar:

```text
https://SEU-ENDERECO.trycloudflare.com/api/health
```

A resposta JSON de `GET /api/health` deve trazer:

- `ok: true`
- `smtpConfigured: true`
- `node` com a versão do Node.js do processo (22.13.1 ou superior)

`smtpConfigured` fica `true` quando `SMTP_HOST` e `MAIL_FROM` existem no `.env`. A resposta não inclui senha, usuário nem pares do sorteio.

Em seguida abra `https://victortw4.github.io/Amigo-secreto/` e cadastre um grupo de teste. Só faça um sorteio real depois que esse cadastro funcionar.

### Recuperação após queda de energia

1. Ligar o computador e confirmar que ele está conectado à internet.
2. Abrir o Cursor e o projeto.
3. Iniciar o backend com `npm start` (no Node 22.13.1 ou superior, como na inicialização acima).
4. Abrir outro terminal.
5. Iniciar o Cloudflare Tunnel com o comando da seção do Terminal 2.
6. Verificar a URL HTTPS gerada, terminada em `trycloudflare.com`.
7. Atualizar `config.js` e publicar novamente na `main`, caso a URL tenha mudado. Se for a mesma, pule este passo.
8. Testar `/api/health` na URL atual do túnel.
9. Testar o site publicado e o cadastro de um grupo.

### Persistência e segurança dos dados

- Não apagar a pasta `data/`.
- Não excluir nem recriar o banco SQLite (`data/amigo-secreto.sqlite`, nem os arquivos auxiliares `-wal` e `-shm` se existirem).
- Não publicar ou compartilhar o arquivo `.env`. Ele está no `.gitignore`.
- Não armazenar credenciais SMTP no frontend. `config.js` e `Client.js` não levam senha, usuário nem host SMTP.
- Fazer backups periódicos do banco SQLite, incluindo o arquivo principal e os auxiliares `-wal` e `-shm` quando estiverem presentes.
- Não encerrar os terminais do backend e do túnel enquanto o sistema estiver sendo utilizado.

### Solução de problemas

**Erro EADDRINUSE**

A porta 3000 já está em uso. O `server.js` não trata esse erro: o processo do Node encerra com `EADDRINUSE`. Identifique o processo antes de encerrá-lo:

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen |
Select-Object LocalAddress, LocalPort, OwningProcess
```

**Comando cloudflared não reconhecido**

O executável não está no `PATH` deste ambiente. Execute diretamente pelo caminho completo:

```powershell
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" --version
```

Use o mesmo caminho no comando `tunnel --url` da inicialização.

**Site publicado informa API não configurada ou indisponível**

No GitHub Pages, `Client.js` mostra “A API não está configurada para o site publicado” quando `API_PUBLICA` está vazia, e “O servidor da API não está disponível” ou “Não foi possível conectar ao servidor” quando o backend ou o túnel não respondem.

Verifique se `API_PUBLICA` está preenchida com a URL HTTPS atual do Quick Tunnel, sem barra no final, e se o GitHub Pages já publicou essa alteração. Confirme também que os dois terminais continuam abertos e que `/api/health` responde nessa mesma URL.

**SMTP não configurado**

Se `/api/health` devolver `smtpConfigured: false`, ou se o terminal do backend mostrar “SMTP não configurado”, confira no `.env` local se `SMTP_HOST` e `MAIL_FROM` estão preenchidos. As demais variáveis SMTP deste projeto são `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER` e `SMTP_PASS`. Não copie esses valores para o chat, para `config.js` nem para o repositório. O sorteio ainda é gravado; os envios ficam pendentes até o SMTP estar configurado e o reenvio ser feito no painel.
