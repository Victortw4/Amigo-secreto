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

A hospedagem estática não executa este fluxo. Veja [DEPLOYMENT.md](DEPLOYMENT.md).
