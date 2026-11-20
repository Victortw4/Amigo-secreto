function classifySendError(error) {
  const command = String(error?.command || "").toUpperCase();
  const code = error?.code;
  const responseCode = Number(error?.responseCode || 0);

  if (command === "DATA" || command === "." || command === "END") {
    return "uncertain";
  }
  if (code === "ETIMEDOUT" || code === "ECONNRESET" || code === "ESOCKET") {
    if (!command || command === "CONN" || command === "AUTH" || command === "API") {
      return "failed";
    }
    return "uncertain";
  }
  if (responseCode >= 400 && responseCode < 500) {
    return "pending";
  }
  if (responseCode >= 500) {
    return "failed";
  }
  if (["ECONNECTION", "EAUTH", "EDNS", "ENOTFOUND", "EENVELOPE", "EMESSAGE"].includes(code)) {
    return "failed";
  }
  return "uncertain";
}

function createDeliveryService({ store, mailer }) {
  let running = false;
  let again = false;
  let current = Promise.resolve();

  async function handle(job) {
    try {
      await mailer.send({
        to: job.email,
        participantName: job.participantName,
        groupName: job.groupName,
        secretName: job.secretName,
      });
      store.completeSend(job.deliveryId, job.claimId);
    } catch (error) {
      store.finishAttempt(
        job.deliveryId,
        job.claimId,
        classifySendError(error),
        error instanceof Error ? error.message : "Falha no envio."
      );
    }
  }

  function processQueue() {
    if (running) {
      again = true;
      return current;
    }

    running = true;
    current = (async () => {
      try {
        do {
          again = false;
          let job = store.claimNextPending();
          while (job) {
            await handle(job);
            job = store.claimNextPending();
          }
        } while (again);
      } finally {
        running = false;
      }
    })();
    current.catch(error => {
      console.error("Falha na fila de envio.", error);
    });
    return current;
  }

  return {
    processQueue,
    schedule: processQueue,
    recoverInterrupted() {
      return store.recoverInterrupted();
    },
  };
}

module.exports = { classifySendError, createDeliveryService };
