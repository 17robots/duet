import { createSignal } from "solid-js";

export type LocaleCode =
  | "en"
  | "de"
  | "es"
  | "fr"
  | "ja"
  | "ko"
  | "pl"
  | "pt-BR"
  | "ru"
  | "sv"
  | "zh";

export type TimeFormatPref = "locale" | "12h" | "24h";
export type ScreenReaderMode = "off" | "basic" | "all";

export interface LocaleMeta {
  code: LocaleCode;
  label: string;
  nativeLabel: string;
}

export const SUPPORTED_LOCALES: LocaleMeta[] = [
  { code: "en", label: "English", nativeLabel: "English" },
  { code: "de", label: "German", nativeLabel: "Deutsch" },
  { code: "es", label: "Spanish", nativeLabel: "Español" },
  { code: "fr", label: "French", nativeLabel: "Français" },
  { code: "ja", label: "Japanese", nativeLabel: "日本語" },
  { code: "ko", label: "Korean", nativeLabel: "한국어" },
  { code: "pl", label: "Polish", nativeLabel: "Polski" },
  { code: "pt-BR", label: "Portuguese (Brazil)", nativeLabel: "Português (Brasil)" },
  { code: "ru", label: "Russian", nativeLabel: "Русский" },
  { code: "sv", label: "Swedish", nativeLabel: "Svenska" },
  { code: "zh", label: "Chinese (Simplified)", nativeLabel: "简体中文" },
];

const LOCALE_SET = new Set<string>(SUPPORTED_LOCALES.map((l) => l.code));
const I18N_STORAGE_KEY = "duet.i18n.v1";

interface StoredI18nPrefs {
  locale?: string;
  timeFormat?: TimeFormatPref;
  screenReaderMode?: ScreenReaderMode;
}

function normalizeLocale(raw: string | undefined): LocaleCode {
  if (!raw) return "en";
  if (LOCALE_SET.has(raw)) return raw as LocaleCode;
  const lower = raw.toLowerCase();
  if (lower.startsWith("pt")) return "pt-BR";
  if (lower.startsWith("zh")) return "zh";
  const prefix = lower.split("-")[0];
  if (LOCALE_SET.has(prefix)) return prefix as LocaleCode;
  return "en";
}

function loadStoredI18n(): {
  locale: LocaleCode;
  timeFormat: TimeFormatPref;
  screenReaderMode: ScreenReaderMode;
} {
  try {
    const raw = localStorage.getItem(I18N_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredI18nPrefs;
      const locale = normalizeLocale(parsed.locale);
      const timeFormat: TimeFormatPref =
        parsed.timeFormat === "12h" || parsed.timeFormat === "24h" ? parsed.timeFormat : "locale";
      const screenReaderMode: ScreenReaderMode =
        parsed.screenReaderMode === "basic" || parsed.screenReaderMode === "all"
          ? parsed.screenReaderMode
          : "off";
      return { locale, timeFormat, screenReaderMode };
    }
  } catch {
    // ignore storage errors
  }
  const browserLang =
    typeof navigator !== "undefined" ? navigator.language || "en" : "en";
  return {
    locale: normalizeLocale(browserLang),
    timeFormat: "locale",
    screenReaderMode: "off",
  };
}

const initialI18n = loadStoredI18n();

const [localeSignal, setLocaleSignal] = createSignal<LocaleCode>(initialI18n.locale);
const [timeFormatSignal, setTimeFormatSignal] = createSignal<TimeFormatPref>(
  initialI18n.timeFormat,
);
const [screenReaderSignal, setScreenReaderSignal] = createSignal<ScreenReaderMode>(
  initialI18n.screenReaderMode,
);

function persistI18n(overrides?: {
  locale?: LocaleCode;
  timeFormat?: TimeFormatPref;
  screenReaderMode?: ScreenReaderMode;
}): void {
  try {
    localStorage.setItem(
      I18N_STORAGE_KEY,
      JSON.stringify({
        locale: overrides?.locale ?? localeSignal(),
        timeFormat: overrides?.timeFormat ?? timeFormatSignal(),
        screenReaderMode: overrides?.screenReaderMode ?? screenReaderSignal(),
      }),
    );
  } catch {
    // ignore storage errors
  }
}

export function locale(): LocaleCode {
  return localeSignal();
}

