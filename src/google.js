import fs from "node:fs";
import jwt from "jsonwebtoken";
import { GoogleAuth } from "google-auth-library";
import { config } from "./config.js";
import { rewardLabel, stampsLabel } from "./apple.js";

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

export const classId = () => `${config.google.issuerId}.${config.google.classSuffix}`;
export const objectId = (serial) => `${config.google.issuerId}.${serial}`;

export function loyaltyClass() {
	const s = config.shop;
	const cls = {
		id: classId(),
		issuerName: s.name,
		programName: "Cartão fidelidade",
		hexBackgroundColor: s.backgroundColor,
		reviewStatus: "UNDER_REVIEW",
		multipleDevicesAndHoldersAllowedStatus: "ONE_USER_ALL_DEVICES",
		programLogo: {
			sourceUri: { uri: config.google.logoUrl || `${config.publicUrl}/static/logo-google.png` },
			contentDescription: { defaultValue: { language: "pt-BR", value: s.name } },
		},
		localizedIssuerName: { defaultValue: { language: "pt-BR", value: s.name } },
	};
	if (s.latitude !== undefined && s.longitude !== undefined) {
		cls.merchantLocations = [{ latitude: s.latitude, longitude: s.longitude }];
	}
	return cls;
}

export function loyaltyObject(c) {
	const s = config.shop;
	const modules = [
		{ id: "premio", header: "Prêmio", body: rewardLabel(c) },
		{ id: "regras", header: "Como funciona", body: `Mostre o QR code ao barbeiro a cada corte. Com ${s.stampsForReward} cortes você ganha: ${s.rewardText}.` },
	];
	if (c.message) modules.unshift({ id: "mensagem", header: "Recado da barbearia", body: c.message });
	if (s.address) modules.push({ id: "endereco", header: "Endereço", body: s.address });
	if (s.phone) modules.push({ id: "telefone", header: "Telefone / WhatsApp", body: s.phone });

	return {
		id: objectId(c.serial),
		classId: classId(),
		state: "ACTIVE",
		accountId: c.serial,
		accountName: c.name,
		loyaltyPoints: { label: "Cortes", balance: { string: stampsLabel(c) } },
		secondaryLoyaltyPoints: { label: "Prêmios", balance: { int: c.rewards_available } },
		barcode: { type: "QR_CODE", value: c.serial, alternateText: "Mostre ao barbeiro" },
		textModulesData: modules,
	};
}

/** Link "Adicionar ao Google Wallet": um JWT assinado com o objeto embutido. */
export function saveUrl(c) {
	const sa = creds();
	const token = jwt.sign(
		{
			iss: sa.client_email,
			aud: "google",
			typ: "savetowallet",
			origins: [config.publicUrl],
			payload: { loyaltyObjects: [loyaltyObject(c)] },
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

/** Cria a classe do programa (uma vez). Se já existir, atualiza. */
export async function ensureClass() {
	const cls = loyaltyClass();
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
export async function updateObject(c, notify) {
	const id = objectId(c.serial);
	const res = await request({ url: `${API}/loyaltyObject/${id}`, method: "PATCH", data: loyaltyObject(c) });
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
