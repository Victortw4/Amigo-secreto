# Implantação do Amigo Secreto

O site deixou de ser apenas arquivos estáticos. Grupos, o sorteio e o envio de
e-mails dependem de um processo Node.js com um arquivo SQLite em disco
persistente.

## O que a hospedagem atual não faz

Não há configuração de Netlify, Vercel, GitHub Pages, Dockerfile ou outro
provedor neste repositório. O documento anterior tratava o projeto como site
estático: abrir `index.html` ou publicar os arquivos.

Essa forma de publicação **não executa** o sorteio nem o envio:

- não sobe o processo Node.js;
- não guarda o arquivo SQLite entre reinícios;
- não pode guardar a senha SMTP fora do navegador.

Publicar só `index.html`, `Client.js` e `Styles.css` deixa a tela no ar, mas
criar grupo, sortear e enviar e-mail falham ao chamar `/api`.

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

1. Instale Node.js 22.13 ou superior na máquina ou no serviço.
2. Copie o projeto e execute `npm install`.
3. Crie o diretório persistente do banco e aponte `DATABASE_PATH` para ele.
4. Preencha o `.env`.
5. Inicie com `npm start`.
6. Aponte o proxy HTTPS para `http://127.0.0.1:3000`.
7. Abra `https://seu-dominio/` e confira `https://seu-dominio/api/health`.
   A resposta indica `smtpConfigured: true` quando host e remetente existem.
   Ela não devolve senha nem pares.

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
