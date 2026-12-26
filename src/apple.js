import fs from "node:fs";
import http2 from "node:http2";
import { PKPass } from "passkit-generator";
import { config } from "./config.js";
import * as db from "./db.js";
import { textOn } from "./branding.js";
import { termsFor } from "./segments.js";

let certificates;
function loadCertificates() {
	if (!certificates) {
		const a = config.apple;
		certificates = {
			wwdr: fs.readFileSync(a.wwdrPath),
			signerCert: fs.readFileSync(a.signerCertPath),
			signerKey: fs.readFileSync(a.signerKeyPath),
			signerKeyPassphrase: a.signerKeyPassphrase,
		};
	}
	return certificates;
}

function loadImages(company) {
	const files = {};
	for (const n of ["icon", "icon@2x", "icon@3x", "logo", "logo@2x", "logo@3x"]) {
		files[`${n}.png`] = db.getImage(company.id, `passe-${n}.png`);
	}
	return files;
}

export function rewardLabel(client, company) {
	const n = client.rewards_available;
	if (n === 0) return company.reward_text;
	return n === 1 ? `${company.reward_text} liberado!` : `${n}x ${company.reward_text} liberados!`;
}

export function stampsLabel(client, company) {
	return `${client.stamps} de ${company.stamps_for_reward}`;
}

/** Monta o pass.json do cliente (exportado para testes). */
export function passJson(client, company) {
	const a = config.apple;
	const json = {
		formatVersion: 1,
		passTypeIdentifier: a.passTypeIdentifier,
		teamIdentifier: a.teamIdentifier,
		serialNumber: client.serial,
		organizationName: company.name,
		description: `Cartão fidelidade ${company.name}`,
		// A logo já traz o nome, por isso o passe não usa logoText.
		backgroundColor: company.card_color,
		foregroundColor: textOn(company.card_color),
		labelColor: company.accent_color,
		sharingProhibited: true,
	};
	// A Apple só aceita web service em HTTPS. Sem ele o passe funciona, mas não se atualiza sozinho.
	if (config.publicUrl.startsWith("https://")) {
		json.authenticationToken = client.auth_token;
		json.webServiceURL = `${config.publicUrl}/apple`;
	}
	return json;
}

export function buildPass(client, company) {
	const t = termsFor(company);
	const pass = new PKPass(
		{ ...loadImages(company), "pass.json": Buffer.from(JSON.stringify(passJson(client, company))) },
		loadCertificates(),
	);
	pass.type = "storeCard";

	pass.headerFields.push({
		key: "faltam",
		label: "FALTAM",
		value: String(Math.max(company.stamps_for_reward - client.stamps, 1)),
	});
	pass.primaryFields.push({
		key: "carimbos",
		label: t.many.toUpperCase(),
		value: stampsLabel(client, company),
		changeMessage: `${t.done} Agora você tem %@.`,
	});
	pass.secondaryFields.push({ key: "cliente", label: "CLIENTE", value: client.name });
	pass.secondaryFields.push({
		key: "premio",
		label: "PRÊMIO",
		value: rewardLabel(client, company),
		changeMessage: "%@",
	});

	pass.backFields.push({
		key: "mensagem",
		label: "Recado",
		value: client.message || `Junte ${company.stamps_for_reward} ${t.many} e ganhe: ${company.reward_text}.`,
		changeMessage: "%@",
	});
	pass.backFields.push({ key: "visitas", label: `Total de ${t.many}`, value: String(client.total_visits) });
	if (company.address) pass.backFields.push({ key: "endereco", label: "Endereço", value: company.address });
	if (company.phone) pass.backFields.push({ key: "telefone", label: "Telefone / WhatsApp", value: company.phone });
	if (company.instagram) pass.backFields.push({ key: "instagram", label: "Instagram", value: company.instagram });
	pass.backFields.push({
		key: "regras",
		label: "Como funciona",
		value: `Mostre o QR code ao ${t.staff} a cada ${t.one}. Com ${company.stamps_for_reward} ${t.many} você ganha: ${company.reward_text}.`,
	});

	pass.setBarcodes({
		message: client.serial,
		format: "PKBarcodeFormatQR",
		messageEncoding: "iso-8859-1",
		altText: `Mostre ao ${t.staff}`,
	});

	if (company.latitude !== null && company.longitude !== null) {
		pass.setLocations({
			latitude: company.latitude,
			longitude: company.longitude,
			relevantText: "Você está perto. Passe aqui e junte mais um carimbo!",
			maxDistance: 300,
		});
	}

	return pass.getAsBuffer();
}

// ---------- Push de atualização (APNs) ----------

/**
 * Avisa os iPhones que têm o passe instalado para buscar a versão nova.
 * O payload é vazio: o aparelho chama o nosso web service e baixa o passe atualizado.
 */
export async function pushUpdate(serial) {
	const tokens = db.applePushTokens(serial);
	if (!tokens.length) return { sent: 0 };
	const a = config.apple;
	const session = http2.connect(a.apnsHost, {
		cert: fs.readFileSync(a.signerCertPath),
		key: fs.readFileSync(a.signerKeyPath),
		passphrase: a.signerKeyPassphrase,
	});
	session.on("error", (e) => console.error("[apns] erro de conexão:", e.message));

	const sendOne = (token) =>
		new Promise((resolve) => {
			const req = session.request({
				":method": "POST",
				":path": `/3/device/${token}`,
				"apns-topic": a.passTypeIdentifier,
				"content-type": "application/json",
			});
			let status = 0;
			let body = "";
			req.on("response", (h) => (status = h[":status"]));
			req.on("data", (d) => (body += d));
			req.on("end", () => {
				if (status === 410 || (status === 400 && body.includes("BadDeviceToken"))) {
					db.removePushToken(token);
				} else if (status !== 200) {
					console.error(`[apns] ${status} para token ${token.slice(0, 8)}…: ${body}`);
				}
				resolve(status === 200);
			});
			req.on("error", (e) => {
				console.error("[apns]", e.message);
				resolve(false);
			});
			req.end("{}");
		});

	try {
		const results = await Promise.all(tokens.map(sendOne));
		return { sent: results.filter(Boolean).length };
	} finally {
		session.close();
	}
}
