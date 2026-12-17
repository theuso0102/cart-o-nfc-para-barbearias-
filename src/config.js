import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Carrega um arquivo .env simples (CHAVE=valor), sem dependências.
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) {
	for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
		const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
		if (m && process.env[m[1]] === undefined) {
			process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
		}
	}
}

const env = (k, d) => process.env[k] ?? d;
const resolvePath = (p) => (p ? path.resolve(ROOT, p) : undefined);

export const config = {
	port: Number(env("PORT", 3000)),
	// URL pública HTTPS do servidor (a Apple e o Google precisam alcançá-la).
	publicUrl: env("PUBLIC_URL", "http://localhost:3000").replace(/\/$/, ""),
	dbPath: resolvePath(env("DB_PATH", "data/fidelidade.db")),

	shop: {
		name: env("SHOP_NAME", "Barbearia"),
		stampsForReward: Number(env("STAMPS_FOR_REWARD", 10)),
		rewardText: env("REWARD_TEXT", "Corte grátis"),
		backgroundColor: env("PASS_BG_COLOR", "#1c1c1e"),
		foregroundColor: env("PASS_FG_COLOR", "#ffffff"),
		labelColor: env("PASS_LABEL_COLOR", "#c8a165"),
		address: env("SHOP_ADDRESS", ""),
		phone: env("SHOP_PHONE", ""),
		instagram: env("SHOP_INSTAGRAM", ""),
		// Localização da barbearia: faz o cartão aparecer na tela bloqueada por perto.
		latitude: env("SHOP_LAT") ? Number(env("SHOP_LAT")) : undefined,
		longitude: env("SHOP_LNG") ? Number(env("SHOP_LNG")) : undefined,
		// Cor de destaque do site e do cartão web (botões, carimbos).
		accentColor: env("BRAND_ACCENT_COLOR", env("PASS_LABEL_COLOR", "#c8a165")),
		// Cor de fundo do site.
		siteBackground: env("BRAND_SITE_BG", "#111113"),
		slogan: env("SHOP_SLOGAN", ""),
		nearbyText: env("SHOP_NEARBY_TEXT", "Você está perto da barbearia. Bora dar um trato no visual?"),
	},

	staff: {
		// PIN que o barbeiro digita para entrar no painel.
		pin: env("STAFF_PIN", ""),
		sessionSecret: env("SESSION_SECRET", ""),
	},

	reminders: {
		// Depois de quantos dias sem corte o cliente recebe lembrete (0 desliga).
		days: Number(env("REMINDER_DAYS", 21)),
		message: env(
			"REMINDER_MESSAGE",
			"Faz {dias} dias do seu último corte. Que tal marcar o próximo?",
		),
		// Hora do dia (0-23, horário do servidor) em que os lembretes são enviados.
		hour: Number(env("REMINDER_HOUR", 10)),
	},

	apple: {
		passTypeIdentifier: env("APPLE_PASS_TYPE_ID", ""),
		teamIdentifier: env("APPLE_TEAM_ID", ""),
		signerCertPath: resolvePath(env("APPLE_SIGNER_CERT", "certs/signerCert.pem")),
		signerKeyPath: resolvePath(env("APPLE_SIGNER_KEY", "certs/signerKey.pem")),
		signerKeyPassphrase: env("APPLE_SIGNER_KEY_PASSPHRASE", undefined),
		wwdrPath: resolvePath(env("APPLE_WWDR_CERT", "certs/wwdr.pem")),
		apnsHost: env("APPLE_APNS_HOST", "https://api.push.apple.com"),
	},

	// Avisos no celular pelo navegador (iPhone com o cartão salvo na tela inicial, iOS 16.4+, e Android).
	webPush: {
		publicKey: env("VAPID_PUBLIC_KEY", ""),
		privateKey: env("VAPID_PRIVATE_KEY", ""),
		subject: env("VAPID_SUBJECT", "mailto:contato@exemplo.com"),
	},

	google: {
		issuerId: env("GOOGLE_ISSUER_ID", ""),
		serviceAccountPath: resolvePath(env("GOOGLE_SERVICE_ACCOUNT", "certs/google-service-account.json")),
		classSuffix: env("GOOGLE_CLASS_SUFFIX", "fidelidade"),
		// Logo precisa estar numa URL pública (o Google baixa a imagem).
		logoUrl: env("GOOGLE_LOGO_URL", ""),
	},
};

export function appleEnabled() {
	const a = config.apple;
	return Boolean(
		a.passTypeIdentifier &&
			a.teamIdentifier &&
			fs.existsSync(a.signerCertPath) &&
			fs.existsSync(a.signerKeyPath) &&
			fs.existsSync(a.wwdrPath),
	);
}

export function googleEnabled() {
	const g = config.google;
	return Boolean(g.issuerId && fs.existsSync(g.serviceAccountPath));
}

export function webPushEnabled() {
	return Boolean(config.webPush.publicKey && config.webPush.privateKey);
}

/** Logo da barbearia para o site: public/brand/logo.png, se existir. */
export function siteLogoUrl() {
	return fs.existsSync(path.join(ROOT, "public", "brand", "logo.png")) ? "/static/brand/logo.png" : null;
}
