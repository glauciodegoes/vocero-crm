/**
 * 041 — Catálogo local del selector de emojis: caracteres Unicode que dibuja
 * el sistema del operador, con nombres en español. Sin imágenes ni peticiones
 * a ningún sitio. La búsqueda y la inserción viven aquí para probarlas sin DOM.
 */
export const EMOJI_CATEGORIES = [
  { id: "faces", label: "Rostos", icon: "😀" },
  { id: "gestures", label: "Gestos", icon: "👋" },
  { id: "hearts", label: "Corações", icon: "❤️" },
  { id: "party", label: "Celebração", icon: "🎉" },
  { id: "nature", label: "Natureza", icon: "🌸" },
  { id: "food", label: "Comida", icon: "🍕" },
  { id: "objects", label: "Objetos", icon: "💡" },
] as const;

export type EmojiCategory = (typeof EMOJI_CATEGORIES)[number]["id"];
export type Emoji = { value: string; label: string; category: EmojiCategory };

const groups: Record<EmojiCategory, readonly (readonly [string, string])[]> = {
  faces: [
    ["😀", "Sorriso"], ["😃", "Sorriso alegre"], ["😄", "Risada"], ["😁", "Sorriso radiante"],
    ["😆", "Risada de olhos fechados"], ["😅", "Sorriso com suor"], ["😂", "Risada com lágrimas"],
    ["🤣", "Gargalhada"], ["😊", "Feliz corado"], ["😉", "Piscadinha"], ["😍", "Apaixonado"],
    ["🥰", "Carinho"], ["😘", "Beijo"], ["😗", "Mandar um beijo"], ["😋", "Gostoso"],
    ["😛", "Mostrar a língua"], ["😜", "Piscadinha com língua"], ["🤪", "Loucura"],
    ["😎", "Óculos de sol"], ["🤩", "Estrelas nos olhos"], ["🥳", "Cara de festa"],
    ["🙂", "Sorriso leve"], ["🙃", "Cara de cabeça para baixo"], ["🤗", "Abraço"], ["🤭", "Risadinha"],
    ["🤔", "Pensando"], ["🤫", "Silêncio"], ["😐", "Rosto neutro"], ["😑", "Sem expressão"],
    ["🙄", "Olhos revirados"], ["😏", "Sorriso malicioso"], ["😌", "Alívio"], ["😴", "Dormindo"],
    ["🥱", "Bocejo"], ["😔", "Triste"], ["😢", "Chorando"], ["😭", "Choro"],
    ["🥺", "Por favor"], ["😮", "Surpresa"], ["😱", "Espanto"], ["😬", "Careta"],
    ["😳", "Vergonha"], ["😤", "Irritado"], ["😡", "Bravo"], ["🤯", "Incrível"],
    ["🤒", "Doente"], ["🤕", "Machucado"], ["🤢", "Náusea"], ["🤧", "Espirro"],
    ["😇", "Anjo"], ["🤠", "Cowboy"], ["🤡", "Palhaço"], ["👻", "Fantasma"],
    ["🤖", "Robô"], ["💩", "Popó"], ["😺", "Gato sorrindo"], ["😻", "Gato apaixonado"],
  ],
  gestures: [
    ["👋", "Saudação"], ["🤚", "Mão levantada"], ["✋", "Pare"], ["🖐️", "Mão aberta"],
    ["👌", "OK"], ["🤌", "Dedos juntos"], ["✌️", "Paz"], ["🤞", "Dedos cruzados"],
    ["🤟", "Te amo"], ["🤘", "Rock"], ["🤙", "Me liga"], ["👈", "Apontar para a esquerda"],
    ["👉", "Apontar para a direita"], ["👆", "Apontar para cima"], ["👇", "Apontar para baixo"],
    ["☝️", "Atenção"], ["👍", "Joinha"], ["👎", "Negativo"], ["✊", "Punho"],
    ["👊", "Bater punhos"], ["👏", "Aplausos"], ["🙌", "Mãos comemorando"],
    ["👐", "Mãos abertas"], ["🤲", "Mãos juntas"], ["🤝", "Acordo"],
    ["🙏", "Obrigado"], ["💪", "Força"], ["✍️", "Escrever"], ["👀", "Olhos"], ["🫶", "Mãos de coração"],
  ],
  hearts: [
    ["❤️", "Coração vermelho"], ["🧡", "Coração laranja"], ["💛", "Coração amarelo"],
    ["💚", "Coração verde"], ["💙", "Coração azul"], ["💜", "Coração roxo"],
    ["🖤", "Coração preto"], ["🤍", "Coração branco"], ["🤎", "Coração marrom"],
    ["💖", "Coração brilhante"], ["💕", "Dois corações"], ["💗", "Coração crescendo"],
    ["💓", "Coração batendo"], ["💞", "Corações girando"], ["💘", "Coração com flecha"],
    ["💝", "Coração com laço"], ["💔", "Coração partido"], ["❤️‍🔥", "Coração em chamas"],
    ["❤️‍🩹", "Coração se curando"], ["💌", "Carta de amor"], ["💋", "Marca de beijo"], ["💯", "Cem pontos"],
  ],
  party: [
    ["🎉", "Festa com confete"], ["🎊", "Confete"], ["🎈", "Balão"], ["🎁", "Presente"],
    ["🎀", "Laço"], ["🎂", "Bolo de aniversário"], ["🧁", "Cupcake"], ["🕯️", "Vela"],
    ["✨", "Brilhos"], ["🌟", "Estrela brilhante"], ["⭐", "Estrela"], ["💫", "Brilho"],
    ["🎆", "Fogos de artifício"], ["🎇", "Faisca"], ["🪅", "Pinhata"], ["🪩", "Globo de discoteca"],
    ["🥂", "Brinde"], ["🍾", "Champanhe"], ["🎵", "Nota musical"], ["🎶", "Música"],
    ["🎤", "Microfone"], ["💃", "Dançarina"], ["🕺", "Dançarino"], ["👑", "Coroa"],
    ["🏆", "Troféu"], ["🏅", "Medalha"], ["🎓", "Formatura"], ["💍", "Anel"],
  ],
  nature: [
    ["🌸", "Flor de cerejeira"], ["🌷", "Tulipa"], ["🌹", "Rosa"], ["🌻", "Girassol"],
    ["💐", "Buquê de flores"], ["🌺", "Flor de hibisco"], ["🌼", "Margarida"], ["🌿", "Erva"],
    ["🍀", "Trevo"], ["🌵", "Cacto"], ["🌴", "Palmeira"], ["🌳", "Árvore"],
    ["☀️", "Sol"], ["🌈", "Arco-íris"], ["☁️", "Nuvem"], ["🌧️", "Chuva"],
    ["❄️", "Neve"], ["🔥", "Fogo"], ["💧", "Gota de água"], ["🌙", "Lua"],
    ["🌎", "Mundo"], ["🐶", "Cachorro"], ["🐱", "Gato"], ["🐰", "Coelho"],
    ["🐻", "Urso"], ["🦄", "Unicórnio"], ["🦋", "Borboleta"], ["🐝", "Abelha"],
    ["🐥", "Pintinho"], ["🐢", "Tartaruga"], ["🐬", "Golfinho"], ["🦖", "Dinossauro"],
  ],
  food: [
    ["🍎", "Maçã"], ["🍊", "Laranja"], ["🍋", "Limão"], ["🍌", "Banana"],
    ["🍉", "Melancia"], ["🍇", "Uvas"], ["🍓", "Morango"], ["🍒", "Cereja"],
    ["🍍", "Abacaxi"], ["🥑", "Abacate"], ["🌽", "Milho"], ["🌮", "Taco"],
    ["🌯", "Burrito"], ["🍕", "Pizza"], ["🍔", "Hambúrguer"], ["🍟", "Batata frita"],
    ["🌭", "Hot dog"], ["🍿", "Pipoca"], ["🍩", "Donut"], ["🍪", "Biscoito"],
    ["🍫", "Chocolate"], ["🍬", "Doce"], ["🍭", "Pirulito"], ["🍦", "Sorvete"],
    ["☕", "Café"], ["🫖", "Chá"], ["🧃", "Suco"], ["🥤", "Refrigerante"],
  ],
  objects: [
    ["✅", "Confirmado"], ["✔️", "Correto"], ["❌", "Cancelar"], ["❗", "Importante"],
    ["❓", "Pergunta"], ["⚠️", "Aviso"], ["🔔", "Sino"], ["📌", "Alfinete"],
    ["📍", "Localização"], ["📅", "Calendário"], ["⏰", "Despertador"], ["⌛", "Espera"],
    ["📦", "Pacote"], ["🛍️", "Compras"], ["🛒", "Carrinho"], ["🚚", "Caminhão de entrega"],
    ["🚗", "Carro"], ["🏠", "Casa"], ["🏪", "Loja"], ["💡", "Ideia"],
    ["📱", "Celular"], ["☎️", "Telefone"], ["💻", "Computador"], ["📷", "Câmera"],
    ["📝", "Nota"], ["📚", "Livros"], ["✉️", "Envelope"], ["🔑", "Chave"],
    ["🔒", "Cadeado"], ["🔗", "Link"], ["🔧", "Chave inglesa"], ["🔨", "Martelo"],
    ["⚽", "Futebol"], ["🏀", "Basquete"],
  ],
};

