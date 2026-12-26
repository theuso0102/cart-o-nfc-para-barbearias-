import { sendNotification, setVapidDetails } from "web-push";
import { config } from "./config.js";
import * as db from "./db.js";

let ready = false;
function init() {
	if (!ready) {
		setVapidDetails(config.webPush.subject, config.webPush.publicKey, config.webPush.privateKey);
		ready = true;
	}
}

/** Manda um aviso para todos os navegadores em que o cliente ativou os avisos. */
export async function notify(client, company, { header, body }) {
	const subs = db.webPushSubscriptions(client.serial);
	if (!subs.length) return { sent: 0 };
	init();
	const payload = JSON.stringify({ title: header, body, url: `/cartao/${client.serial}`, icon: `/e/${company.slug}/imagem/icone.png` });
	let sent = 0;
	await Promise.all(
		subs.map(async (s) => {
			try {
				await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400 });
				sent++;
			} catch (e) {
				// 404/410: o cliente desinstalou ou bloqueou os avisos.
				if (e.statusCode === 404 || e.statusCode === 410) db.removeWebPush(s.endpoint);
				else console.error("[webpush]", e.statusCode, e.body || e.message);
			}
		}),
	);
	return { sent };
}
