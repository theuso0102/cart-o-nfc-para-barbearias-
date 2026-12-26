// Desenho do cartão, usado na página do cliente, no painel e na prévia do admin.

function renderStamps(box, filled, total, icon) {
	box.replaceChildren(
		...Array.from({ length: total }, (_, i) => {
			const stamp = document.createElement("div");
			stamp.className = "stamp" + (i < filled ? " on" : "");
			const mark = document.createElement("span");
			mark.textContent = `${icon}\uFE0E`; // \uFE0E: desenha como texto, na cor da marca, e não como emoji
			stamp.append(mark);
			return stamp;
		}),
	);
}

function renderPass(root, company, client, qrUrl) {
	const el = (cls, ...children) => {
		const d = document.createElement("div");
		d.className = cls;
		d.append(...children);
		return d;
	};
	const field = (label, value) => el("", el("pass-label", label), el("pass-value", value));
	const img = (src, alt) => Object.assign(new Image(), { src, alt });

	const pass = el("pass");
	pass.style.setProperty("--card-bg", company.colors.card);
	pass.style.setProperty("--card-fg", company.colors.text);
	pass.style.setProperty("--card-accent", company.colors.accent);

	const missing = field("Faltam", String(Math.max(client.stampsForReward - client.stamps, 1)));
	missing.className = "pass-right";
	const stamps = el("stamps");
	renderStamps(stamps, client.stamps, client.stampsForReward, company.terms.icon);
	const reward = field("Prêmio", client.rewardsAvailable > 0 ? `${client.rewardsAvailable}x liberado!` : company.rewardText);
	reward.style.textAlign = "right";

	pass.append(
		el("pass-head", company.logoUrl ? img(company.logoUrl, company.name) : el("pass-name", company.name), missing),
		stamps,
		el("pass-foot", field("Cliente", client.name), reward),
	);
	if (qrUrl) pass.append(el("pass-qr", img(qrUrl, "QR code do cartão")), el("pass-qr-caption", `Mostre ao ${company.terms.staff}`));
	root.replaceChildren(pass);
}
