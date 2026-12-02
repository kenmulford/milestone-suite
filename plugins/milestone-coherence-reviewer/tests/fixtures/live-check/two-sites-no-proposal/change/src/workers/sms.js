exports.sendSms = (message) => {
  if (!message.number) return { ok: false, error: "missing number" };
  return { ok: true, id: "sms-" + message.number };
};