export const EMOJIS: readonly Emoji[] = EMOJI_CATEGORIES.flatMap(({ id }) =>
  groups[id].map(([value, label]) => ({ value, label, category: id }))
);

/** Minúsculas y sin acentos: «corazon» encuentra «Corazón». */
export function emojiSearchText(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR");
}

/**
 * Lo que enseña el selector: con búsqueda, en todo el catálogo (la búsqueda
 * manda sobre la categoría); sin ella, la categoría elegida o todo.
 */
export function filterEmojis(search: string, category: EmojiCategory | "all"): readonly Emoji[] {
  const query = emojiSearchText(search.trim());
  if (query) {
    return EMOJIS.filter(
      (emoji) => emojiSearchText(emoji.label).includes(query) || emoji.value === search.trim()
    );
  }
  return category === "all" ? EMOJIS : EMOJIS.filter((emoji) => emoji.category === category);
}

/**
 * Inserta en el cursor o reemplaza la selección, y dice dónde queda el cursor:
 * justo detrás del emoji, en unidades UTF-16 (lo que usa `setSelectionRange`).
 */
export function insertAtSelection(
  text: string,
  start: number,
  end: number,
  emoji: string
): { text: string; caret: number } {
  const from = Math.max(0, Math.min(start, end, text.length));
  const to = Math.max(from, Math.min(Math.max(start, end), text.length));
  return { text: text.slice(0, from) + emoji + text.slice(to), caret: from + emoji.length };
}