export function setLocale(code: string): void {
  const next = normalizeLocale(code);
  setLocaleSignal(next);
  if (typeof document !== "undefined") {
    document.documentElement.lang = next;
  }
  persistI18n({ locale: next });
}

export function timeFormat(): TimeFormatPref {
  return timeFormatSignal();
}

export function setTimeFormat(fmt: TimeFormatPref): void {
  const next: TimeFormatPref = fmt === "12h" || fmt === "24h" ? fmt : "locale";
  setTimeFormatSignal(next);
  persistI18n({ timeFormat: next });
}

export function screenReaderMode(): ScreenReaderMode {
  return screenReaderSignal();
}

export function setScreenReaderMode(mode: ScreenReaderMode): void {
  const next: ScreenReaderMode = mode === "basic" || mode === "all" ? mode : "off";
  setScreenReaderSignal(next);
  persistI18n({ screenReaderMode: next });
}

type Dict = Record<string, string>;

const MESSAGES: Record<LocaleCode, Dict> = {
  en: {
    "common.close": "Close",
    "common.cancel": "Cancel",
    "common.save": "Save",
    "common.refresh": "Refresh",
    "common.copy": "Copy",
    "common.copied": "Copied",
    "common.reset": "Reset",
    "common.loading": "Loading…",
    "common.back": "Back",
    "common.next": "Next",
    "common.skip": "Skip",
    "common.finish": "Finish",
    "common.enabled": "Enabled",
    "common.disabled": "Disabled",
    "nav.settings": "Settings",
    "nav.usage": "Usage & Rate Limits",
    "nav.diagnostics": "Diagnostics & Maintenance",
    "nav.themeStudio": "Visual Theme Studio",
    "nav.welcome": "Welcome to Duet",
    "nav.guestShare": "Share Guest Link",
    "usage.title": "Usage & Rate Limits",
    "usage.totalSpend": "Total Spend",
    "usage.cacheHit": "Cache Hit Rate",
    "usage.cacheSavings": "Cache Savings",
    "usage.runs": "Runs",
    "usage.aheadOfPace": "Ahead of pace",
    "usage.usedPct": "Used %",
    "usage.leftPct": "Left %",
    "usage.unpriced": "Unpriced",
    "usage.setPrice": "Set price",
    "usage.autoFallback": "Auto-Fallback Model",
    "diag.resources": "Live Resource Monitor",
    "diag.sampleNow": "Sample now",
    "diag.autoRefresh": "Auto-refresh",
    "diag.storage": "Storage & Database Maintenance",
    "diag.vacuum": "Reclaim DB Space (VACUUM)",
    "diag.powerPolicy": "Power & Background Activity",
    "diag.about": "About & CLI PATH",
    "diag.installCli": "Install duet to PATH",
    "theme.appearance": "Appearance",
    "theme.system": "System",
    "theme.dark": "Dark",
    "theme.light": "Light",
    "theme.inspect": "Inspect app colors",
    "theme.importVscode": "Import VS Code .json",
    "theme.exportVscode": "Export .json",
    "guest.ended": "This link has ended",
    "guest.send": "Send for Approval",
    "guest.approve": "Approve & Send",
    "guest.deny": "Deny",
    "welcome.step1": "Agent CLIs",
    "welcome.step2": "First Project",
    "welcome.step3": "Import & Preferences",
  },
  de: {
    "common.close": "Schließen",
    "common.cancel": "Abbrechen",
    "common.save": "Speichern",
    "common.refresh": "Aktualisieren",
    "common.copy": "Kopieren",
    "common.copied": "Kopiert",
    "common.reset": "Zurücksetzen",
    "common.loading": "Wird geladen…",
    "common.back": "Zurück",
    "common.next": "Weiter",
    "common.skip": "Überspringen",
    "common.finish": "Fertig",
    "common.enabled": "Aktiviert",
    "common.disabled": "Deaktiviert",
    "nav.settings": "Einstellungen",
    "nav.usage": "Nutzung & Limits",
    "nav.diagnostics": "Diagnose & Wartung",
    "nav.themeStudio": "Theme-Studio",
    "nav.welcome": "Willkommen bei Duet",
    "nav.guestShare": "Gast-Link teilen",
    "usage.title": "Nutzung & Ratenlimits",
    "usage.totalSpend": "Gesamtausgaben",
    "usage.cacheHit": "Cache-Trefferquote",
    "usage.cacheSavings": "Cache-Ersparnis",
    "usage.runs": "Läufe",
    "usage.aheadOfPace": "Über dem Tempo",
    "usage.usedPct": "Genutzt %",
    "usage.leftPct": "Verbleibend %",
    "usage.unpriced": "Ohne Preis",
    "usage.setPrice": "Preis festlegen",
    "usage.autoFallback": "Auto-Fallback-Modell",
    "diag.resources": "Live-Ressourcenmonitor",
    "diag.sampleNow": "Jetzt messen",
    "diag.autoRefresh": "Auto-Aktualisierung",
    "diag.storage": "Speicher- & Datenbankwartung",
    "diag.vacuum": "DB-Speicher freigeben (VACUUM)",
    "diag.powerPolicy": "Energie & Hintergrundaktivität",
    "diag.about": "Über & CLI-PATH",
    "diag.installCli": "duet in PATH installieren",
    "theme.appearance": "Erscheinungsbild",
    "theme.system": "System",
    "theme.dark": "Dunkel",
    "theme.light": "Hell",
    "theme.inspect": "App-Farben prüfen",
    "theme.importVscode": "VS Code .json importieren",
    "theme.exportVscode": ".json exportieren",
    "guest.ended": "Dieser Link ist abgelaufen",
    "guest.send": "Zur Freigabe senden",
    "guest.approve": "Genehmigen & Senden",
    "guest.deny": "Ablehnen",
    "welcome.step1": "Agenten-CLIs",
    "welcome.step2": "Erstes Projekt",
    "welcome.step3": "Import & Einstellungen",
  },
  es: {
    "common.close": "Cerrar",
    "common.cancel": "Cancelar",
    "common.save": "Guardar",
    "common.refresh": "Actualizar",
    "common.copy": "Copiar",
    "common.copied": "Copiado",
    "common.reset": "Restablecer",
    "common.loading": "Cargando…",
    "common.back": "Atrás",
    "common.next": "Siguiente",
    "common.skip": "Omitir",
    "common.finish": "Finalizar",
    "common.enabled": "Activado",
    "common.disabled": "Desactivado",
    "nav.settings": "Configuración",
    "nav.usage": "Uso y Límites",
    "nav.diagnostics": "Diagnóstico y Mantenimiento",
    "nav.themeStudio": "Estudio de Temas",
    "nav.welcome": "Bienvenido a Duet",
    "nav.guestShare": "Compartir enlace de invitado",
    "usage.title": "Uso y Límites de Tasa",
    "usage.totalSpend": "Gasto Total",
    "usage.cacheHit": "Tasa de Caché",
    "usage.cacheSavings": "Ahorro por Caché",
    "usage.runs": "Ejecuciones",
    "usage.aheadOfPace": "Por encima del ritmo",
    "usage.usedPct": "Usado %",
    "usage.leftPct": "Restante %",
    "usage.unpriced": "Sin precio",
    "usage.setPrice": "Fijar precio",
    "usage.autoFallback": "Modelo de respaldo",
    "diag.resources": "Monitor de Recursos en Vivo",
    "diag.sampleNow": "Medir ahora",
    "diag.autoRefresh": "Auto-actualizar",
    "diag.storage": "Almacenamiento y Base de Datos",
    "diag.vacuum": "Reclamar espacio BD (VACUUM)",
    "diag.powerPolicy": "Energía y Actividad en Segundo Plano",
    "diag.about": "Acerca de y CLI PATH",
    "diag.installCli": "Instalar duet en PATH",
    "theme.appearance": "Apariencia",
    "theme.system": "Sistema",
    "theme.dark": "Oscuro",
    "theme.light": "Claro",
    "theme.inspect": "Inspeccionar colores",
    "theme.importVscode": "Importar .json de VS Code",
    "theme.exportVscode": "Exportar .json",
    "guest.ended": "Este enlace ha finalizado",
    "guest.send": "Enviar para aprobación",
    "guest.approve": "Aprobar y Enviar",
    "guest.deny": "Rechazar",
    "welcome.step1": "CLIs de Agentes",
    "welcome.step2": "Primer Proyecto",
    "welcome.step3": "Importar y Preferencias",
  },
  fr: {
    "common.close": "Fermer",
    "common.cancel": "Annuler",
    "common.save": "Enregistrer",
    "common.refresh": "Actualiser",
    "common.copy": "Copier",
    "common.copied": "Copié",
    "common.reset": "Réinitialiser",
    "common.loading": "Chargement…",
    "common.back": "Retour",
    "common.next": "Suivant",
    "common.skip": "Ignorer",
    "common.finish": "Terminer",
    "common.enabled": "Activé",
    "common.disabled": "Désactivé",
    "nav.settings": "Paramètres",
    "nav.usage": "Utilisation et Quotas",
    "nav.diagnostics": "Diagnostics et Maintenance",
    "nav.themeStudio": "Studio de Thèmes",
    "nav.welcome": "Bienvenue dans Duet",
    "nav.guestShare": "Partager un lien invité",
    "usage.title": "Utilisation et Limites",
    "usage.totalSpend": "Dépense totale",
    "usage.cacheHit": "Taux de cache",
    "usage.cacheSavings": "Économies de cache",
    "usage.runs": "Exécutions",
    "usage.aheadOfPace": "En avance sur le rythme",
    "usage.usedPct": "Utilisé %",
    "usage.leftPct": "Restant %",
    "usage.unpriced": "Sans tarif",
    "usage.setPrice": "Définir le tarif",
    "usage.autoFallback": "Modèle de secours",
    "diag.resources": "Moniteur de ressources",
    "diag.sampleNow": "Mesurer",
    "diag.autoRefresh": "Auto-actualisation",
    "diag.storage": "Stockage et Base de données",
    "diag.vacuum": "Libérer l'espace BD (VACUUM)",
    "diag.powerPolicy": "Énergie et arrière-plan",
    "diag.about": "À propos et CLI PATH",
    "diag.installCli": "Installer duet dans PATH",
    "theme.appearance": "Apparence",
    "theme.system": "Système",
    "theme.dark": "Sombre",
    "theme.light": "Clair",
    "theme.inspect": "Inspecter les couleurs",
    "theme.importVscode": "Importer .json VS Code",
    "theme.exportVscode": "Exporter .json",
    "guest.ended": "Ce lien a pris fin",
    "guest.send": "Envoyer pour validation",
    "guest.approve": "Approuver et Envoyer",
    "guest.deny": "Refuser",
    "welcome.step1": "CLIs d'agents",
    "welcome.step2": "Premier projet",
    "welcome.step3": "Import et préférences",
  },
  ja: {
    "common.close": "閉じる",
    "common.cancel": "キャンセル",
    "common.save": "保存",
    "common.refresh": "更新",
    "common.copy": "コピー",
    "common.copied": "コピーしました",
    "common.reset": "リセット",
    "common.loading": "読み込み中…",
    "common.back": "戻る",
    "common.next": "次へ",
    "common.skip": "スキップ",
    "common.finish": "完了",
    "common.enabled": "有効",
    "common.disabled": "無効",
    "nav.settings": "設定",
    "nav.usage": "使用量とレート制限",
    "nav.diagnostics": "診断とメンテナンス",
    "nav.themeStudio": "テーマスタジオ",
    "nav.welcome": "Duet へようこそ",
    "nav.guestShare": "ゲストリンク共有",
    "usage.title": "使用量とレート制限",
    "usage.totalSpend": "合計コスト",
    "usage.cacheHit": "キャッシュヒット率",
    "usage.cacheSavings": "キャッシュ節約額",
    "usage.runs": "実行回数",
    "usage.aheadOfPace": "ペース超過",
    "usage.usedPct": "使用 %",
    "usage.leftPct": "残り %",
    "usage.unpriced": "価格未設定",
    "usage.setPrice": "価格を設定",
    "usage.autoFallback": "自動フォールバックモデル",
    "diag.resources": "ライブリソースモニター",
    "diag.sampleNow": "今すぐ計測",
    "diag.autoRefresh": "自動更新",
    "diag.storage": "ストレージとDBメンテナンス",
    "diag.vacuum": "DB領域を解放 (VACUUM)",
    "diag.powerPolicy": "電力とバックグラウンド動作",
    "diag.about": "バージョン情報と CLI PATH",
    "diag.installCli": "duet を PATH にインストール",
    "theme.appearance": "外観",
    "theme.system": "システム",
    "theme.dark": "ダーク",
    "theme.light": "ライト",
    "theme.inspect": "アプリの色をスポイト",
    "theme.importVscode": "VS Code .json をインポート",
    "theme.exportVscode": ".json をエクスポート",
    "guest.ended": "このリンクは終了しました",
    "guest.send": "承認リクエストを送信",
    "guest.approve": "承認して送信",
    "guest.deny": "拒否",
    "welcome.step1": "エージェント CLI",
    "welcome.step2": "最初のプロジェクト",
    "welcome.step3": "インポートと設定",
  },
  ko: {
    "common.close": "닫기",
    "common.cancel": "취소",
    "common.save": "저장",
    "common.refresh": "새로고침",
    "common.copy": "복사",
    "common.copied": "복사됨",
    "common.reset": "초기화",
    "common.loading": "불러오는 중…",
    "common.back": "이전",
    "common.next": "다음",
    "common.skip": "건너뛰기",
    "common.finish": "완료",
    "common.enabled": "활성화",
    "common.disabled": "비활성화",
    "nav.settings": "설정",
    "nav.usage": "사용량 및 속도 제한",
    "nav.diagnostics": "진단 및 유지 관리",
    "nav.themeStudio": "테마 스튜디오",
    "nav.welcome": "Duet에 오신 것을 환영합니다",
    "nav.guestShare": "게스트 링크 공유",
    "usage.title": "사용량 및 속도 제한",
    "usage.totalSpend": "총 지출",
    "usage.cacheHit": "캐시 적중률",
    "usage.cacheSavings": "캐시 절감액",
    "usage.runs": "실행 수",
    "usage.aheadOfPace": "페이스 초과",
    "usage.usedPct": "사용 %",
    "usage.leftPct": "남음 %",
    "usage.unpriced": "가격 미설정",
    "usage.setPrice": "가격 설정",
    "usage.autoFallback": "자동 대체 모델",
    "diag.resources": "실시간 리소스 모니터",
    "diag.sampleNow": "지금 측정",
    "diag.autoRefresh": "자동 새로고침",
    "diag.storage": "스토리지 및 DB 유지 관리",
    "diag.vacuum": "DB 공간 회수 (VACUUM)",
    "diag.powerPolicy": "전원 및 백그라운드 정책",
    "diag.about": "정보 및 CLI PATH",
    "diag.installCli": "PATH에 duet 설치",
    "theme.appearance": "외관",
    "theme.system": "시스템",
    "theme.dark": "다크",
    "theme.light": "라이트",
    "theme.inspect": "앱 색상 추출",
    "theme.importVscode": "VS Code .json 가져오기",
    "theme.exportVscode": ".json 내보내기",
    "guest.ended": "이 링크는 종료되었습니다",
    "guest.send": "승인 요청 전송",
    "guest.approve": "승인 및 전송",
    "guest.deny": "거부",
    "welcome.step1": "에이전트 CLI",
    "welcome.step2": "첫 번째 프로젝트",
    "welcome.step3": "가져오기 및 설정",
  },
  pl: {
    "common.close": "Zamknij",
    "common.cancel": "Anuluj",
    "common.save": "Zapisz",
    "common.refresh": "Odśwież",
    "common.copy": "Kopiuj",
    "common.copied": "Skopiowano",
    "common.reset": "Resetuj",
    "common.loading": "Ładowanie…",
    "common.back": "Wstecz",
    "common.next": "Dalej",
    "common.skip": "Pomiń",
    "common.finish": "Zakończ",
    "common.enabled": "Włączone",
    "common.disabled": "Wyłączone",
    "nav.settings": "Ustawienia",
    "nav.usage": "Zużycie i limity",
    "nav.diagnostics": "Diagnostyka i konserwacja",
    "nav.themeStudio": "Studio motywów",
    "nav.welcome": "Witaj w Duet",
    "nav.guestShare": "Udostępnij link gościa",
    "usage.title": "Zużycie i limity",
    "usage.totalSpend": "Łączny koszt",
    "usage.cacheHit": "Trafienia cache",
    "usage.cacheSavings": "Oszczędność cache",
    "usage.runs": "Uruchomienia",
    "usage.aheadOfPace": "Ponad tempem",
    "usage.usedPct": "Użyte %",
    "usage.leftPct": "Pozostałe %",
    "usage.unpriced": "Bez ceny",
    "usage.setPrice": "Ustaw cenę",
    "usage.autoFallback": "Model zapasowy",
    "diag.resources": "Monitor zasobów na żywo",
    "diag.sampleNow": "Zmierz teraz",
    "diag.autoRefresh": "Auto-odświeżanie",
    "diag.storage": "Pamięć i baza danych",
    "diag.vacuum": "Odzyskaj miejsce BD (VACUUM)",
    "diag.powerPolicy": "Zasilanie i praca w tle",
    "diag.about": "O programie i CLI PATH",
    "diag.installCli": "Zainstaluj duet w PATH",
    "theme.appearance": "Wygląd",
    "theme.system": "Systemowy",
    "theme.dark": "Ciemny",
    "theme.light": "Jasny",
    "theme.inspect": "Pobierz kolor z aplikacji",
    "theme.importVscode": "Importuj .json z VS Code",
    "theme.exportVscode": "Eksportuj .json",
    "guest.ended": "Ten link wygasł",
    "guest.send": "Wyślij do akceptacji",
    "guest.approve": "Zatwierdź i wyślij",
    "guest.deny": "Odrzuć",
    "welcome.step1": "CLI agentów",
    "welcome.step2": "Pierwszy projekt",
    "welcome.step3": "Import i preferencje",
  },
  "pt-BR": {
    "common.close": "Fechar",
    "common.cancel": "Cancelar",
    "common.save": "Salvar",
    "common.refresh": "Atualizar",
    "common.copy": "Copiar",
    "common.copied": "Copiado",
    "common.reset": "Redefinir",
    "common.loading": "Carregando…",
    "common.back": "Voltar",
    "common.next": "Próximo",
    "common.skip": "Pular",
    "common.finish": "Concluir",
    "common.enabled": "Ativado",
    "common.disabled": "Desativado",
    "nav.settings": "Configurações",
    "nav.usage": "Uso e Limites",
    "nav.diagnostics": "Diagnóstico e Manutenção",
    "nav.themeStudio": "Estúdio de Temas",
    "nav.welcome": "Bem-vindo ao Duet",
    "nav.guestShare": "Compartilhar link de convidado",
    "usage.title": "Uso e Limites de Taxa",
    "usage.totalSpend": "Gasto Total",
    "usage.cacheHit": "Taxa de Cache",
    "usage.cacheSavings": "Economia de Cache",
    "usage.runs": "Execuções",
    "usage.aheadOfPace": "Acima do ritmo",
    "usage.usedPct": "Usado %",
    "usage.leftPct": "Restante %",
    "usage.unpriced": "Sem preço",
    "usage.setPrice": "Definir preço",
    "usage.autoFallback": "Modelo de fallback",
    "diag.resources": "Monitor de Recursos ao Vivo",
    "diag.sampleNow": "Medir agora",
    "diag.autoRefresh": "Auto-atualizar",
    "diag.storage": "Armazenamento e Banco de Dados",
    "diag.vacuum": "Recuperar espaço BD (VACUUM)",
    "diag.powerPolicy": "Energia e Segundo Plano",
    "diag.about": "Sobre e CLI PATH",
    "diag.installCli": "Instalar duet no PATH",
    "theme.appearance": "Aparência",
    "theme.system": "Sistema",
    "theme.dark": "Escuro",
    "theme.light": "Claro",
    "theme.inspect": "Inspecionar cores do app",
    "theme.importVscode": "Importar .json do VS Code",
    "theme.exportVscode": "Exportar .json",
    "guest.ended": "Este link foi encerrado",
    "guest.send": "Enviar para aprovação",
    "guest.approve": "Aprovar e Enviar",
    "guest.deny": "Recusar",
    "welcome.step1": "CLIs de Agentes",
    "welcome.step2": "Primeiro Projeto",
    "welcome.step3": "Importar e Preferências",
  },
  ru: {
    "common.close": "Закрыть",
    "common.cancel": "Отмена",
    "common.save": "Сохранить",
    "common.refresh": "Обновить",
    "common.copy": "Копировать",
    "common.copied": "Скопировано",
    "common.reset": "Сбросить",
    "common.loading": "Загрузка…",
    "common.back": "Назад",
    "common.next": "Далее",
    "common.skip": "Пропустить",
    "common.finish": "Готово",
    "common.enabled": "Включено",
    "common.disabled": "Выключено",
    "nav.settings": "Настройки",
    "nav.usage": "Использование и лимиты",
    "nav.diagnostics": "Диагностика и обслуживание",
    "nav.themeStudio": "Студия тем",
    "nav.welcome": "Добро пожаловать в Duet",
    "nav.guestShare": "Гостевая ссылка",
    "usage.title": "Использование и лимиты",
    "usage.totalSpend": "Всего потрачено",
    "usage.cacheHit": "Попадания в кэш",
    "usage.cacheSavings": "Экономия кэша",
    "usage.runs": "Запуски",
    "usage.aheadOfPace": "Выше темпа",
    "usage.usedPct": "Использовано %",
    "usage.leftPct": "Осталось %",
    "usage.unpriced": "Без цены",
    "usage.setPrice": "Задать цену",
    "usage.autoFallback": "Резервная модель",
    "diag.resources": "Монитор ресурсов",
    "diag.sampleNow": "Замерить",
    "diag.autoRefresh": "Автообновление",
    "diag.storage": "Хранилище и база данных",
    "diag.vacuum": "Освободить место БД (VACUUM)",
    "diag.powerPolicy": "Питание и фоновый режим",
    "diag.about": "О приложении и CLI PATH",
    "diag.installCli": "Установить duet в PATH",
    "theme.appearance": "Оформление",
    "theme.system": "Системная",
    "theme.dark": "Тёмная",
    "theme.light": "Светлая",
    "theme.inspect": "Пипетка цветов",
    "theme.importVscode": "Импорт .json VS Code",
    "theme.exportVscode": "Экспорт .json",
    "guest.ended": "Срок действия ссылки истёк",
    "guest.send": "Отправить на одобрение",
    "guest.approve": "Одобрить и отправить",
    "guest.deny": "Отклонить",
    "welcome.step1": "CLI агентов",
    "welcome.step2": "Первый проект",
    "welcome.step3": "Импорт и настройки",
  },
  sv: {
    "common.close": "Stäng",
    "common.cancel": "Avbryt",
    "common.save": "Spara",
    "common.refresh": "Uppdatera",
    "common.copy": "Kopiera",
    "common.copied": "Kopierad",
    "common.reset": "Återställ",
    "common.loading": "Laddar…",
    "common.back": "Tillbaka",
    "common.next": "Nästa",
    "common.skip": "Hoppa över",
    "common.finish": "Slutför",
    "common.enabled": "Aktiverad",
    "common.disabled": "Inaktiverad",
    "nav.settings": "Inställningar",
    "nav.usage": "Användning & Gränser",
    "nav.diagnostics": "Diagnostik & Underhåll",
    "nav.themeStudio": "Temastudio",
    "nav.welcome": "Välkommen till Duet",
    "nav.guestShare": "Dela gästlänk",
    "usage.title": "Användning & Hastighetsgränser",
    "usage.totalSpend": "Total kostnad",
    "usage.cacheHit": "Cacheträffar",
    "usage.cacheSavings": "Cachebesparing",
    "usage.runs": "Körningar",
    "usage.aheadOfPace": "Över takt",
    "usage.usedPct": "Använt %",
    "usage.leftPct": "Kvar %",
    "usage.unpriced": "Ej prissatt",
    "usage.setPrice": "Sätt pris",
    "usage.autoFallback": "Reservmodell",
    "diag.resources": "Resursövervakning i realtid",
    "diag.sampleNow": "Mät nu",
    "diag.autoRefresh": "Auto-uppdatera",
    "diag.storage": "Lagring & Databasunderhåll",
    "diag.vacuum": "Återta DB-utrymme (VACUUM)",
    "diag.powerPolicy": "Energi & Bakgrundsaktivitet",
    "diag.about": "Om & CLI PATH",
    "diag.installCli": "Installera duet i PATH",
    "theme.appearance": "Utseende",
    "theme.system": "System",
    "theme.dark": "Mörkt",
    "theme.light": "Ljust",
    "theme.inspect": "Inspektera appfärger",
    "theme.importVscode": "Importera VS Code .json",
    "theme.exportVscode": "Exportera .json",
    "guest.ended": "Den här länken har upphört",
    "guest.send": "Skicka för godkännande",
    "guest.approve": "Godkänn & Skicka",
    "guest.deny": "Neka",
    "welcome.step1": "Agent-CLI:er",
    "welcome.step2": "Första projektet",
    "welcome.step3": "Import & Inställningar",
  },
  zh: {
    "common.close": "关闭",
    "common.cancel": "取消",
    "common.save": "保存",
    "common.refresh": "刷新",
    "common.copy": "复制",
    "common.copied": "已复制",
    "common.reset": "重置",
    "common.loading": "加载中…",
    "common.back": "上一步",
    "common.next": "下一步",
    "common.skip": "跳过",
    "common.finish": "完成",
    "common.enabled": "已启用",
    "common.disabled": "已禁用",
    "nav.settings": "设置",
    "nav.usage": "用量与速率限制",
    "nav.diagnostics": "诊断与维护",
    "nav.themeStudio": "视觉主题工作室",
    "nav.welcome": "欢迎使用 Duet",
    "nav.guestShare": "分享访客链接",
    "usage.title": "用量与速率限制",
    "usage.totalSpend": "总花费",
    "usage.cacheHit": "缓存命中率",
    "usage.cacheSavings": "缓存节省",
    "usage.runs": "运行次数",
    "usage.aheadOfPace": "超出进度",
    "usage.usedPct": "已用 %",
    "usage.leftPct": "剩余 %",
    "usage.unpriced": "未定价",
    "usage.setPrice": "设置价格",
    "usage.autoFallback": "自动回退模型",
    "diag.resources": "实时资源监控",
    "diag.sampleNow": "立即采样",
    "diag.autoRefresh": "自动刷新",
    "diag.storage": "存储与数据库维护",
    "diag.vacuum": "回收数据库空间 (VACUUM)",
    "diag.powerPolicy": "电源与后台活动策略",
    "diag.about": "关于与 CLI PATH",
    "diag.installCli": "将 duet 安装到 PATH",
    "theme.appearance": "外观",
    "theme.system": "跟随系统",
    "theme.dark": "深色",
    "theme.light": "浅色",
    "theme.inspect": "吸取应用颜色",
    "theme.importVscode": "导入 VS Code .json",
    "theme.exportVscode": "导出 .json",
    "guest.ended": "此链接已失效",
    "guest.send": "提交审批",
    "guest.approve": "批准并发送",
    "guest.deny": "拒绝",
    "welcome.step1": "Agent CLI",
    "welcome.step2": "首个项目",
    "welcome.step3": "导入与偏好",
  },
};

