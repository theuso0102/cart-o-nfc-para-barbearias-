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

const publicUrl = env("PUBLIC_URL", "http://localhost:3000").replace(/\/$/, "");

export const config = {
	port: Number(env("PORT", 3000)),
	// URL pública HTTPS do servidor (a Apple e o Google precisam alcançá-la).
	publicUrl,
	dbPath: resolvePath(env("DB_PATH", "data/cartoes.db")),
	// Quantos proxies ficam na frente do servidor (Railway, Render e Fly.io usam 1).
	trustProxy: Number(env("TRUST_PROXY", publicUrl.startsWith("https") ? 1 : 0)),

	// Senha de quem cria as empresas em /admin.
	adminPassword: env("ADMIN_PASSWORD", ""),
	sessionSecret: env("SESSION_SECRET", ""),

	// Hora do dia (0-23, horário do servidor) em que os lembretes são enviados.
	reminderHour: Number(env("REMINDER_HOUR", 10)),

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
