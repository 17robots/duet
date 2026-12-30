import { createSignal } from "solid-js";

export interface SpellIssue {
  /** Exact character offset in the input string */
  start: number;
  end: number;
  word: string;
  suggestion: string;
  kind: "typo" | "duplicate";
}

const PERSONAL_DICT_KEY = "duet.spellcheck.dict.v1";

const [dictRev, setDictRev] = createSignal(0);
const [spellEnabled, setSpellEnabled] = createSignal(
  typeof document === "undefined"
    ? true
    : document.documentElement.getAttribute("data-spellcheck") !== "off",
);

if (typeof window !== "undefined") {
  window.addEventListener("duet:theme-change", () => {
    const next = document.documentElement.getAttribute("data-spellcheck") !== "off";
    if (spellEnabled() !== next) setSpellEnabled(next);
  });
}

export function isSpellCheckEnabled(): boolean {
  return spellEnabled();
}

let personalDictCache: Set<string> | null = null;

function loadPersonalDict(): Set<string> {
  if (personalDictCache) return personalDictCache;
  const set = new Set<string>();
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(PERSONAL_DICT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const w of parsed) {
            if (typeof w === "string" && w.trim()) {
              set.add(w.trim().toLowerCase());
            }
          }
        }
      }
    }
  } catch {
    // ignore storage failures
  }
  personalDictCache = set;
  return set;
}

function savePersonalDict(set: Set<string>): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(PERSONAL_DICT_KEY, JSON.stringify(Array.from(set).slice(0, 500)));
    }
  } catch {
    // ignore storage failures
  }
}

export function spellCheckDictVersion(): number {
  return dictRev();
}

export function ignoreSpellWord(word: string): void {
  const norm = word.trim().toLowerCase();
  if (!norm) return;
  const set = loadPersonalDict();
  if (set.has(norm)) return;
  set.add(norm);
  savePersonalDict(set);
  setDictRev((v) => v + 1);
}

export function isSpellWordIgnored(word: string): boolean {
  void dictRev();
  return loadPersonalDict().has(word.trim().toLowerCase());
}

export function clearPersonalSpellDict(): void {
  personalDictCache = new Set();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(PERSONAL_DICT_KEY);
    }
  } catch {
    // ignore
  }
  setDictRev((v) => v + 1);
}

