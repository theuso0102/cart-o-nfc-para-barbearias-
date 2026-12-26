import fs from "node:fs";
import path from "node:path";
import { config, ROOT, appleEnabled, googleEnabled, webPushEnabled } from "./config.js";
import { SITE_BG, readable, textOn } from "./branding.js";
import { termsFor } from "./segments.js";

const PUBLIC = path.join(ROOT, "public");
const DEFAULT_ACCENT = "#c6a869";

const esc = (v) =>
	String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

export const imageUrl = (company, name) => `/e/${company.slug}/imagem/${name}?v=${Date.parse(company.updated_at)}`;

/** Cor de destaque usada nas páginas, que têm sempre fundo escuro. */
const siteAccent = (company) => (company ? readable(company.accent_color, SITE_BG) : DEFAULT_ACCENT);

/** Envia uma página de public/ com as {{VARIAVEIS}} trocadas (nome, cores, ícone). */
export function sendPage(res, file, company, extra = {}) {
	const accent = siteAccent(company);
	const vars = {
		SHOP: company?.name ?? "Cartão Fidelidade",
		ACCENT: accent,
		ON_ACCENT: textOn(accent),
		CARD: company?.card_color ?? "#000000",
		CARD_TEXT: textOn(company?.card_color ?? "#000000"),
		CARD_ACCENT: company?.accent_color ?? DEFAULT_ACCENT,
		BG: SITE_BG,
		ICON: company ? imageUrl(company, "icone.png") : "/static/favicon.svg",
		LOGO: company ? imageUrl(company, "logo.png") : "",
		STAFF: company ? termsFor(company).staff : "",
		...extra,
	};
	const html = fs.readFileSync(path.join(PUBLIC, file), "utf8").replace(/\{\{(\w+)\}\}/g, (_, k) => esc(vars[k]));
	res.type("html").send(html);
}

/** Dados da empresa que qualquer visitante pode ver. */
export function publicCompany(c) {
	const { one, many, staff, icon, done } = termsFor(c);
	return {
		slug: c.slug,
		name: c.name,
		stampsForReward: c.stamps_for_reward,
		rewardText: c.reward_text,
		address: c.address,
		phone: c.phone,
		instagram: c.instagram,
		logoUrl: imageUrl(c, "logo.png"),
		colors: { card: c.card_color, text: textOn(c.card_color), accent: c.accent_color },
		terms: { one, many, staff, icon, done },
		apple: appleEnabled(),
		google: googleEnabled(),
		webPushKey: webPushEnabled() ? config.webPush.publicKey : null,
	};
}

export function publicClient(c, company) {
	return {
		serial: c.serial,
		name: c.name,
		stamps: c.stamps,
		stampsForReward: company.stamps_for_reward,
		rewardsAvailable: c.rewards_available,
		rewardsRedeemed: c.rewards_redeemed,
		totalVisits: c.total_visits,
		lastVisitAt: c.last_visit_at,
		cardUrl: `${config.publicUrl}/cartao/${c.serial}`,
	};
}
