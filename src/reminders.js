import { config } from "./config.js";
import * as db from "./db.js";
import { syncClient } from "./notify.js";

export function reminderText(client) {
	const days = Math.floor((Date.now() - new Date(client.last_visit_at).getTime()) / 86400_000);
	return config.reminders.message.replaceAll("{dias}", String(days)).replaceAll("{nome}", client.name.split(" ")[0]);
}

/** Envia lembrete para quem está há REMINDER_DAYS dias sem cortar (uma vez por visita). */
export async function runReminders() {
	if (!config.reminders.days) return 0;
	const due = db.clientsDueForReminder(config.reminders.days);
	for (const c of due) {
		const text = reminderText(c);
		const updated = db.setReminder(c.serial, text);
		await syncClient(updated, { header: config.shop.name, body: text });
	}
	if (due.length) console.log(`[lembretes] ${due.length} lembrete(s) enviado(s)`);
	return due.length;
}

/** Verifica a cada 15 min e roda uma vez por dia, na hora configurada. */
export function scheduleReminders() {
	let lastRunDay = null;
	const tick = () => {
		const d = new Date();
		const day = d.toDateString();
		if (d.getHours() >= config.reminders.hour && lastRunDay !== day) {
			lastRunDay = day;
			runReminders().catch((e) => console.error("[lembretes]", e));
		}
	};
	tick();
	return setInterval(tick, 15 * 60_000).unref();
}