export function t(key: string, fallback?: string): string {
  const loc = localeSignal();
  return MESSAGES[loc]?.[key] ?? MESSAGES.en[key] ?? fallback ?? key;
}

export function formatTimePref(
  ts: number | Date,
  opts?: { includeDate?: boolean; includeSeconds?: boolean },
): string {
  const d = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const loc = localeSignal();
  const fmt = timeFormatSignal();
  const hour12 = fmt === "12h" ? true : fmt === "24h" ? false : undefined;
  const intlOpts: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    ...(opts?.includeSeconds ? { second: "2-digit" } : {}),
    ...(opts?.includeDate ? { month: "short", day: "numeric" } : {}),
    ...(hour12 !== undefined ? { hour12 } : {}),
  };
  try {
    return new Intl.DateTimeFormat(loc, intlOpts).format(d);
  } catch {
    return d.toLocaleTimeString([], intlOpts);
  }
}

let srRegionEl: HTMLDivElement | null = null;
let srTimer: number | null = null;

function ensureSrRegion(): HTMLDivElement | null {
  if (typeof document === "undefined") return null;
  if (srRegionEl && document.body.contains(srRegionEl)) return srRegionEl;
  const existing = document.getElementById("duet-sr-announcer") as HTMLDivElement | null;
  if (existing) {
    srRegionEl = existing;
    return srRegionEl;
  }
  const el = document.createElement("div");
  el.id = "duet-sr-announcer";
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  el.setAttribute("aria-atomic", "true");
  el.style.position = "fixed";
  el.style.width = "1px";
  el.style.height = "1px";
  el.style.padding = "0";
  el.style.margin = "-1px";
  el.style.overflow = "hidden";
  el.style.clip = "rect(0, 0, 0, 0)";
  el.style.whiteSpace = "nowrap";
  el.style.border = "0";
  document.body.appendChild(el);
  srRegionEl = el;
  return el;
}

export function announceScreenReader(
  msg: string,
  level: "basic" | "all" = "basic",
): void {
  const mode = screenReaderSignal();
  if (mode === "off") return;
  if (mode === "basic" && level === "all") return;
  const clean = msg.trim();
  if (!clean) return;
  const el = ensureSrRegion();
  if (!el) return;
  if (srTimer !== null) {
    window.clearTimeout(srTimer);
    srTimer = null;
  }
  el.textContent = "";
  srTimer = window.setTimeout(() => {
    srTimer = null;
    if (srRegionEl) srRegionEl.textContent = clean;
  }, 40);
}