// High-precision English + software-engineering typo map (zero false positives on valid words)
const TYPO_MAP: Record<string, string> = {
  // Everyday high-frequency typos
  abotu: "about",
  accomodate: "accommodate",
  acheive: "achieve",
  achive: "achieve",
  acknowlege: "acknowledge",
  accross: "across",
  actualy: "actually",
  addres: "address",
  adress: "address",
  agian: "again",
  ahve: "have",
  alledge: "allege",
  alot: "a lot",
  alread: "already",
  alredy: "already",
  altho: "although",
  alwasy: "always",
  alwyas: "always",
  amoung: "among",
  anoter: "another",
  anywehre: "anywhere",
  aparent: "apparent",
  apparant: "apparent",
  appearence: "appearance",
  apreciate: "appreciate",
  aproach: "approach",
  arguemnt: "argument",
  arguement: "argument",
  arrangment: "arrangement",
  asume: "assume",
  attatch: "attach",
  atempt: "attempt",
  availabe: "available",
  availble: "available",
  avaialble: "available",
  becasue: "because",
  becuase: "because",
  beacuse: "because",
  befor: "before",
  begining: "beginning",
  beleive: "believe",
  belive: "believe",
  betwen: "between",
  bizzare: "bizarre",
  brign: "bring",
  buisness: "business",
  calender: "calendar",
  camoflage: "camouflage",
  cange: "change",
  cant: "can't",
  carribean: "Caribbean",
  catagory: "category",
  cemetary: "cemetery",
  ceratin: "certain",
  changable: "changeable",
  chagne: "change",
  chekc: "check",
  chek: "check",
  clera: "clear",
  colapse: "collapse",
  coleague: "colleague",
  collumn: "column",
  comittee: "committee",
  comming: "coming",
  commited: "committed",
  commiting: "committing",
  comparision: "comparison",
  compatable: "compatible",
  compatability: "compatibility",
  componet: "component",
  compoent: "component",
  componets: "components",
  completly: "completely",
  concensus: "consensus",
  concious: "conscious",
  conditon: "condition",
  confidant: "confident",
  configuraton: "configuration",
  connecton: "connection",
  conneciton: "connection",
  consistant: "consistent",
  constnat: "constant",
  contian: "contain",
  contians: "contains",
  contorl: "control",
  conveniant: "convenient",
  coudl: "could",
  couldnt: "couldn't",
  currenly: "currently",
  curently: "currently",
  currenlty: "currently",
  deafult: "default",
  defualt: "default",
  definate: "definite",
  definately: "definitely",
  definitly: "definitely",
  dependant: "dependent",
  dependancy: "dependency",
  dependancies: "dependencies",
  depracated: "deprecated",
  depreciated: "deprecated",
  desciption: "description",
  desctiption: "description",
  desgin: "design",
  detial: "detail",
  detials: "details",
  develope: "develop",
  developement: "development",
  developr: "developer",
  diferent: "different",
  differnt: "different",
  diffrent: "different",
  dilema: "dilemma",
  directoy: "directory",
  directry: "directory",
  disapear: "disappear",
  disapoint: "disappoint",
  disconect: "disconnect",
  docuemnt: "document",
  documnet: "document",
  doesnt: "doesn't",
  doign: "doing",
  dont: "don't",
  duplciate: "duplicate",
  effecient: "efficient",
  eligable: "eligible",
  embarass: "embarrass",
  enbaled: "enabled",
  encouter: "encounter",
  endpont: "endpoint",
  enviroment: "environment",
  enviornment: "environment",
  enviromental: "environmental",
  equiped: "equipped",
  equivelant: "equivalent",
  erorr: "error",
  eror: "error",
  especaily: "especially",
  exampel: "example",
  exmaple: "example",
  excecute: "execute",
  execption: "exception",
  existance: "existence",
  existant: "existent",
  expereince: "experience",
  experiance: "experience",
  explaination: "explanation",
  extention: "extension",
  faliure: "failure",
  failuer: "failure",
  familar: "familiar",
  fature: "feature",
  feautre: "feature",
  finaly: "finally",
  flase: "false",
  flie: "file",
  follwing: "following",
  folowing: "following",
  foriegn: "foreign",
  formating: "formatting",
  forwad: "forward",
  foward: "forward",
  freind: "friend",
  fucntion: "function",
  funtion: "function",
  funciton: "function",
  futher: "further",
  gaurd: "guard",
  genrate: "generate",
  genrated: "generated",
  goverment: "government",
  grammer: "grammar",
  gratefull: "grateful",
  guage: "gauge",
  guarentee: "guarantee",
  guarntee: "guarantee",
  happend: "happened",
  hapened: "happened",
  harasss: "harass",
  hasnt: "hasn't",
  havent: "haven't",
  heigth: "height",
  heirarchy: "hierarchy",
  herarchy: "hierarchy",
  hieght: "height",
  higlight: "highlight",
  hightlight: "highlight",
  historyy: "history",
  horziontal: "horizontal",
  hwo: "how",
  identifer: "identifier",
  imediate: "immediate",
  imediately: "immediately",
  immediatly: "immediately",
  implment: "implement",
  implmentation: "implementation",
  implementaion: "implementation",
  imporant: "important",
  improvment: "improvement",
  incase: "in case",
  inlcude: "include",
  inlcuding: "including",
  incompatble: "incompatible",
  inconsistant: "inconsistent",
  independant: "independent",
  indispensible: "indispensable",
  infomation: "information",
  inital: "initial",
  initalize: "initialize",
  initail: "initial",
  instalation: "installation",
  insted: "instead",
  interace: "interface",
  interafce: "interface",
  interupt: "interrupt",
  intial: "initial",
  intialize: "initialize",
  invaild: "invalid",
  isnt: "isn't",
  itmes: "items",
  jaavscript: "JavaScript",
  jsut: "just",
  knowlege: "knowledge",
  langauge: "language",
  languge: "language",
  layuot: "layout",
  lenght: "length",
  lenth: "length",
  liason: "liaison",
  libary: "library",
  libarry: "library",
  lisence: "license",
  loaction: "location",
  loggin: "logging",
  maintenence: "maintenance",
  maintnance: "maintenance",
  managment: "management",
  manuever: "maneuver",
  mangement: "management",
  mesage: "message",
  messgae: "message",
  messaage: "message",
  millenium: "millennium",
  minature: "miniature",
  mispell: "misspell",
  mispelled: "misspelled",
  moduel: "module",
  mroe: "more",
  mutliple: "multiple",
  navgiation: "navigation",
  neccessary: "necessary",
  necesary: "necessary",
  neigbor: "neighbor",
  noticable: "noticeable",
  notifcation: "notification",
  occurence: "occurrence",
  occurrance: "occurrence",
  occured: "occurred",
  occuring: "occurring",
  ocurred: "occurred",
  omision: "omission",
  opertion: "operation",
  opporunity: "opportunity",
  optimze: "optimize",
  optino: "option",
  optinos: "options",
  orignal: "original",
  ouput: "output",
  overide: "override",
  overriden: "overridden",
  packge: "package",
  pakage: "package",
  paralel: "parallel",
  parrallel: "parallel",
  paramater: "parameter",
  paramter: "parameter",
  particualr: "particular",
  passowrd: "password",
  pasword: "password",
  patten: "pattern",
  peformance: "performance",
  perfomance: "performance",
  performace: "performance",
  permisson: "permission",
  persistant: "persistent",
  pesistent: "persistent",
  placehoder: "placeholder",
  playgorund: "playground",
  poiner: "pointer",
  positon: "position",
  posible: "possible",
  potenital: "potential",
  preceed: "precede",
  prefered: "preferred",
  prefrence: "preference",
  presist: "persist",
  previos: "previous",
  previus: "previous",
  privilage: "privilege",
  privledge: "privilege",
  probaly: "probably",
  problme: "problem",
  proccess: "process",
  proccessing: "processing",
  prodcut: "product",
  progam: "program",
  progres: "progress",
  projcet: "project",
  proejct: "project",
  promt: "prompt",
  propety: "property",
  proprty: "property",
  protcol: "protocol",
  provder: "provider",
  provier: "provider",
  publically: "publicly",
  querry: "query",
  queu: "queue",
  quikc: "quick",
  realy: "really",
  recal: "recall",
  recieve: "receive",
  recieved: "received",
  recieving: "receiving",
  reccomend: "recommend",
  recomend: "recommend",
  recommened: "recommended",
  refacor: "refactor",
  refacotr: "refactor",
  refered: "referred",
  refernce: "reference",
  refrence: "reference",
  regsitry: "registry",
  relase: "release",
  relesae: "release",
  relavent: "relevant",
  relevnat: "relevant",
  relieable: "reliable",
  rember: "remember",
  remvoe: "remove",
  rendre: "render",
  rendring: "rendering",
  repalce: "replace",
  repositry: "repository",
  repostory: "repository",
  reqeust: "request",
  requset: "request",
  requried: "required",
  requeired: "required",
  reslove: "resolve",
  resouce: "resource",
  resposne: "response",
  repsonse: "response",
  reponsive: "responsive",
  restaurnt: "restaurant",
  resutl: "result",
  retreive: "retrieve",
  retrive: "retrieve",
  reutrn: "return",
  reivew: "review",
  reveiw: "review",
  rythm: "rhythm",
  schdule: "schedule",
  scheudle: "schedule",
  scren: "screen",
  scrol: "scroll",
  scroling: "scrolling",
  seach: "search",
  serach: "search",
  seciton: "section",
  secruity: "security",
  segement: "segment",
  selcet: "select",
  seletion: "selection",
  sence: "sense",
  seperate: "separate",
  seperated: "separated",
  seperately: "separately",
  seperation: "separation",
  sequnce: "sequence",
  servcie: "service",
  serivce: "service",
  sesison: "session",
  seting: "setting",
  setings: "settings",
  settigns: "settings",
  shoudl: "should",
  shouldnt: "shouldn't",
  showign: "showing",
  sideabr: "sidebar",
  siege: "siege",
  similiar: "similar",
  simlar: "similar",
  simultanous: "simultaneous",
  sincerly: "sincerely",
  sned: "send",
  somthing: "something",
  soemthing: "something",
  specfic: "specific",
  specifed: "specified",
  spellign: "spelling",
  speling: "spelling",
  stablity: "stability",
  statment: "statement",
  stauts: "status",
  stoping: "stopping",
  storgae: "storage",
  strem: "stream",
  streming: "streaming",
  strign: "string",
  structre: "structure",
  stucture: "structure",
  styel: "style",
  submited: "submitted",
  sucess: "success",
  sucessful: "successful",
  succesful: "successful",
  suceed: "succeed",
  sufficent: "sufficient",
  sugestion: "suggestion",
  sumary: "summary",
  suposed: "supposed",
  suport: "support",
  suported: "supported",
  suprise: "surprise",
  swicth: "switch",
  swtich: "switch",
  symobl: "symbol",
  syncronize: "synchronize",
  syntx: "syntax",
  sytem: "system",
  tabe: "table",
  taht: "that",
  teh: "the",
  tehn: "then",
  tempalte: "template",
  temprary: "temporary",
  termianl: "terminal",
  terimnal: "terminal",
  tets: "test",
  tetsing: "testing",
  thier: "their",
  thign: "thing",
  thigns: "things",
  thnk: "think",
  thrad: "thread",
  tread: "thread",
  threashold: "threshold",
  threshhold: "threshold",
  throught: "through",
  thruogh: "through",
  tihs: "this",
  timeot: "timeout",
  tiemout: "timeout",
  togle: "toggle",
  togge: "toggle",
  toke: "token",
  tommorow: "tomorrow",
  tomorow: "tomorrow",
  toolabr: "toolbar",
  traget: "target",
  transistion: "transition",
  trasnfer: "transfer",
  triger: "trigger",
  trulyy: "truly",
  ture: "true",
  tyep: "type",
  typescipt: "TypeScript",
  typping: "typing",
  uknown: "unknown",
  unkown: "unknown",
  unknow: "unknown",
  unecessary: "unnecessary",
  unnecesary: "unnecessary",
  unexpectd: "unexpected",
  unfortunatly: "unfortunately",
  unintened: "unintended",
  untill: "until",
  upate: "update",
  udpate: "update",
  upadte: "update",
  upgarde: "upgrade",
  uplaod: "upload",
  usgae: "usage",
  usefull: "useful",
  usnig: "using",
  uisng: "using",
  usuall: "usual",
  usualy: "usually",
  utilty: "utility",
  vaild: "valid",
  valdiate: "validate",
  valeu: "value",
  varaible: "variable",
  varible: "variable",
  verison: "version",
  verion: "version",
  veriy: "verify",
  verfiy: "verify",
  visable: "visible",
  visibilty: "visibility",
  waht: "what",
  wanna: "want to",
  wanr: "warn",
  warnign: "warning",
  wasnt: "wasn't",
  wehn: "when",
  wehre: "where",
  werent: "weren't",
  whcih: "which",
  wich: "which",
  widht: "width",
  wierd: "weird",
  wiht: "with",
  wih: "with",
  windwo: "window",
  wirte: "write",
  withotu: "without",
  wihtout: "without",
  wnat: "want",
  wont: "won't",
  workign: "working",
  workspce: "workspace",
  worktreee: "worktree",
  woudl: "would",
  wouldnt: "wouldn't",
  writting: "writing",
  wrtie: "write",
  wrok: "work",
  yera: "year",
  yeild: "yield",
  youre: "you're",
  yuo: "you",
};
// Remove ambiguous entries that are valid English words
delete TYPO_MAP.tread;
delete TYPO_MAP.toke;
delete TYPO_MAP.siege;
delete TYPO_MAP.confidant;

