const nodemailer = require("nodemailer");

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function createTextBody({ participantName, groupName, secretName }) {
  return `Olá, ${participantName}!

O sorteio do Amigo Secreto foi realizado!

Grupo: ${groupName}

Seu amigo secreto é:

${secretName}

Guarde essa informação e prepare sua surpresa!

Feliz Amigo Secreto! 🎁`;
}

function createHtmlBody({ participantName, groupName, secretName }) {
  const name = escapeHtml(participantName);
  const group = escapeHtml(groupName);
  const secret = escapeHtml(secretName);
  return `<!DOCTYPE html>
<html lang="pt-BR">
  <body style="margin:0;padding:0;background:#121218;color:#e4e4ef;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#121218;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#20202b;border:1px solid #353544;border-radius:16px;">
            <tr>
              <td style="padding:28px 24px;">
                <p style="margin:0 0 8px;color:#fbbf24;font-size:14px;">🎄 Amigo Secreto 🎁</p>
                <h1 style="margin:0 0 12px;font-size:26px;line-height:1.3;color:#e4e4ef;">Olá, ${name}!</h1>
                <p style="margin:0 0 12px;font-size:16px;line-height:1.5;color:#e4e4ef;">O sorteio do Amigo Secreto foi realizado no grupo <strong>${group}</strong>.</p>
                <p style="margin:0 0 8px;font-size:16px;line-height:1.5;color:#a6a6b5;">Seu amigo secreto é:</p>
                <p style="margin:0 0 16px;padding:18px 12px;border-radius:12px;background:#8b5cf6;color:#ffffff;font-size:24px;line-height:1.3;text-align:center;font-weight:700;">${secret}</p>
                <p style="margin:0 0 12px;font-size:16px;line-height:1.5;color:#e4e4ef;">Guarde essa informação e prepare sua surpresa!</p>
                <p style="margin:0;font-size:16px;line-height:1.5;color:#fbbf24;">Feliz Amigo Secreto! 🎁</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function createMailer({ transport, from }) {
  return {
    async send({ to, participantName, groupName, secretName }) {
      const text = createTextBody({ participantName, groupName, secretName });
      const html = createHtmlBody({ participantName, groupName, secretName });
      return transport.sendMail({
        from,
        to,
        subject: `🎁 Seu amigo secreto no grupo ${groupName}`,
        text,
        html,
      });
    },
  };
}

function smtpConfigured(env = process.env) {
  return Boolean(env.SMTP_HOST && env.MAIL_FROM);
}

function createMailerFromEnv(env = process.env) {
  if (!smtpConfigured(env)) {
    return createMailer({
      from: env.MAIL_FROM || "Amigo Secreto <nao-responda@localhost>",
      transport: {
        async sendMail() {
          const error = new Error(
            "O envio de e-mail não está configurado no servidor."
          );
          error.code = "EAUTH";
          error.command = "CONN";
          throw error;
        },
      },
    });
  }

  const port = Number(env.SMTP_PORT || 587);
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: env.SMTP_SECURE === "true" || port === 465,
    auth: env.SMTP_USER
      ? {
          user: env.SMTP_USER,
          pass: env.SMTP_PASS || "",
        }
      : undefined,
  });

  return createMailer({ transport, from: env.MAIL_FROM });
}

module.exports = {
  createHtmlBody,
  createMailer,
  createMailerFromEnv,
  createTextBody,
  smtpConfigured,
};
