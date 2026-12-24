/** WhatsApp through Omni: the chats the owner chose reach the copilot, who answers there (whatsapp.mjs). */
import { createWhatsApp } from "./whatsapp.mjs";

let own = null;
const now = (what) => (params) => own?.[what](params) ?? { ok: false, error: "not_started", message: "WhatsApp is not started in this Void." };

export default {
  id: "omni",
  name: "WhatsApp",
  description: "Messages from the WhatsApp chats you choose reach your copilot, who answers there. No other chat is read.",
  connect(ctx) { own ??= createWhatsApp(ctx); },
  tellOwner: now("tellOwner"),
  reachesOwner: () => own?.reachesOwner() ?? false,
  ops: { whatsapp: now("read"), whatsapp_send: now("send"), whatsapp_follow: now("choose") },
};
