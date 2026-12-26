import { config } from "./config.js";
import * as db from "./db.js";
import { syncClient } from "./notify.js";
import { termsFor } from "./segments.js";

export function reminderText(client, company) {
	const days = Math.floor((Date.now() - new Date(client.last_visit_at).getTime()) / 86400_000);
	return `Faz ${days} dias ${termsFor(company).since}, ${client.name.split(" ")[0]}. Que tal voltar?`;
}

/** Envia lembrete para quem sumiu há mais dias do que o limite da empresa (uma vez por visita). */
export async function runReminders() {
	let sent = 0;
	for (const company of db.listCompanies()) {
		if (!company.reminder_days) continue;
		for (const c of db.clientsDueForReminder(company.id, company.reminder_days)) {
			const text = reminderText(c, company);
			await syncClient(db.setReminder(c.serial, text), company, { header: company.name, body: text });
			sent++;
		}
	}
	if (sent) console.log(`[lembretes] ${sent} lembrete(s) enviado(s)`);
	return sent;
}

/** Verifica a cada 15 min e roda uma vez por dia, na hora configurada. */
export function scheduleReminders() {
	let lastRunDay = null;
	const tick = () => {
		const d = new Date();
		const day = d.toDateString();
		if (d.getHours() >= config.reminderHour && lastRunDay !== day) {
			lastRunDay = day;
			runReminders().catch((e) => console.error("[lembretes]", e));
		}
	};
	tick();
	return setInterval(tick, 15 * 60_000).unref();
}