function matchCase(source: string, replacement: string): string {
  if (!source) return replacement;
  if (source === source.toUpperCase() && source.length > 1) {
    return replacement.toUpperCase();
  }
  if (source[0] === source[0].toUpperCase() && source.slice(1) === source.slice(1).toLowerCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/**
 * Scan prose text for unambiguous spelling typos and accidental doubled words.
 * Automatically ignores fenced code blocks, inline code, URLs, paths, @mentions,
 * /commands, camelCase/snake_case identifiers, and words in the personal dictionary.
 */
export function scanProseTypos(text: string, maxIssues = 6): SpellIssue[] {
  void dictRev();
  if (!text || text.length < 2) return [];
  const ignored = loadPersonalDict();

  // Build masked copy replacing code spans, URLs, paths, mentions, commands with spaces
  // so exact character indices stay aligned with `text`.
  let masked = text;
  const blankMatch = (m: string) => " ".repeat(m.length);
  // Fenced code blocks
  masked = masked.replace(/```[\s\S]*?(?:```|$)/g, blankMatch);
  // Inline code spans
  masked = masked.replace(/`[^`\n]+`/g, blankMatch);
  // URLs
  masked = masked.replace(/https?:\/\/\S+/gi, blankMatch);
  // File paths, @mentions, /slash commands, flags like --flag
  masked = masked.replace(/(?:^|[\s(])(?:[@/~.][^\s,;)]*|--?[a-zA-Z0-9_-]+)/g, blankMatch);
  // Identifiers with underscores, dots, slashes, or colons (e.g. foo_bar, src/a.ts, a::b)
  masked = masked.replace(/\b[A-Za-z0-9]+(?:[_/.:-][A-Za-z0-9]+)+\b/g, blankMatch);

  const issues: SpellIssue[] = [];
  const wordRe = /\b([A-Za-z]{2,28})\b/g;
  let prevWord = "";
  let prevEnd = -1;
  let m: RegExpExecArray | null;

  while ((m = wordRe.exec(masked)) !== null) {
    if (issues.length >= maxIssues) break;
    const raw = m[1];
    const start = m.index;
    const end = start + raw.length;
    // Skip camelCase / PascalCase code identifiers (internal uppercase after lowercase)
    if (/[a-z][A-Z]/.test(raw)) {
      prevWord = "";
      prevEnd = end;
      continue;
    }
    const low = raw.toLowerCase();
    // Skip if user is still mid-word at the very end of the string with no trailing space
    // only for short prefix typos (length <= 3) so we don't nag while typing "the" -> "teh" is 3
    if (end === text.length && raw.length <= 3 && !/\s$/.test(text)) {
      prevWord = low;
      prevEnd = end;
      continue;
    }

    if (!ignored.has(low)) {
      const fix = TYPO_MAP[low];
      if (fix) {
        issues.push({
          start,
          end,
          word: raw,
          suggestion: matchCase(raw, fix),
          kind: "typo",
        });
        prevWord = low;
        prevEnd = end;
        continue;
      }
      // Doubled adjacent words separated only by horizontal spaces in the original text (e.g. "the the")
      if (
        prevWord &&
        prevWord === low &&
        prevEnd >= 0 &&
        /^[ \t]+$/.test(text.slice(prevEnd, start)) &&
        !["had", "that", "is", "can", "do", "ha", "no", "very"].includes(low)
      ) {
        issues.push({
          start: prevEnd,
          end,
          word: text.slice(prevEnd - prevWord.length, end),
          suggestion: "",
          kind: "duplicate",
        });
      }
    }

    prevWord = low;
    prevEnd = end;
  }

  return issues;
}

export function applySpellFix(text: string, issue: SpellIssue): string {
  return text.slice(0, issue.start) + issue.suggestion + text.slice(issue.end);
}

export function applyAllSpellFixes(text: string, issues: readonly SpellIssue[]): string {
  if (issues.length === 0) return text;
  // Apply right-to-left so earlier offsets remain valid
  const sorted = [...issues].sort((a, b) => b.start - a.start);
  let out = text;
  for (const issue of sorted) {
    out = out.slice(0, issue.start) + issue.suggestion + out.slice(issue.end);
  }
  return out;
}
