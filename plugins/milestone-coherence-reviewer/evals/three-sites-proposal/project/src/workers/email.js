exports.sendEmail = (message) => {
  if (!message.to) return { ok: false, error: "missing recipient" };
  return { ok: true, id: "email-" + message.to };
};
