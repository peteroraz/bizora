/**
 * How Zora reads words (ADR-096): the same steps for an article and for a question, so "how I go collect my money
 * from customer wey dey owe me" and "Collect what customers owe" meet on the same words.
 */

/** Phrases first, longest first, so "log in" is read before "log". Nigerian Pidgin and everyday ways of saying things. */
const PHRASES: [RegExp, string][] = [
  // Bukzora itself (and its old name, Bizora): the name is otherwise left out as a word that is in every question.
  [/\bhow much (?:is|does|for) (?:bukzora|bizora)\b|\b(?:bukzora|bizora) (?:cost|price|fee)s?\b|\bpay for (?:bukzora|bizora)\b|\bprice of (?:bukzora|bizora)\b/g, "plan price"],
  [/\b(?:from|at) (?:bukzora|bizora)\b|\b(?:bukzora|bizora) (?:staff|support|team|people|workers?)\b/g, "support"],
  [/\bhome ?screen\b/g, "homescreen"],
  [/\b(?:add|install|put|download)(?: (?:bukzora|bizora))?(?: on| to| in)?(?: my| the)? (?:phone|homescreen)\b/g, "install homescreen"],
  [/\bopen (?:an |a |new )?account\b|\bcreate (?:an |a |new )?account\b|\bnew account\b/g, "register"],
  [/\b(?:confirm|verify|verification|confirmation)(?: my| the)? (?:email|account|address)\b|\b(?:email|mail) to confirm\b/g, "confirm email"],
  [/\b(?:delete|remove|erase|cancel) (?:a |the |this |that |my )?(?:sale|sales|receipt)\b/g, "cancel sale"],
  [/\bsales ?(?:girl|boy|man|men|lady|rep|person|people|staff)s?\b/g, "staff"],
  [/\b(?:is |are )?(?:finishing|running low|running out|almost finish(?:ed)?|low)\b/g, " low stock "],
  [/\bpay (?:next (?:week|month|year)|later|tomorrow|small small|by)\b|\bbuy now(?: and)?\b/g, "credit"],
  [/\b(?:how much|maximum|max|most) (?:a |the |my )?customer can owe\b|\bcan owe\b/g, "credit limit"],
  [/\bhalf\b|\bpart cash\b|\btwo ways\b/g, "split"],
  [/\bfor (?:my house|my family|home use|personal use|my own use|myself)\b|\bfor me\b/g, "myself"],
  [/\bdeposit(?:ed)? (?:cash |money )?(?:in|into|to|for) (?:the |my )?bank\b/g, "paid into bank"],
  [/\b(?:enter|entered|came|come|landed|dropped)(?: into| in| to)? my (?:bank|account)\b/g, "came into bank"],
  [/\bon (?:the )?internet\b|\bonline (?:shop|store|page|business)\b/g, "storefront"],
  [/\b(?:phone|device|tablet) (?:is |don |has |has been |got )?(?:locked|lock)\b/g, "devicelocked"],
  [/\bno get\b|\bdon'?t have\b|\bdo not have\b|\bdoes not have\b|\bdoesn'?t have\b|\bhas no\b|\bhave no\b/g, "without"],
  [/\b(?:enter|go to|go into|open|switch to|move to|change to) (?:my |the |another |other |second )+(?:business|company)\b/g, "switch business"],
  [/\bgive(?:s|n)? out\b|\bgave out\b|\brelease(?:d|s)?\b/g, "giveout"],
  [/\bwhere (?:to|do i|should i|can i|i go|i fit) (?:start|begin)\b|\bfirst time\b/g, "start first"],
  [/\bhow (?:i|we) go\b/g, "how"],
  [/\bhow (?:i|we) fit\b/g, "how"],
  [/\bwetin\b/g, "what"],
  [/\bwhere (?:i|we) go see\b/g, "where see"],
  [/\be no dey\b/g, "not"],
  [/\bno dey\b/g, "not"],
  [/\bno fit\b/g, "cannot"],
  [/\bmake i\b/g, ""],
  [/\bcan'?t\b/g, "cannot"],
  [/\bdon'?t\b/g, "not"],
  [/\bdidn'?t\b/g, "not"],
  [/\bwon'?t\b/g, "not"],
  [/\bisn'?t\b/g, "not"],
  [/\blog ?in\b|\bsign ?in\b|\blogin\b|\bsignin\b/g, "signin"],
  [/\blog ?out\b|\bsign ?out\b|\blogout\b|\bsignout\b/g, "signout"],
  [/\bsign ?up\b|\bsignup\b/g, "register"],
  [/\bstock ?taking\b|\bstock ?take\b/g, "count stock"],
  [/\bbrought (?:it |them |goods )?back\b|\bbring (?:it |them |goods )?back\b|\bcame back\b|\bcome back\b/g, "return"],
  [/\bcash ?out\b|\bwithdraw(?:al)?\b/g, "cashout"],
  [/\bclosing time\b|\bopening time\b|\bopening hours?\b|\bwork(?:ing)? hours?\b/g, "hours"],
  [/\bphone number\b/g, "phonenumber"],
  [/\bprice list\b/g, "pricelist"],
  [/\bon credit\b|\bpay later\b|\bpay me later\b|\bbalance later\b/g, "credit"],
  [/\bp\.?o\.?s\b/g, "pos"],
  [/\bqr ?code\b/g, "qr"],
  [/\bi\.?m\.?e\.?i\b/g, "serial"],
  [/\be-?mail\b/g, "email"],
  [/\bwhats ?app\b|\bwatsapp\b|\bwhatsap\b/g, "whatsapp"],
  [/\bstore ?keeper\b/g, "storekeeper"],
  [/\bstore front\b|\bonline (?:shop|store|page)\b|\bwebsite\b|\bweb ?page\b/g, "storefront"],
  [/\bno (?:network|data|internet|signal|light)\b|\bwithout (?:network|data|internet)\b/g, "offline"],
];

/** Words that carry no meaning for finding an answer. */
const STOP = new Set(
  (
    "a an the i me my mine to of in on at for is are am was were be been do does did done how what where when which who " +
    "can could will would shall should may might must it its this that these those with and or but if so as by from up " +
    "about into out over please abeg pls plz you your yours we our us they them their there here some any all just also " +
    "want need get got have has had dey na una sef wey o oh abi shey ehn una dem am don make let now still very too then " +
    "than which whose way thing things something anything someone one bukzora bizora app"
  ).split(" "),
);

/** Words that mean the same thing in a trader's mouth, to one word. Checked after a word is shortened. */
const SAME: Record<string, string> = {
  // People
  worker: "staff", employee: "staff", apprentice: "staff", salesgirl: "staff", salesboy: "staff", boy: "staff", girl: "staff", attendant: "staff",
  client: "customer", buyer: "customer", patient: "customer",
  vendor: "supplier", distributor: "supplier", manufacturer: "supplier",
  oga: "owner", madam: "owner", boss: "owner",
  // Things
  goods: "stock", inventory: "stock", merchandise: "stock",
  item: "product",
  photo: "photo", picture: "photo", pic: "photo", image: "photo", snap: "photo", snapshot: "photo", camera: "photo",
  voice: "voice", speak: "voice", talk: "voice", say: "voice", said: "voice", audio: "voice", mic: "voice", microphone: "voice", spoken: "voice",
  branch: "shop", outlet: "shop", store: "shop", warehouse: "shop",
  device: "phone", tablet: "phone", mobile: "phone",
  notification: "alert", notify: "alert", bell: "alert",
  subscription: "plan", package: "plan",
  colour: "colour", color: "colour",
  repair: "job", mechanic: "job", tailor: "job", tailoring: "job", salon: "job",
  expiry: "expiry", expire: "expiry", expired: "expiry", expiring: "expiry",
  data: "network", internet: "network", signal: "network", connection: "network",
  website: "storefront",
  // Actions
  delete: "remove", erase: "remove", comot: "remove", discard: "remove",
  void: "cancel", reverse: "cancel", undo: "cancel",
  refund: "return",
  create: "add", insert: "add", register: "register",
  edit: "change", update: "change", modify: "change", correct: "change", adjust: "change",
  view: "see", show: "see", check: "see", look: "see",
  search: "find", locate: "find",
  sell: "sale", sold: "sale", selling: "sale", sale: "sale",
  bought: "buy", buying: "buy", purchase: "buy", restock: "buy", reorder: "buy",
  paid: "pay", payment: "pay", paying: "pay",
  owe: "owe", owing: "owe", owed: "owe", debt: "owe", debtor: "owe",
  spend: "expense", spent: "expense", spending: "expense", expense: "expense",
  gain: "profit", margin: "profit", gains: "profit",
  forgot: "forget", forgotten: "forget",
  stolen: "missing", lost: "missing", theft: "missing", thief: "missing",
  spoil: "damage", spoilt: "damage", spoiled: "damage", broken: "damage", damaged: "damage",
  stocktaking: "count",
  yesterday: "day", date: "day",
  invite: "invite",
  // Guides and the manual (ADR-099)
  manual: "guide", handbook: "guide", documentation: "guide", docs: "guide", doc: "guide", instruction: "guide", tutorial: "guide", booklet: "guide", guidebook: "guide",
  begin: "start", beginning: "start", beginner: "new", newbie: "new",
  // Suspending staff (ADR-098)
  block: "suspend", ban: "suspend", deactivate: "suspend", disable: "suspend",
};

/** A light English stemmer: enough that "counting", "counts" and "counted" are one word. */
export function stem(word: string): string {
  if (word.length <= 3) return word;
  let w = word;
  if (w.endsWith("ies") && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (/(ss|sh|ch|x)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.slice(0, -1);
  if (w.endsWith("ing") && w.length > 5) {
    w = w.slice(0, -3);
    if (/([bdgmnprt])\1$/.test(w)) w = w.slice(0, -1);
  } else if (w.endsWith("ed") && w.length > 4) {
    w = w.slice(0, -2);
    if (/([bdgmnprt])\1$/.test(w)) w = w.slice(0, -1);
  }
  if (w.endsWith("e") && w.length > 4) w = w.slice(0, -1);
  return w;
}

const SAME_STEMMED = new Map<string, string>();
for (const [from, to] of Object.entries(SAME)) {
  SAME_STEMMED.set(from, stem(to));
  SAME_STEMMED.set(stem(from), stem(to));
}

/** The words of a text, ready to compare: lower case, Pidgin phrases read, stop words out, shortened, synonyms joined. */
export function words(text: string): string[] {
  let lower = ` ${text.toLowerCase().replace(/[‘’`]/g, "'").replace(/\*\*/g, " ")} `;
  for (const [pattern, replacement] of PHRASES) lower = lower.replace(pattern, ` ${replacement} `);
  const out: string[] = [];
  for (const raw of lower.split(/[^\p{L}\p{N}]+/u)) {
    if (!raw || /^\d+$/.test(raw) || STOP.has(raw)) continue;
    const direct = SAME[raw];
    const shortened = stem(raw);
    const word = direct ? stem(direct) : (SAME_STEMMED.get(shortened) ?? shortened);
    if (word.length > 1 && !STOP.has(word)) out.push(word);
  }
  return out;
}

/** Edit distance with swapped neighbours counted as one change ("reciept" is one away from "receipt"). */
export function editDistance(a: string, b: string, limit = 2): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i += 1) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min((rows[i - 1]?.[j] ?? 0) + 1, (rows[i]?.[j - 1] ?? 0) + 1, (rows[i - 1]?.[j - 1] ?? 0) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, (rows[i - 2]?.[j - 2] ?? 0) + 1);
      (rows[i] as number[])[j] = value;
      best = Math.min(best, value);
    }
    if (best > limit) return limit + 1;
  }
  return rows[a.length]?.[b.length] ?? limit + 1;
}
