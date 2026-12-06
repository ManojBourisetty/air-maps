import { useSyncExternalStore } from 'react';

/** Interface languages (gap M2: worldwide adoption). Aviation terms stay in ICAO English where convention requires. */
export const LANGS = { en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', hi: 'हिन्दी', zh: '中文', ar: 'العربية', ja: '日本語', pt: 'Português' } as const;
export type Lang = keyof typeof LANGS;
const RTL: Lang[] = ['ar'];

type Key =
  | 'search' | 'directions' | 'live' | 'aircraft' | 'alerts' | 'layers' | 'altitude' | 'all' | 'weather' | 'restricted'
  | 'notForNav' | 'canIFly' | 'world' | 'replay' | 'live_now' | 'arrivals' | 'departures' | 'start' | 'leaveNow' | 'watch'
  | 'dataExpires' | 'outside' | 'region' | 'hazards';

const T: Record<Lang, Record<Key, string>> = {
  en: { search: 'Search places, airports, flights, cities', directions: 'Directions', live: 'LIVE', aircraft: 'aircraft', alerts: 'alerts', layers: 'Layers', altitude: 'Altitude', all: 'All', weather: 'Weather', restricted: 'Restricted', notForNav: 'Situational awareness only — not for navigation', canIFly: 'Can I fly here?', world: 'World', replay: 'Replay', live_now: 'Back to live', arrivals: 'Arrivals', departures: 'Departures', start: 'Start', leaveNow: 'Leave now', watch: 'Notify me', dataExpires: 'Aeronautical data valid until', outside: 'Outside coverage', region: 'Region', hazards: 'Ground hazards' },
  es: { search: 'Buscar lugares, aeropuertos, vuelos, ciudades', directions: 'Cómo llegar', live: 'EN VIVO', aircraft: 'aeronaves', alerts: 'alertas', layers: 'Capas', altitude: 'Altitud', all: 'Todo', weather: 'Clima', restricted: 'Restringido', notForNav: 'Solo conciencia situacional — no apto para navegación', canIFly: '¿Puedo volar aquí?', world: 'Mundo', replay: 'Repetición', live_now: 'Volver a en vivo', arrivals: 'Llegadas', departures: 'Salidas', start: 'Iniciar', leaveNow: 'Salir ahora', watch: 'Avisarme', dataExpires: 'Datos aeronáuticos válidos hasta', outside: 'Fuera de cobertura', region: 'Región', hazards: 'Riesgos en tierra' },
  fr: { search: 'Rechercher lieux, aéroports, vols, villes', directions: 'Itinéraire', live: 'EN DIRECT', aircraft: 'aéronefs', alerts: 'alertes', layers: 'Calques', altitude: 'Altitude', all: 'Tout', weather: 'Météo', restricted: 'Restreint', notForNav: 'Information uniquement — ne pas utiliser pour la navigation', canIFly: 'Puis-je voler ici ?', world: 'Monde', replay: 'Relecture', live_now: 'Revenir au direct', arrivals: 'Arrivées', departures: 'Départs', start: 'Démarrer', leaveNow: 'Partir maintenant', watch: 'Me prévenir', dataExpires: 'Données aéronautiques valides jusqu’au', outside: 'Hors couverture', region: 'Région', hazards: 'Risques au sol' },
  de: { search: 'Orte, Flughäfen, Flüge, Städte suchen', directions: 'Route', live: 'LIVE', aircraft: 'Luftfahrzeuge', alerts: 'Warnungen', layers: 'Ebenen', altitude: 'Höhe', all: 'Alle', weather: 'Wetter', restricted: 'Gesperrt', notForNav: 'Nur zur Lageübersicht — nicht zur Navigation', canIFly: 'Darf ich hier fliegen?', world: 'Welt', replay: 'Wiedergabe', live_now: 'Zurück zu live', arrivals: 'Ankünfte', departures: 'Abflüge', start: 'Start', leaveNow: 'Jetzt los', watch: 'Benachrichtigen', dataExpires: 'Luftfahrtdaten gültig bis', outside: 'Außerhalb der Abdeckung', region: 'Region', hazards: 'Bodenrisiken' },
  hi: { search: 'स्थान, हवाई अड्डे, उड़ानें, शहर खोजें', directions: 'दिशा-निर्देश', live: 'लाइव', aircraft: 'विमान', alerts: 'चेतावनियाँ', layers: 'परतें', altitude: 'ऊँचाई', all: 'सभी', weather: 'मौसम', restricted: 'प्रतिबंधित', notForNav: 'केवल जानकारी के लिए — नेविगेशन हेतु नहीं', canIFly: 'क्या मैं यहाँ उड़ सकता हूँ?', world: 'विश्व', replay: 'रीप्ले', live_now: 'लाइव पर लौटें', arrivals: 'आगमन', departures: 'प्रस्थान', start: 'शुरू करें', leaveNow: 'अभी निकलें', watch: 'सूचित करें', dataExpires: 'वैमानिकी डेटा मान्य है', outside: 'कवरेज से बाहर', region: 'क्षेत्र', hazards: 'ज़मीनी जोखिम' },
  zh: { search: '搜索地点、机场、航班、城市', directions: '路线', live: '实时', aircraft: '架飞行器', alerts: '告警', layers: '图层', altitude: '高度', all: '全部', weather: '天气', restricted: '限制区', notForNav: '仅供态势感知 — 不可用于导航', canIFly: '这里可以飞吗？', world: '全球', replay: '回放', live_now: '返回实时', arrivals: '到达', departures: '出发', start: '开始', leaveNow: '现在出发', watch: '通知我', dataExpires: '航空数据有效期至', outside: '超出覆盖范围', region: '区域', hazards: '地面风险' },
  ar: { search: 'ابحث عن أماكن ومطارات ورحلات ومدن', directions: 'الاتجاهات', live: 'مباشر', aircraft: 'طائرة', alerts: 'تنبيهات', layers: 'الطبقات', altitude: 'الارتفاع', all: 'الكل', weather: 'الطقس', restricted: 'محظور', notForNav: 'للتوعية الظرفية فقط — ليس للملاحة', canIFly: 'هل يمكنني الطيران هنا؟', world: 'العالم', replay: 'إعادة', live_now: 'العودة إلى المباشر', arrivals: 'الوصول', departures: 'المغادرة', start: 'ابدأ', leaveNow: 'غادر الآن', watch: 'نبّهني', dataExpires: 'البيانات الملاحية صالحة حتى', outside: 'خارج التغطية', region: 'المنطقة', hazards: 'مخاطر أرضية' },
  ja: { search: '場所・空港・フライト・都市を検索', directions: '経路', live: 'ライブ', aircraft: '機', alerts: 'アラート', layers: 'レイヤ', altitude: '高度', all: 'すべて', weather: '天気', restricted: '制限区域', notForNav: '状況認識専用 — 航法には使用しないでください', canIFly: 'ここで飛べますか？', world: '世界', replay: 'リプレイ', live_now: 'ライブに戻る', arrivals: '到着', departures: '出発', start: '開始', leaveNow: '今すぐ出発', watch: '通知する', dataExpires: '航空データ有効期限', outside: '対象エリア外', region: '地域', hazards: '地上リスク' },
  pt: { search: 'Buscar lugares, aeroportos, voos, cidades', directions: 'Rotas', live: 'AO VIVO', aircraft: 'aeronaves', alerts: 'alertas', layers: 'Camadas', altitude: 'Altitude', all: 'Tudo', weather: 'Clima', restricted: 'Restrito', notForNav: 'Apenas consciência situacional — não usar para navegação', canIFly: 'Posso voar aqui?', world: 'Mundo', replay: 'Replay', live_now: 'Voltar ao vivo', arrivals: 'Chegadas', departures: 'Partidas', start: 'Iniciar', leaveNow: 'Sair agora', watch: 'Avisar-me', dataExpires: 'Dados aeronáuticos válidos até', outside: 'Fora da cobertura', region: 'Região', hazards: 'Riscos em solo' },
};

function detect(): Lang {
  const saved = localStorage.getItem('air-maps.lang') as Lang | null;
  if (saved && saved in LANGS) return saved;
  const nav = navigator.language.slice(0, 2) as Lang;
  return nav in LANGS ? nav : 'en';
}

let lang: Lang = detect();
const listeners = new Set<() => void>();
const apply = () => {
  document.documentElement.lang = lang;
  document.documentElement.dir = RTL.includes(lang) ? 'rtl' : 'ltr';
};
apply();

export function setLang(l: Lang) {
  lang = l;
  localStorage.setItem('air-maps.lang', l);
  apply();
  listeners.forEach((f) => f());
}

export function useI18n() {
  const current = useSyncExternalStore((cb) => (listeners.add(cb), () => listeners.delete(cb)), () => lang);
  return { lang: current, t: (k: Key) => T[current][k] ?? T.en[k] };
}
