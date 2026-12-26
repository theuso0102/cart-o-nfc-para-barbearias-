/** Palavras e ícone do cartão para cada ramo de empresa. */
export const SEGMENTS = {
	barbearia: { label: "Barbearia", one: "corte", many: "cortes", staff: "barbeiro", icon: "✂", done: "Corte registrado!", since: "do seu último corte" },
	salao: { label: "Salão de beleza", one: "visita", many: "visitas", staff: "atendente", icon: "✂", done: "Visita registrada!", since: "da sua última visita" },
	cafeteria: { label: "Cafeteria", one: "café", many: "cafés", staff: "atendente", icon: "☕", done: "Café registrado!", since: "do seu último café" },
	restaurante: { label: "Restaurante ou lanchonete", one: "pedido", many: "pedidos", staff: "atendente", icon: "★", done: "Pedido registrado!", since: "do seu último pedido" },
	petshop: { label: "Pet shop", one: "banho", many: "banhos", staff: "atendente", icon: "♥", done: "Banho registrado!", since: "do último banho" },
	lavacar: { label: "Lava car", one: "lavagem", many: "lavagens", staff: "atendente", icon: "✦", done: "Lavagem registrada!", since: "da sua última lavagem" },
	loja: { label: "Loja", one: "compra", many: "compras", staff: "atendente", icon: "★", done: "Compra registrada!", since: "da sua última compra" },
	outro: { label: "Outro", one: "visita", many: "visitas", staff: "atendente", icon: "★", done: "Visita registrada!", since: "da sua última visita" },
};

export const termsFor = (company) => SEGMENTS[company.segment] ?? SEGMENTS.outro;
