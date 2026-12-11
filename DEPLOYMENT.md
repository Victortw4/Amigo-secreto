# Implantação do Amigo Secreto

O site deixou de ser apenas arquivos estáticos. Grupos, o sorteio e o envio de
e-mails dependem de um processo Node.js com um arquivo SQLite em disco
persistente.

## O que o GitHub Pages não executa

O Pages publica `index.html`, `config.js`, `Client.js`, `Styles.css` e as imagens.
Ele não sobe o processo Node.js, não guarda o SQLite e não recebe a senha SMTP.

Publicar só `index.html`, `Client.js` e `Styles.css` deixa a tela no ar. Criar
grupo, sortear e enviar e-mail chamam a API Node em outro host. Sem a URL
HTTPS em `config.js`, o navegador no GitHub Pages não chama o próprio domínio
e mostra o erro de configuração.

## GitHub Pages e API separada

O Pages continua com os arquivos estáticos. O processo Node, o SQLite e o SMTP
ficam numa máquina que permanece no ar, com disco persistente e HTTPS na frente.

`config.js` define `API_PUBLICA` só quando o hostname é `victortw4.github.io`.
Em `localhost` e `127.0.0.1` a base fica vazia e o `npm start` usa a mesma origem.
A URL é a origem, por exemplo `https://api.seudominio`, sem caminho e sem barra
final. Página HTTPS não chama API em `http://`.

`ALLOWED_ORIGINS` lista as origens do navegador que podem ler a API. O valor
de produção é `https://victortw4.github.io`. O caminho `/Amigo-secreto` não entra
nessa lista. O preflight `OPTIONS` responde 204. A chave do organizador continua
no cabeçalho `Authorization`; origem permitida não dispensa essa chave.

O `.env` fica só no servidor. `config.js` não leva SMTP. O health devolve
`smtpConfigured` e não devolve senha, usuário nem pares.

## O que o servidor precisa

- Node.js **22.13 ou superior**, pelo módulo `node:sqlite`. No Node 22.13 ele
  ainda é experimental e pode avisar no log; mesmo assim é o recurso usado.
- Um processo que permanece no ar. Função serverless de curta duração não
  continua a fila de e-mails depois que a página fecha.
- Disco persistente e gravável para `DATABASE_PATH`. Disco efêmero de
  container apaga os pares e as chaves quando a instância reinicia.
- Saída para a internet nas portas SMTP (587 ou 465).
- HTTPS na frente do processo, com proxy reverso. O servidor escuta HTTP.

Nesta máquina o Node ativo no terminal é o 20.19.4, que não tem `node:sqlite`.
O Node 22.13.1 está instalado pelo nvm. Para desenvolver e testar:

```powershell
nvm use 22.13.1
node -v
npm install
npm test
npm start
```

`nvm use` muda o Node do terminal atual. Não é necessário alterar o padrão do
sistema para os outros projetos, mas o processo publicado tem de ser o 22.13
ou mais novo.

## Variáveis de ambiente

Copie `.env.example` para `.env`. O arquivo `.env` não deve ir para o
repositório.

| Variável | Função |
|---|---|
| `PORT` | Porta HTTP. Padrão: `3000`. |
| `DATABASE_PATH` | Caminho do SQLite. Use um volume persistente. |
| `SMTP_HOST` | Servidor SMTP. |
| `SMTP_PORT` | Porta. `587` para STARTTLS, `465` para TLS implícito. |
| `SMTP_SECURE` | `true` apenas quando a conexão já nasce em TLS (em geral porta 465). |
| `SMTP_USER` | Usuário SMTP. Vazio se o servidor não exige autenticação. |
| `SMTP_PASS` | Senha ou senha de aplicativo. Nunca coloque este valor no JavaScript. |
| `MAIL_FROM` | Remetente, por exemplo `Amigo Secreto <amigo@seudominio.com>`. |

Sem `SMTP_HOST` e `MAIL_FROM`, o sorteio é gravado e cada envio fica como
falha reenviável. Dá para configurar o SMTP depois e usar Reenviar no painel.

Exemplo genérico:

```env
PORT=3000
DATABASE_PATH=/var/lib/amigo-secreto/amigo-secreto.sqlite
SMTP_HOST=smtp.seudominio.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=amigo@seudominio.com
SMTP_PASS=senha-ou-app-password
MAIL_FROM="Amigo Secreto <amigo@seudominio.com>"
```

O provedor de e-mail precisa autorizar o remetente de `MAIL_FROM`. Em contas
Google, o habitual é uma senha de aplicativo com SMTP do Gmail; em outros
provedores, use o host SMTP que eles documentam. Não há credencial dentro de
`Client.js`.

## Publicar

O backend entra no ar antes do frontend. Não apague nem substitua o SQLite já
existente. Se os grupos reais estão em `data/amigo-secreto.sqlite`, copie esse
arquivo, o `-wal` e o `-shm` para o disco persistente e use esse caminho em
`DATABASE_PATH`.

1. Instale Node.js 22.13 ou superior na máquina que fica no ar.
2. Copie o projeto e execute `npm install`.
3. Crie o `.env` a partir de `.env.example`. Preencha `DATABASE_PATH`,
   `ALLOWED_ORIGINS=https://victortw4.github.io` e o SMTP. O `.env` não vai
   para o GitHub.
4. Inicie com `npm start`.
5. Coloque HTTPS na frente de `http://127.0.0.1:3000`. A URL pública é só a
   origem, sem caminho.
6. Confira `GET https://<api>/api/health`. A resposta tem `ok: true` e
   `smtpConfigured: true` quando host e remetente existem. Ela não devolve
   senha nem pares.
7. Confira o preflight:
   `OPTIONS https://<api>/api/groups` com
   `Origin: https://victortw4.github.io` responde 204 e
   `Access-Control-Allow-Origin`. Outra origem não recebe esse cabeçalho.
8. Reinicie o processo e confira de novo o health. Os grupos continuam no
   mesmo arquivo SQLite.
9. Só então preencha `API_PUBLICA` em `config.js` com `https://<api>` e
   publique o frontend no GitHub Pages da branch `main`.
10. No site `https://victortw4.github.io/Amigo-secreto/`, force a atualização
    (o cache visto foi de 10 minutos) e crie um grupo de teste. Não rode um
    sorteio de produção só para validar a conexão.

Enquanto `API_PUBLICA` estiver vazio, o Pages mostra que a API não está
configurada e não grava um grupo substituto no navegador.

O processo, ao subir, marca como incertos os envios que foram interrompidos no
meio e retoma os que ainda estão pendentes. Não é preciso deixar o navegador
aberto.

## Chave do organizador

Cada grupo recebe uma chave mostrada uma vez para cópia. O servidor guarda só
o hash SHA-256. Quem tem a chave administra o grupo, vê o painel de envio e
reenvia falhas. A chave não revela os pares na tela. Guarde o identificador e
a chave se for abrir o mesmo grupo em outro navegador, em "Recuperar grupo
neste navegador".

## Dados antigos do navegador

Grupos salvos só no `localStorage` continuam aparecendo. No sorteio, os
participantes e um sorteio local válido são enviados ao servidor. Depois disso
os pares deixam de ser gravados no navegador. Se o servidor rejeitar a cópia,
o cadastro local permanece.

## O que não versionar

`node_modules/`, `.env` e `data/` estão no `.gitignore`. O SQLite contém os
pares e os hashes das chaves.
