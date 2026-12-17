import fs from "node:fs";
import path from "node:path";
import http2 from "node:http2";
import { PKPass } from "passkit-generator";
import { config, ROOT } from "./config.js";
import * as db from "./db.js";

const ASSETS = path.join(ROOT, "assets", "pass");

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

function loadImages() {
	const files = {};
	for (const f of fs.readdirSync(ASSETS)) {
		if (f.endsWith(".png")) files[f] = fs.readFileSync(path.join(ASSETS, f));
	}
	return files;
}

export function rewardLabel(client) {
	const n = client.rewards_available;
	if (n === 0) return config.shop.rewardText;
	return n === 1 ? `${config.shop.rewardText} liberado!` : `${n}x ${config.shop.rewardText} liberados!`;
}

export function stampsLabel(client) {
	return `${client.stamps} de ${config.shop.stampsForReward}`;
}

/** Monta o pass.json do cliente (exportado para testes). */
export function passJson(client) {
	const s = config.shop;
	const a = config.apple;
	const json = {
		formatVersion: 1,
		passTypeIdentifier: a.passTypeIdentifier,
		teamIdentifier: a.teamIdentifier,
		serialNumber: client.serial,
		organizationName: s.name,
		description: `Cartão fidelidade ${s.name}`,
		logoText: s.name,
		backgroundColor: s.backgroundColor,
		foregroundColor: s.foregroundColor,
		labelColor: s.labelColor,
		sharingProhibited: true,
	};
	// A Apple só aceita web service em HTTPS. Sem ele o passe funciona, mas não se atualiza sozinho.
	if (config.publicUrl.startsWith("https://")) {
		json.authenticationToken = client.auth_token;
		json.webServiceURL = `${config.publicUrl}/apple`;
	}
	return json;
}

export function buildPass(client) {
	const s = config.shop;
	const pass = new PKPass(
		{ ...loadImages(), "pass.json": Buffer.from(JSON.stringify(passJson(client))) },
		loadCertificates(),
	);
	pass.type = "storeCard";

	pass.headerFields.push({
		key: "faltam",
		label: "FALTAM",
		value: String(s.stampsForReward - client.stamps),
	});
	pass.primaryFields.push({
		key: "cortes",
		label: "CORTES",
		value: stampsLabel(client),
		changeMessage: "Corte registrado! Agora você tem %@.",
	});
	pass.secondaryFields.push({ key: "cliente", label: "CLIENTE", value: client.name });
	pass.secondaryFields.push({
		key: "premio",
		label: "PRÊMIO",
		value: rewardLabel(client),
		changeMessage: "%@",
	});

	pass.backFields.push({
		key: "mensagem",
		label: "Recado da barbearia",
		value: client.message || `Junte ${s.stampsForReward} cortes e ganhe: ${s.rewardText}.`,
		changeMessage: "%@",
	});
	pass.backFields.push({ key: "visitas", label: "Total de cortes", value: String(client.total_visits) });
	if (s.address) pass.backFields.push({ key: "endereco", label: "Endereço", value: s.address });
	if (s.phone) pass.backFields.push({ key: "telefone", label: "Telefone / WhatsApp", value: s.phone });
	if (s.instagram) pass.backFields.push({ key: "instagram", label: "Instagram", value: s.instagram });
	pass.backFields.push({
		key: "regras",
		label: "Como funciona",
		value: `Mostre o QR code ao barbeiro a cada corte. Com ${s.stampsForReward} cortes você ganha: ${s.rewardText}.`,
	});

	pass.setBarcodes({
		message: client.serial,
		format: "PKBarcodeFormatQR",
		messageEncoding: "iso-8859-1",
		altText: "Mostre ao barbeiro",
	});

	if (s.latitude !== undefined && s.longitude !== undefined) {
		pass.setLocations({
			latitude: s.latitude,
			longitude: s.longitude,
			relevantText: s.nearbyText,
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
