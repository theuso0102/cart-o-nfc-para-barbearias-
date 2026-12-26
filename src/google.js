import fs from "node:fs";
import jwt from "jsonwebtoken";
import { GoogleAuth } from "google-auth-library";
import { config } from "./config.js";
import { rewardLabel, stampsLabel } from "./apple.js";
import { termsFor } from "./segments.js";

const API = "https://walletobjects.googleapis.com/walletobjects/v1";

let credentials;
let auth;
function creds() {
	credentials ??= JSON.parse(fs.readFileSync(config.google.serviceAccountPath, "utf8"));
	return credentials;
}
function client() {
	auth ??= new GoogleAuth({
		credentials: creds(),
		scopes: ["https://www.googleapis.com/auth/wallet_object.issuer"],
	});
	return auth.getClient();
}

/** Cada empresa tem o próprio programa de fidelidade (classe) no Google Wallet. */
export const classId = (company) => `${config.google.issuerId}.${config.google.classSuffix}-${company.id}`;
export const objectId = (serial) => `${config.google.issuerId}.${serial}`;

export function loyaltyClass(company) {
	const cls = {
		id: classId(company),
		issuerName: company.name,
		programName: "Cartão fidelidade",
		hexBackgroundColor: company.card_color,
		reviewStatus: "UNDER_REVIEW",
		multipleDevicesAndHoldersAllowedStatus: "ONE_USER_ALL_DEVICES",
		programLogo: {
			sourceUri: { uri: `${config.publicUrl}/e/${company.slug}/imagem/google.png?v=${Date.parse(company.updated_at)}` },
			contentDescription: { defaultValue: { language: "pt-BR", value: company.name } },
		},
		localizedIssuerName: { defaultValue: { language: "pt-BR", value: company.name } },
	};
	if (company.latitude !== null && company.longitude !== null) {
		cls.merchantLocations = [{ latitude: company.latitude, longitude: company.longitude }];
	}
	return cls;
}

export function loyaltyObject(c, company) {
	const t = termsFor(company);
	const modules = [
		{ id: "premio", header: "Prêmio", body: rewardLabel(c, company) },
		{ id: "regras", header: "Como funciona", body: `Mostre o QR code ao ${t.staff} a cada ${t.one}. Com ${company.stamps_for_reward} ${t.many} você ganha: ${company.reward_text}.` },
	];
	if (c.message) modules.unshift({ id: "mensagem", header: "Recado", body: c.message });
	if (company.address) modules.push({ id: "endereco", header: "Endereço", body: company.address });
	if (company.phone) modules.push({ id: "telefone", header: "Telefone / WhatsApp", body: company.phone });

	return {
		id: objectId(c.serial),
		classId: classId(company),
		state: "ACTIVE",
		accountId: c.serial,
		accountName: c.name,
		loyaltyPoints: { label: t.many[0].toUpperCase() + t.many.slice(1), balance: { string: stampsLabel(c, company) } },
		secondaryLoyaltyPoints: { label: "Prêmios", balance: { int: c.rewards_available } },
		barcode: { type: "QR_CODE", value: c.serial, alternateText: `Mostre ao ${t.staff}` },
		textModulesData: modules,
	};
}

/** Link "Adicionar ao Google Wallet": um JWT assinado com o objeto embutido. */
export function saveUrl(c, company) {
	const sa = creds();
	const token = jwt.sign(
		{
			iss: sa.client_email,
			aud: "google",
			typ: "savetowallet",
			origins: [config.publicUrl],
			payload: { loyaltyObjects: [loyaltyObject(c, company)] },
		},
		sa.private_key,
		{ algorithm: "RS256" },
	);
	return `https://pay.google.com/gp/v/save/${token}`;
}

async function request(opts) {
	const cl = await client();
	return cl.request({ ...opts, validateStatus: () => true });
}

/** Cria o programa da empresa no Google Wallet. Se já existir, atualiza. */
export async function ensureClass(company) {
	const cls = loyaltyClass(company);
	const res = await request({ url: `${API}/loyaltyClass`, method: "POST", data: cls });
	if (res.status === 409) {
		const upd = await request({ url: `${API}/loyaltyClass/${cls.id}`, method: "PATCH", data: cls });
		if (upd.status >= 300) throw new Error(`Falha ao atualizar classe: ${upd.status} ${JSON.stringify(upd.data)}`);
		return "updated";
	}
	if (res.status >= 300) throw new Error(`Falha ao criar classe: ${res.status} ${JSON.stringify(res.data)}`);
	return "created";
}

/**
 * Atualiza o cartão no Google Wallet. Com `notify`, adiciona uma mensagem que
 * aparece como notificação no celular do cliente.
 */
export async function updateObject(c, company, notify) {
	const id = objectId(c.serial);
	const res = await request({ url: `${API}/loyaltyObject/${id}`, method: "PATCH", data: loyaltyObject(c, company) });
	if (res.status === 404) return { updated: false, reason: "cliente ainda não salvou no Google Wallet" };
	if (res.status >= 300) throw new Error(`Google ${res.status}: ${JSON.stringify(res.data)}`);
	if (notify) {
		const msg = await request({
			url: `${API}/loyaltyObject/${id}/addMessage`,
			method: "POST",
			data: {
				message: {
					id: `m${Date.now()}`,
					header: notify.header,
					body: notify.body,
					messageType: "TEXT_AND_NOTIFY",
				},
			},
		});
		if (msg.status >= 300) console.error(`[google] mensagem não enviada: ${msg.status} ${JSON.stringify(msg.data)}`);
	}
	return { updated: true };
}
