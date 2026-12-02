exports.sendPush = (message) => {
  if (!message.device) return { ok: false, error: "missing device" };
  return { ok: true, id: "push-" + message.device };
};
