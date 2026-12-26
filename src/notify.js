import { appleEnabled, googleEnabled, webPushEnabled } from "./config.js";
import * as apple from "./apple.js";
import * as google from "./google.js";
import * as webpush from "./webpush.js";

// Exposto para os testes poderem trocar por versões falsas.
export const adapters = { apple, google, webpush };

/**
 * Propaga uma mudança do cliente para os cartões já instalados.
 * Apple: um push faz o iPhone baixar o passe novo; os `changeMessage` dos campos
 * viram notificação. Google: atualiza o objeto e, se houver `notify`, manda mensagem.
 * Erros são só registrados: o carimbo já foi salvo no banco e o cartão se
 * atualiza na próxima sincronização.
 */
export async function syncClient(client, company, notify) {
	const result = {};
	const jobs = [];
	if (appleEnabled()) {
		jobs.push(
			adapters.apple
				.pushUpdate(client.serial)
				.then((r) => (result.apple = r))
				.catch((e) => {
					console.error("[apple]", e.message);
					result.apple = { error: e.message };
				}),
		);
	}
	if (googleEnabled()) {
		jobs.push(
			adapters.google
				.updateObject(client, company, notify)
				.then((r) => (result.google = r))
				.catch((e) => {
					console.error("[google]", e.message);
					result.google = { error: e.message };
				}),
		);
	}
	if (notify && webPushEnabled()) {
		jobs.push(
			adapters.webpush
				.notify(client, company, notify)
				.then((r) => (result.web = r))
				.catch((e) => {
					console.error("[webpush]", e.message);
					result.web = { error: e.message };
				}),
		);
	}
	await Promise.all(jobs);
	return result;
}
