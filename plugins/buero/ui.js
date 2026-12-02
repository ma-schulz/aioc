// Pixel-Büro Plugin — Querschnitt-Studio (16-Bit Side-View Cutaway Panorama + High-DPI Overlay)
// Zeigt das gesamte Team als gemütliches Loft-Panorama mit durchgehender Bielefeld-Skyline
// (inkl. Sparrenburg, Tageszeit & Live-Wetter), dynamischen Dev-Arbeitsinseln, großzügiger
// Kaffee-Bar, Feierabend-Sofa und Büro-Alpaka „Flocke".

(function () {
  const ID = 'buero';

  let VW = 480;
  let VH = 216;
  let layout = null;

  // Charakter-Paletten (Basis + Schatten + Highlight)
  const SKIN_TONES = [
    { base: '#f7d2b4', shade: '#d4a17a' },
    { base: '#ecc09b', shade: '#c48d65' },
    { base: '#dfa678', shade: '#b5784d' },
    { base: '#c48656', shade: '#965e35' },
    { base: '#945f39', shade: '#6b4122' },
    { base: '#694329', shade: '#472b17' },
  ];

  const HAIR_COLORS = [
    { base: '#1e1815', hi: '#3a2f29' },
    { base: '#4a2e1e', hi: '#6e4730' },
    { base: '#7c4728', hi: '#a6623a' },
    { base: '#d9a448', hi: '#f0c670' },
    { base: '#b5452e', hi: '#dc654c' },
    { base: '#7b8494', hi: '#a3adbd' },
    { base: '#38598a', hi: '#547cb8' },
    { base: '#6f428a', hi: '#935db3' },
  ];

  const SHIRT_COLORS = [
    { base: '#3b82f6', shade: '#1d4ed8', accent: '#93c5fd' },
    { base: '#10b981', shade: '#047857', accent: '#6ee7b7' },
    { base: '#f59e0b', shade: '#b45309', accent: '#fcd34d' },
    { base: '#ef4444', shade: '#b91c1c', accent: '#fca5a5' },
    { base: '#8b5cf6', shade: '#6d28d9', accent: '#c4b5fd' },
    { base: '#ec4899', shade: '#be185d', accent: '#f9a8d4' },
    { base: '#06b6d4', shade: '#0e7490', accent: '#67e8f9' },
    { base: '#84cc16', shade: '#4d7c0f', accent: '#bef264' },
    { base: '#f97316', shade: '#c2410c', accent: '#fdba74' },
    { base: '#6366f1', shade: '#4338ca', accent: '#a5b4fc' },
  ];

  const PANTS_COLORS = [
    { base: '#1e293b', shade: '#0f172a' },
    { base: '#334155', shade: '#1e293b' },
    { base: '#3f2e28', shade: '#271b17' },
    { base: '#1e3a5f', shade: '#132640' },
    { base: '#3f3f46', shade: '#27272a' },
  ];

  // Runtime state
  let api = null;
  let pluginState = { sessions: {}, totalActive: 0 };
  let rootEl = null;
  let stageEl = null;
  let canvas = null;
  let ctx = null;
  let offCanvas = null;
  let offCtx = null;
  let statsEl = null;
  let tooltipEl = null;
  let resizeObserver = null;
  let rafId = null;
  let lastTick = 0;
  let animClock = 0;

  let viewTransform = { scale: 2, cssW: 960, cssH: 432, dpr: 1 };

  const actors = new Map();
  let hoveredItem = null;
  let labelBoxes = [];
  let lastWorkSignature = '';

  // Büro-Alpaka „Flocke" spaziert quer über den Holzboden
  const alpaca = {
    name: 'Flocke',
    x: 0,
    y: 0,
    tx: 0,
    ty: 0,
    facing: 1,
    mode: 'wander',
    timer: 0,
    heartsUntil: 0,
    initialized: false,
  };

  let showLabels = true;
  let hideExited = false;
  let localWeather = null;
  let lastWeatherFetch = 0;
  let weatherFetching = false;
  let lastClockMinute = -1;
  let lastStatsArgs = [0, 0, 0, 0];
  try {
    showLabels = localStorage.getItem('aioc-buero-labels') !== '0';
    hideExited = localStorage.getItem('aioc-buero-hide-exited') === '1';
    const savedW = JSON.parse(localStorage.getItem('aioc-buero-weather') || 'null');
    if (savedW && typeof savedW.temp === 'number') {
      localWeather = savedW;
      lastWeatherFetch = savedW.fetchedAt || 0;
    }
  } catch {}

  const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=52.0302&longitude=8.5325&current=temperature_2m,weather_code,is_day,cloud_cover,precipitation,rain,showers,snowfall,wind_speed_10m&daily=sunrise,sunset&timezone=Europe%2FBerlin&forecast_days=1';
  const WEATHER_TTL_MS = 15 * 60 * 1000;

  function ensureWeather() {
    const now = Date.now();
    if (pluginState?.weather && now - (pluginState.weather.fetchedAt || 0) < WEATHER_TTL_MS) {
      localWeather = pluginState.weather;
      return;
    }
    if (weatherFetching || (localWeather && now - lastWeatherFetch < WEATHER_TTL_MS)) return;
    if (typeof fetch !== 'function') return;
    weatherFetching = true;
    lastWeatherFetch = now;
    fetch(WEATHER_URL)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!data?.current) return;
        localWeather = {
          city: 'Bielefeld',
          temp: data.current.temperature_2m,
          code: data.current.weather_code,
          isDay: data.current.is_day,
          cloudCover: data.current.cloud_cover,
          precip: data.current.precipitation,
          snowfall: data.current.snowfall,
          windSpeed: data.current.wind_speed_10m,
          sunrise: data.daily?.sunrise?.[0] || null,
          sunset: data.daily?.sunset?.[0] || null,
          fetchedAt: Date.now(),
        };
        try { localStorage.setItem('aioc-buero-weather', JSON.stringify(localWeather)); } catch {}
        updateStatsBar(...lastStatsArgs);
      })
      .catch(() => {})
      .finally(() => { weatherFetching = false; });
  }

  function parseIsoMinutes(iso) {
    if (!iso || typeof iso !== 'string') return null;
    const m = /T(\d{2}):(\d{2})/.exec(iso);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  function wmoInfo(code, isDay) {
    const c = Number(code ?? -1);
    if (c === 0) return { icon: isDay ? '☀️' : '🌙', text: 'Klar', kind: 'clear' };
    if (c === 1) return { icon: isDay ? '🌤️' : '🌙', text: 'Überwiegend klar', kind: 'partly' };
    if (c === 2) return { icon: isDay ? '⛅' : '☁️', text: 'Bewölkt', kind: 'cloudy' };
    if (c === 3) return { icon: '☁️', text: 'Bedeckt', kind: 'overcast' };
    if (c === 45 || c === 48) return { icon: '🌫️', text: 'Nebel', kind: 'fog' };
    if (c >= 51 && c <= 57) return { icon: '🌦️', text: 'Nieselregen', kind: 'rain' };
    if (c === 61 || c === 80) return { icon: '🌧️', text: 'Leichter Regen', kind: 'rain' };
    if (c === 63 || c === 81) return { icon: '🌧️', text: 'Regen', kind: 'rain' };
    if ((c >= 65 && c <= 67) || c === 82) return { icon: '🌧️', text: 'Starker Regen', kind: 'rain' };
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { icon: '🌨️', text: 'Schneefall', kind: 'snow' };
    if (c >= 95) return { icon: '⛈️', text: 'Gewitter', kind: 'storm' };
    return { icon: isDay ? '🌤️' : '🌙', text: 'Wechselhaft', kind: 'partly' };
  }

  function getEnvironmentState() {
    ensureWeather();
    const w = pluginState?.weather || localWeather;
    const now = new Date();
    const hours = now.getHours();
    const minutes = now.getMinutes();
    const seconds = now.getSeconds();
    const nowMin = hours * 60 + minutes + seconds / 60;

    const month = now.getMonth();
    const summerFactor = Math.cos(((month - 5.5) / 12) * Math.PI * 2);
    const defaultSunrise = Math.round(410 - summerFactor * 100);
    const defaultSunset = Math.round(1140 + summerFactor * 165);

    const sunriseMin = parseIsoMinutes(w?.sunrise) ?? defaultSunrise;
    const sunsetMin = parseIsoMinutes(w?.sunset) ?? defaultSunset;

    const dawnStart = sunriseMin - 45;
    const dawnEnd = sunriseMin + 30;
    const duskStart = sunsetMin - 35;
    const duskEnd = sunsetMin + 45;

    let phase = 'night';
    let dayProgress = 0.5;
    if (nowMin >= dawnStart && nowMin < dawnEnd) {
      phase = 'dawn';
      dayProgress = 0.05;
    } else if (nowMin >= dawnEnd && nowMin < duskStart) {
      phase = 'day';
      dayProgress = Math.max(0, Math.min(1, (nowMin - dawnEnd) / Math.max(1, duskStart - dawnEnd)));
    } else if (nowMin >= duskStart && nowMin < duskEnd) {
      phase = 'dusk';
      dayProgress = 0.95;
    }

    const isDay = phase === 'day' || phase === 'dawn' || phase === 'dusk';
    const info = w ? wmoInfo(w.code, isDay) : { icon: isDay ? '🌤️' : '🌙', text: isDay ? 'Tagsüber' : 'Nachts', kind: 'partly' };
    const cloudCover = typeof w?.cloudCover === 'number'
      ? w.cloudCover
      : (info.kind === 'overcast' || info.kind === 'rain' || info.kind === 'snow' || info.kind === 'storm' ? 95 : info.kind === 'cloudy' ? 65 : info.kind === 'partly' ? 30 : 5);

    const tempVal = typeof w?.temp === 'number' ? w.temp : null;
    const wintry = info.kind === 'snow' || (tempVal !== null && tempVal <= 2.0) || month === 11 || month === 0 || month === 1;

    const fmtMin = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
    return {
      hours,
      minutes,
      seconds,
      timeStr: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
      phase,
      isDay,
      dayProgress,
      sunriseStr: fmtMin(sunriseMin),
      sunsetStr: fmtMin(sunsetMin),
      hasWeather: !!w,
      temp: tempVal !== null ? Math.round(tempVal) : null,
      tempExact: tempVal !== null ? tempVal.toFixed(1) : null,
      windSpeed: typeof w?.windSpeed === 'number' ? Math.round(w.windSpeed) : null,
      cloudCover,
      kind: info.kind,
      icon: info.icon,
      text: info.text,
      wintry,
    };
  }

  function hashStr(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function appearanceFor(id) {
    const h = hashStr(id);
    return {
      skin: SKIN_TONES[h % SKIN_TONES.length],
      hair: HAIR_COLORS[(h >>> 4) % HAIR_COLORS.length],
      shirt: SHIRT_COLORS[(h >>> 8) % SHIRT_COLORS.length],
      pants: PANTS_COLORS[(h >>> 12) % PANTS_COLORS.length],
      hairStyle: (h >>> 16) % 6,
      glasses: ((h >>> 20) % 5) === 0,
      headphones: ((h >>> 22) % 4) === 0,
      beard: ((h >>> 24) % 5) === 0,
      phase: (h % 100) / 10,
    };
  }

  function getRawSubagents(sessionId) {
    const fromDaemon = pluginState?.subagents?.[sessionId];
    if (Array.isArray(fromDaemon)) return fromDaemon;
    const fromLegacy = pluginState?.sessions?.[sessionId]?.active;
    if (Array.isArray(fromLegacy)) return fromLegacy;
    return [];
  }

  function isFreiSession(s) {
    const nm = String(s?.name || '').trim().toLowerCase();
    return nm === '-frei-' || nm.includes('-frei-');
  }

  function classifyStatus(s, rawSubs) {
    if (!s) return 'exited';
    if (s.status === 'exited' || isFreiSession(s)) return 'exited';
    if (s.status === 'waiting') return 'waiting';
    if (s.status === 'running' || s.status === 'starting') return 'active';
    if (Array.isArray(rawSubs) && rawSubs.some(x => x.status === 'running')) return 'active';
    return 'idle';
  }

  function inferToolIcon(actor) {
    if (actor.mode === 'waiting') return 'question';
    const parts = [actor.detail || ''];
    for (const sub of actor.subAgents || []) {
      if (sub.status === 'running' && sub.detail) parts.push(sub.detail);
    }
    const text = parts.join(' ').toLowerCase();
    if (/edit|write|patch|create|refactor|css|html|xaml/.test(text)) return 'edit';
    if (/read|search|grep|glob|find|research|list|inspect|web/.test(text)) return 'search';
    if (/bash|run|test|build|exec|cmd|pwsh|git|deploy|npm|dotnet/.test(text)) return 'bolt';
    const fallback = ['edit', 'search', 'bolt'];
    return fallback[hashStr(actor.id) % fallback.length];
  }

  // --- Querschnitt-Raumgeometrie (skaliert sauber über beliebige Breiten, inkl. 4:1 Ultrawide) ---
  function buildLayout(vw, vh, workCount = 4) {
    const skyTop = 3;
    const skyH = Math.max(44, Math.round(vh * 0.26));
    const beamY = skyTop + skyH;
    const beamH = 7;
    const roomTop = beamY + beamH;
    const floorY = Math.round(vh * 0.73);
    const floorH = vh - floorY;
    const roomH = floorY - roomTop;

    // Horizontale Raumaufteilung (100 % der Breite sinnvoll genutzt)
    const wallThick = 6;
    let loungeW = hideExited ? 0 : Math.max(76, Math.min(138, Math.round(vw * 0.165)));
    let cafeW = hideExited
      ? Math.max(135, Math.min(270, Math.round(vw * 0.36)))
      : Math.max(120, Math.min(245, Math.round(vw * 0.295)));
    let studioW = vw - cafeW - loungeW - (hideExited ? wallThick : wallThick * 2);
    if (studioW < 170) {
      const deficit = 170 - studioW;
      cafeW = Math.max(96, cafeW - Math.round(deficit * 0.65));
      if (!hideExited) loungeW = Math.max(66, loungeW - Math.round(deficit * 0.35));
      studioW = vw - cafeW - loungeW - (hideExited ? wallThick : wallThick * 2);
    }

    const studioX = 0;
    const wall1X = studioW;
    const cafeX = wall1X + wallThick;
    const wall2X = hideExited ? vw : cafeX + cafeW;
    const loungeX = hideExited ? vw : wall2X + wallThick;

    // Panoramafenster-Unterteilung oben (4 bis 7 Scheiben je nach Breite)
    const paneCount = Math.max(4, Math.min(7, Math.round(vw / 95)));
    const skylightPanes = [];
    const innerPad = 8;
    const usableSkyW = vw - innerPad * 2;
    const paneGap = 4;
    const paneW = (usableSkyW - paneGap * (paneCount - 1)) / paneCount;
    for (let i = 0; i < paneCount; i++) {
      skylightPanes.push({
        idx: i,
        x: Math.round(innerPad + i * (paneW + paneGap)),
        y: skyTop,
        w: Math.round(paneW),
        h: skyH,
      });
    }

    // Ausstattung im Dev-Studio (links Server-Rack, rechts Bücherregal, dazwischen dynamische 2er-Inseln)
    const serverRack = {
      x: studioX + 12,
      y: floorY + 2,
      w: 22,
      h: Math.min(54, Math.max(38, roomH - 16)),
    };
    const bookcase = {
      x: studioX + studioW - 26,
      y: floorY + 2,
      w: 22,
      h: Math.min(50, Math.max(36, roomH - 18)),
    };

    // Dynamische Anzahl 2er-Arbeitsinseln (keine endlosen leeren Tische!)
    const deskZoneLeft = serverRack.x + serverRack.w + 14;
    const deskZoneRight = bookcase.x - 12;
    const deskZoneW = Math.max(80, deskZoneRight - deskZoneLeft);
    const islandW = deskZoneW < 150 ? 50 : 58;
    const maxIslands = Math.max(1, Math.min(5, Math.floor(deskZoneW / (islandW + 10))));
    const wantedIslands = Math.max(workCount > 0 ? Math.ceil(workCount / 2) : 1, studioW >= 250 ? 2 : 1);
    const islandCount = Math.min(maxIslands, wantedIslands);

    const islands = [];
    const desks = [];
    const deskSeatY = floorY + Math.min(10, Math.max(6, Math.round(floorH * 0.18)));

    for (let i = 0; i < islandCount; i++) {
      const cx = Math.round(deskZoneLeft + ((i + 0.5) / islandCount) * deskZoneW);
      islands.push({
        idx: i,
        cx,
        y: deskSeatY,
        w: islandW,
      });
      const halfSeat = Math.round(islandW * 0.36);
      // Linker Platz (schaut nach rechts) & Rechter Platz (schaut nach links)
      desks.push({
        idx: i * 2,
        islandIdx: i,
        side: -1,
        facing: 1,
        x: cx - Math.round(islandW * 0.25),
        seatX: cx - halfSeat,
        seatY: deskSeatY,
      });
      desks.push({
        idx: i * 2 + 1,
        islandIdx: i,
        side: 1,
        facing: -1,
        x: cx + Math.round(islandW * 0.25),
        seatX: cx + halfSeat,
        seatY: deskSeatY,
      });
    }

    // Wand-Deko im Dev-Studio (Code-Monitor & Scrum-Whiteboard zentriert über den Inseln)
    const wallMidY = roomTop + Math.round(roomH * 0.42);
    const wallMonitor = {
      x: Math.round(deskZoneLeft + deskZoneW * 0.24) - 22,
      y: Math.max(roomTop + 14, wallMidY - 14),
      w: 44,
      h: 24,
    };
    const whiteboard = {
      x: Math.round(deskZoneLeft + deskZoneW * 0.72) - 23,
      y: Math.max(roomTop + 14, wallMidY - 14),
      w: 46,
      h: 25,
    };

    // Kaffee-Bar: Theke hinten + 2..3 runde Bistrotische vorne
    const counterY = floorY - 2;
    const bistroCount = Math.max(2, Math.min(3, Math.floor((cafeW - 14) / 56)));
    const bistroTables = [];
    const coffeeSpots = [];
    const bistroSeatY = floorY + Math.min(12, Math.max(7, Math.round(floorH * 0.26)));

    for (let i = 0; i < bistroCount; i++) {
      const tx = Math.round(cafeX + 12 + ((i + 0.5) / bistroCount) * (cafeW - 24));
      bistroTables.push({ x: tx, y: bistroSeatY });
      coffeeSpots.push({ x: tx - 13, y: bistroSeatY, facing: 1, pose: 'sit', layer: 1 });
      coffeeSpots.push({ x: tx + 13, y: bistroSeatY, facing: -1, pose: 'sit', layer: 1 });
    }
    // Stehplätze an der Kaffee-Theke (hintere Ebene, falls mehr als 4-6 Leute Pause machen)
    const standSlots = Math.max(3, Math.min(6, Math.floor((cafeW - 24) / 28)));
    for (let i = 0; i < standSlots; i++) {
      const sx = Math.round(cafeX + 16 + ((i + 0.5) / standSlots) * (cafeW - 32));
      coffeeSpots.push({
        x: sx,
        y: floorY - 3,
        facing: i % 2 === 0 ? 1 : -1,
        pose: 'stand',
        layer: 0,
      });
    }

    // Feierabend-Lounge: Sofa + Sessel/Teppich
    const sofaCx = loungeX + Math.round(loungeW * 0.54);
    const sofaW = Math.min(loungeW - 24, 62);
    const sofaY = floorY + 2;
    const sofaSpots = hideExited ? [] : [
      { x: sofaCx - Math.round(sofaW * 0.24), y: sofaY, pose: 'lounge', facing: 1 },
      { x: sofaCx + Math.round(sofaW * 0.24), y: sofaY, pose: 'lounge', facing: -1 },
      { x: sofaCx, y: sofaY + 1, pose: 'sit', facing: 1 },
      { x: loungeX + 16, y: floorY + 9, pose: 'sit', facing: 1 },
      { x: loungeX + loungeW - 16, y: floorY + 9, pose: 'sit', facing: -1 },
    ];

    // Pflanzen (Boden + Hängepflanzen von der Decke)
    const plants = [
      { x: studioX + 42, y: floorY + 4, kind: 'monstera' },
      { x: wall1X - 6, y: floorY + 12, kind: 'fern' },
      { x: cafeX + 10, y: floorY + 11, kind: 'palm' },
    ];
    if (!hideExited) {
      plants.push({ x: loungeX + loungeW - 10, y: floorY + 11, kind: 'monstera' });
    }

    const hangingPlants = [
      { x: studioX + 26, y: roomTop },
      { x: Math.round(deskZoneLeft + deskZoneW * 0.48), y: roomTop },
      { x: Math.round(deskZoneLeft + deskZoneW * 0.88), y: roomTop },
    ];

    // Flocke-Wegpunkte quer durch den gesamten warmen Holzboden
    const alpacaY = floorY + Math.min(18, Math.max(11, Math.round(floorH * 0.42)));

    return {
      vw,
      vh,
      skyTop,
      skyH,
      beamY,
      beamH,
      roomTop,
      roomH,
      floorY,
      floorH,
      wallThick,
      studioX,
      studioW,
      wall1X,
      cafeX,
      cafeW,
      wall2X,
      loungeX,
      loungeW,
      skylightPanes,
      serverRack,
      bookcase,
      wallMonitor,
      whiteboard,
      islands,
      desks,
      counterY,
      bistroTables,
      coffeeSpots,
      sofa: { cx: sofaCx, y: sofaY, w: sofaW },
      sofaSpots,
      plants,
      hangingPlants,
      alpacaY,
    };
  }

  function syncActors(snapPositions = false) {
    if (!api?.sessions) return;

    const list = api.sessions() || [];
    const activeIds = [];
    const waitingIds = [];
    const idleIds = [];
    const exitedIds = [];

    const now = Date.now();
    const classified = [];
    for (const s of list) {
      const rawSubs = getRawSubagents(s.id);
      const mode = classifyStatus(s, rawSubs);
      if (hideExited && mode === 'exited') continue;
      classified.push({ s, rawSubs, mode });
      if (mode === 'active') activeIds.push(s.id);
      else if (mode === 'waiting') waitingIds.push(s.id);
      else if (mode === 'idle') idleIds.push(s.id);
      else exitedIds.push(s.id);
    }

    // Raumlayout ggf. an geänderte Anzahl arbeitender Sessions anpassen (dynamische Inseln!)
    const workCount = activeIds.length + waitingIds.length;
    const sig = `${VW}x${VH}:${hideExited ? 1 : 0}:${Math.ceil(Math.max(1, workCount) / 2)}`;
    if (!layout || sig !== lastWorkSignature) {
      lastWorkSignature = sig;
      layout = buildLayout(VW, VH, workCount);
    }

    const seen = new Set();
    for (const { s, rawSubs, mode } of classified) {
      seen.add(s.id);
      let a = actors.get(s.id);
      if (!a) {
        const startSpot = layout.coffeeSpots[hashStr(s.id) % layout.coffeeSpots.length] || { x: layout.cafeX + 30, y: layout.floorY + 6, facing: 1 };
        a = {
          id: s.id,
          name: s.name || s.id.slice(0, 8),
          tool: s.agent || s.tool || 'claude',
          detail: s.detail || '',
          workdir: s.workCwd || s.cwd || '',
          appearance: appearanceFor(s.id),
          x: startSpot.x,
          y: startSpot.y,
          tx: startSpot.x,
          ty: startSpot.y,
          facing: startSpot.facing || 1,
          pose: 'stand',
          mode: 'idle',
          deskIdx: -1,
          subAgents: [],
          subTotalSeen: 0,
          isNew: true,
        };
        actors.set(s.id, a);
      }

      a.name = s.name || s.id.slice(0, 8);
      a.tool = s.agent || s.tool || 'claude';
      a.detail = s.detail || '';
      a.workdir = s.workCwd || s.cwd || '';
      a.rawStatus = s.status;
      a.mode = mode;
      a.subTotalSeen = Math.max(a.subTotalSeen || 0, rawSubs.length);

      a.subAgents = rawSubs.map((sub, i) => ({
        id: sub.id,
        parentId: s.id,
        parentName: a.name,
        slug: sub.name || sub.slug || sub.role || sub.id.slice(0, 8),
        role: sub.role || 'subagent',
        status: sub.status || 'running',
        detail: sub.detail || '',
        appearance: appearanceFor(sub.id),
        idx: i,
        ageMs: sub.mtimeMs ? Math.max(0, now - sub.mtimeMs) : (sub.ageMs || 0),
      }));
    }

    for (const id of Array.from(actors.keys())) {
      if (!seen.has(id)) actors.delete(id);
    }

    // Stabile Zuweisung der Arbeitsplätze (sowohl aktive als auch wartende sitzen an den Dev-Inseln!)
    const deskSeekers = [...activeIds, ...waitingIds];
    const usedDesks = new Set();

    for (const id of deskSeekers) {
      const a = actors.get(id);
      if (a.deskIdx >= 0 && a.deskIdx < layout.desks.length && !usedDesks.has(a.deskIdx)) {
        usedDesks.add(a.deskIdx);
      } else {
        a.deskIdx = -1;
      }
    }

    for (const id of deskSeekers) {
      const a = actors.get(id);
      if (a.deskIdx === -1 && layout.desks.length) {
        const pref = hashStr(id) % layout.desks.length;
        for (let k = 0; k < layout.desks.length; k++) {
          const idx = (pref + k) % layout.desks.length;
          if (!usedDesks.has(idx)) {
            a.deskIdx = idx;
            usedDesks.add(idx);
            break;
          }
        }
      }
    }

    deskSeekers.forEach((id, idx) => {
      const a = actors.get(id);
      if (a.deskIdx >= 0 && layout.desks[a.deskIdx]) {
        const d = layout.desks[a.deskIdx];
        a.tx = d.seatX;
        a.ty = d.seatY;
        a.facing = d.facing;
        a.pose = 'desk';
      } else {
        // Überlauf (sehr viele gleichzeitige aktive Sessions): zweiter Standplatz im Studio
        const ox = layout.studioX + 46 + ((idx * 29) % Math.max(40, layout.studioW - 92));
        a.tx = ox;
        a.ty = layout.floorY + 14;
        a.facing = idx % 2 === 0 ? 1 : -1;
        a.pose = 'stand';
      }
    });

    // Pause-Agenten entspannt auf Bistrotische + Kaffeetheke verteilen
    idleIds.forEach((id, idx) => {
      const a = actors.get(id);
      a.deskIdx = -1;
      const sp = layout.coffeeSpots[idx % layout.coffeeSpots.length];
      const ring = Math.floor(idx / layout.coffeeSpots.length);
      a.tx = sp.x + (ring ? ((idx % 2) * 2 - 1) * 7 : 0);
      a.ty = sp.y + ring * 4;
      a.facing = sp.facing || 1;
      a.pose = sp.pose || 'stand';
    });

    // Feierabend-Agenten aufs Lounge-Sofa
    exitedIds.forEach((id, idx) => {
      const a = actors.get(id);
      a.deskIdx = -1;
      if (layout.sofaSpots.length) {
        const sp = layout.sofaSpots[idx % layout.sofaSpots.length];
        const ring = Math.floor(idx / layout.sofaSpots.length);
        a.tx = sp.x + (ring ? ((idx % 2) * 2 - 1) * 5 : 0);
        a.ty = sp.y + ring * 4;
        a.facing = sp.facing || 1;
        a.pose = sp.pose || 'lounge';
      }
    });

    for (const a of actors.values()) {
      if (snapPositions || a.isNew) {
        a.x = a.tx;
        a.y = a.ty;
        a.isNew = false;
      }
    }

    updateStatsBar(activeIds.length, waitingIds.length, idleIds.length, exitedIds.length);
  }

  function updateStatsBar(nActive, nWaiting, nIdle, nExited) {
    lastStatsArgs = [nActive, nWaiting, nIdle, nExited];
    if (!statsEl) return;
    let subTotal = 0;
    let subRunning = 0;
    for (const a of actors.values()) {
      for (const sub of a.subAgents || []) {
        subTotal++;
        if (sub.status === 'running') subRunning++;
      }
    }
    if (!subTotal && pluginState?.totalActive) {
      subTotal = pluginState.totalActive;
      subRunning = pluginState.totalActive;
    }
    const subLabel = subRunning === subTotal ? `+${subTotal} Sub` : `${subRunning}/${subTotal} Sub`;
    const env = getEnvironmentState();
    const weatherText = env.temp !== null
      ? `${env.icon} ${env.temp}°C Bielefeld · ${env.timeStr}`
      : `${env.icon} Bielefeld · ${env.timeStr}`;
    const weatherTitle = [
      `Bielefeld · ${env.timeStr} Uhr`,
      env.tempExact !== null ? `${env.text} (${env.tempExact} °C)` : env.text,
      `Bewölkung: ${env.cloudCover}%${env.windSpeed !== null ? ` · Wind: ${env.windSpeed} km/h` : ''}`,
      `Sonnenaufgang: ${env.sunriseStr} · Sonnenuntergang: ${env.sunsetStr}`,
    ].join('\n');
    statsEl.innerHTML = `
      <span class="buero-pill s-active" title="Arbeitet aktiv im Dev-Studio"><span class="dot"></span>${nActive} tippt</span>
      ${subTotal > 0 ? `<span class="buero-pill s-sub" title="Sub-Agenten an den Arbeitsinseln"><span class="dot"></span>${subLabel}</span>` : ''}
      <span class="buero-pill s-waiting" title="Wartet auf deine Rückmeldung"><span class="dot"></span>${nWaiting} wartet</span>
      <span class="buero-pill s-idle" title="Entspannt in der Kaffee-Bar"><span class="dot"></span>${nIdle} Pause</span>
      ${!hideExited ? `<span class="buero-pill s-exited" title="Feierabend auf dem Lounge-Sofa"><span class="dot"></span>${nExited} Sofa</span>` : ''}
      <span class="buero-pill s-weather" title="${escapeHtml(weatherTitle)}">${escapeHtml(weatherText)}</span>
    `;
  }

  // --- Low-level Pixel-Helfer auf offCtx (VW × VH) ---
  function px(x, y, w, h, color) {
    offCtx.fillStyle = color;
    offCtx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function pxOutline(x, y, w, h, fill, outline = '#120e14') {
    const rx = Math.round(x);
    const ry = Math.round(y);
    const rw = Math.round(w);
    const rh = Math.round(h);
    offCtx.fillStyle = outline;
    offCtx.fillRect(rx - 1, ry, rw + 2, rh);
    offCtx.fillRect(rx, ry - 1, rw, rh + 2);
    offCtx.fillStyle = fill;
    offCtx.fillRect(rx, ry, rw, rh);
  }

  function drawShadow(cx, cy, rx, ry, alpha = 0.28) {
    offCtx.fillStyle = `rgba(10, 7, 12, ${alpha})`;
    const x0 = Math.round(cx - rx);
    const y0 = Math.round(cy - ry);
    const w = Math.round(rx * 2);
    const h = Math.round(ry * 2);
    if (h <= 2) {
      offCtx.fillRect(x0, y0, w, Math.max(1, h));
      return;
    }
    offCtx.fillRect(x0 + 2, y0, Math.max(1, w - 4), h);
    offCtx.fillRect(x0 + 1, y0 + 1, Math.max(1, w - 2), Math.max(1, h - 2));
  }

  function drawWarmGlow(cx, cy, r, alpha = 0.16, color = '255, 206, 120') {
    const g = offCtx.createRadialGradient(cx, cy, 1, cx, cy, r);
    g.addColorStop(0, `rgba(${color}, ${alpha})`);
    g.addColorStop(0.6, `rgba(${color}, ${alpha * 0.35})`);
    g.addColorStop(1, `rgba(${color}, 0)`);
    offCtx.fillStyle = g;
    offCtx.fillRect(Math.round(cx - r), Math.round(cy - r), Math.round(r * 2), Math.round(r * 2));
  }

  // --- 1. Panoramafenster oben: Bielefeld-Skyline + Sparrenburg + Live-Wetter ---
  function drawPanoramaSkyline(t, env) {
    const { vw, skyTop, skyH, beamY, beamH, skylightPanes } = layout;

    // Außenrahmen ums Fenster
    px(0, 0, vw, beamY + beamH, '#161b26');

    const sx = 6;
    const sw = vw - 12;
    const sy = skyTop;
    const sh = skyH;

    // Himmel-Bänder nach Tageszeit & Wetter
    let skyBands;
    if (env.phase === 'night') {
      skyBands = ['#0b1224', '#101b36', '#162547', '#1e3058'];
    } else if (env.phase === 'dawn') {
      skyBands = ['#312e59', '#6b4973', '#c87368', '#f2b880'];
    } else if (env.phase === 'dusk') {
      skyBands = ['#1e2952', '#4c3a6e', '#a85566', '#e89566'];
    } else if (env.kind === 'overcast' || env.kind === 'rain' || env.kind === 'storm' || env.kind === 'fog') {
      skyBands = ['#5b6f86', '#72879e', '#8ba0b5', '#a3b6c9'];
    } else if (env.wintry) {
      skyBands = ['#4f8fd4', '#72aee6', '#9ccaf2', '#c8e4fa'];
    } else {
      skyBands = ['#2e7bd6', '#569ee8', '#86c1f5', '#bce0fc'];
    }

    const bandH = Math.ceil(sh / skyBands.length);
    for (let i = 0; i < skyBands.length; i++) {
      px(sx, sy + i * bandH, sw, Math.min(bandH, sy + sh - (sy + i * bandH)), skyBands[i]);
    }

    // Sterne bei Nacht / Dämmerung
    if (env.phase === 'night' || env.phase === 'dusk') {
      for (let i = 0; i < 36; i++) {
        const stx = sx + 6 + ((i * 53 + 17) % Math.max(20, sw - 12));
        const sty = sy + 3 + ((i * 29 + 7) % Math.max(10, Math.round(sh * 0.55)));
        const tw = ((Math.floor(t * 2 + i) % 5) === 0) ? '#fef08a' : '#e2e8f0';
        px(stx, sty, 1, 1, tw);
      }
    }

    // Sonne oder Mond
    const bodyX = Math.round(sx + 24 + env.dayProgress * Math.max(40, sw - 48));
    const arc = Math.sin(env.dayProgress * Math.PI);
    const bodyY = Math.round(sy + sh * 0.48 - arc * (sh * 0.30));
    if (env.isDay && env.kind !== 'overcast' && env.kind !== 'storm') {
      drawWarmGlow(bodyX + 3, bodyY + 3, 18, 0.28, '255, 240, 175');
      px(bodyX, bodyY, 6, 6, '#fef08a');
      px(bodyX + 1, bodyY + 1, 4, 4, '#fffbeb');
    } else if (!env.isDay) {
      px(bodyX, bodyY, 6, 6, '#e2e8f0');
      px(bodyX + 2, bodyY, 4, 4, skyBands[0]); // Mondsichel
    }

    // Treibende Pixel-Wolken (Anzahl nach Bewölkung)
    const cloudCount = Math.max(2, Math.min(9, Math.round((env.cloudCover / 100) * 8) + 1));
    const cloudCol = env.phase === 'night' ? '#263859' : (env.kind === 'rain' || env.kind === 'storm' ? '#64748b' : '#f1f5f9');
    const cloudShade = env.phase === 'night' ? '#1c2b47' : (env.kind === 'rain' || env.kind === 'storm' ? '#475569' : '#cbd5e1');
    for (let i = 0; i < cloudCount; i++) {
      const cw = 18 + (i % 3) * 10;
      const speed = 2.2 + (i % 3) * 1.1;
      const cx = sx + (((i * 79 + t * speed) % (sw + 50)) - 25);
      const cy = sy + 5 + (i % 3) * Math.max(5, Math.round(sh * 0.16));
      px(cx + 3, cy, cw - 6, 3, cloudCol);
      px(cx, cy + 2, cw, 4, cloudCol);
      px(cx + 2, cy + 5, cw - 4, 2, cloudShade);
    }

    // Ferne Teutoburger-Wald-Hügelkette
    const horizonY = sy + sh;
    const hillFar = env.phase === 'night' ? '#18243d' : (env.wintry ? '#7b93ad' : '#5e7e99');
    const hillNear = env.phase === 'night' ? '#1e2c4a' : (env.wintry ? '#93acc4' : '#4a6b82');
    const snowCap = env.phase === 'night' ? '#94a3b8' : '#eef6ff';

    // Sparrenburg immer perfekt mittig in der ersten/zweiten Fensterscheibe einrahmen (nie hinter einem Pfosten!)
    const burgPane = skylightPanes[skylightPanes.length >= 5 ? 1 : 0] || { x: sx, w: sw * 0.25 };
    const burgX = Math.round(burgPane.x + burgPane.w * 0.5);
    const burgNorm = (burgX - sx) / Math.max(1, sw);

    for (let x = sx; x < sx + sw; x += 2) {
      const norm = (x - sx) / Math.max(1, sw);
      const sparrenDist = Math.abs(norm - burgNorm);
      const sparrenBump = sparrenDist < 0.13 ? Math.cos((sparrenDist / 0.13) * (Math.PI / 2)) * (sh * 0.36) : 0;
      const wave = Math.sin(norm * Math.PI * 5 + 0.6) * 4 + Math.cos(norm * Math.PI * 9) * 2;
      const hFar = Math.max(8, Math.round(sh * 0.24 + sparrenBump + wave));
      px(x, horizonY - hFar, 2, hFar, hillFar);
      if (env.wintry && hFar > 12) {
        px(x, horizonY - hFar, 2, 2, snowCap);
      }
    }

    // Sparrenburg auf dem Sparrenberg (ikonisches Bielefeld-Wahrzeichen!)
    const burgBaseY = Math.round(horizonY - sh * 0.56);
    const burgCol = env.phase === 'night' ? '#2c3d5e' : '#536880';
    const burgHi = env.phase === 'night' ? '#3d5178' : '#7389a3';
    // Ringmauer + Bastionen
    px(burgX - 15, burgBaseY + 2, 30, 8, burgCol);
    px(burgX - 17, burgBaseY + 5, 34, 6, burgCol);
    if (env.wintry) px(burgX - 15, burgBaseY + 1, 30, 2, snowCap);
    // Bergfried (Turm mit Zinnen)
    px(burgX - 4, burgBaseY - 12, 8, 15, burgCol);
    px(burgX - 3, burgBaseY - 11, 2, 13, burgHi);
    px(burgX - 5, burgBaseY - 14, 10, 3, burgCol);
    px(burgX - 5, burgBaseY - 15, 2, 1, burgCol);
    px(burgX - 1, burgBaseY - 15, 2, 1, burgCol);
    px(burgX + 3, burgBaseY - 15, 2, 1, burgCol);
    if (env.wintry) px(burgX - 4, burgBaseY - 14, 8, 1, snowCap);
    // Kleines Fähnchen auf dem Turm
    px(burgX, burgBaseY - 19, 1, 4, '#cbd5e1');
    px(burgX + 1, burgBaseY - 19, 3, 2, '#ef4444');
    if (env.phase === 'night' || env.phase === 'dusk') {
      px(burgX - 1, burgBaseY - 7, 2, 2, '#fcd34d');
      px(burgX - 9, burgBaseY + 5, 2, 2, '#fcd34d');
      px(burgX + 7, burgBaseY + 5, 2, 2, '#fcd34d');
    }

    // Bielefeld-Altstadt-Silhouette (Kirchtürme ebenfalls sauber in ihren Fensterscheiben)
    const cityCol = env.phase === 'night' ? '#172033' : '#51657a';
    const roofCol = env.phase === 'night' ? '#222f47' : (env.wintry ? '#dce9f7' : '#7b4b3a');
    const c1Pane = skylightPanes[Math.min(skylightPanes.length - 1, Math.floor(skylightPanes.length * 0.5))] || { x: sx + sw * 0.4, w: 60 };
    const church1X = Math.round(c1Pane.x + c1Pane.w * 0.55);
    px(church1X - 4, horizonY - 22, 8, 22, cityCol);
    px(church1X - 3, horizonY - 29, 2, 7, cityCol);
    px(church1X + 1, horizonY - 29, 2, 7, cityCol);
    px(church1X - 2, horizonY - 32, 1, 3, cityCol);
    px(church1X + 1, horizonY - 32, 1, 3, cityCol);

    const c2Pane = skylightPanes[Math.min(skylightPanes.length - 1, skylightPanes.length - 2)] || { x: sx + sw * 0.72, w: 60 };
    const church2X = Math.round(c2Pane.x + c2Pane.w * 0.48);
    px(church2X - 4, horizonY - 20, 8, 20, cityCol);
    px(church2X - 2, horizonY - 28, 4, 8, cityCol);
    px(church2X - 1, horizonY - 33, 2, 5, cityCol);

    // Giebelhäuser im Vordergrund der Skyline
    const houseStep = 20;
    for (let hx = sx + 4; hx < sx + sw - 12; hx += houseStep) {
      const hSeed = hashStr('h' + hx);
      const hw = 12 + (hSeed % 7);
      const hh = 7 + (hSeed % 8);
      px(hx, horizonY - hh, hw, hh, hillNear);
      // Spitzdach / Schneehaube
      for (let r = 0; r < 4; r++) {
        px(hx - 1 + r, horizonY - hh - 1 - r, Math.max(2, hw + 2 - r * 2), 1, roofCol);
      }
      if (env.phase === 'night' || env.phase === 'dusk') {
        if (hSeed % 3 !== 0) px(hx + 3, horizonY - hh + 2, 2, 2, '#fde68a');
        if (hSeed % 2 === 0 && hw > 13) px(hx + hw - 5, horizonY - hh + 2, 2, 2, '#fcd34d');
      }
    }

    // Niederschlag (Schneeflocken oder Regen)
    if (env.kind === 'snow') {
      const count = Math.round(sw / 9);
      for (let i = 0; i < count; i++) {
        const fx = sx + ((i * 37 + Math.sin(t * 1.4 + i) * 6 + t * 4) % sw + sw) % sw;
        const fy = sy + ((i * 19 + t * (10 + (i % 4) * 3)) % sh);
        px(fx, fy, 1, 1, '#ffffff');
      }
    } else if (env.kind === 'rain' || env.kind === 'storm') {
      const count = Math.round(sw / 7);
      for (let i = 0; i < count; i++) {
        const rx = sx + ((i * 29 + t * 28) % sw);
        const ry = sy + ((i * 17 + t * 65) % sh);
        px(rx, ry, 1, 3, 'rgba(186, 230, 253, 0.72)');
      }
      if (env.kind === 'storm' && (Math.floor(t * 3) % 19 === 0)) {
        px(sx, sy, sw, sh, 'rgba(255, 255, 255, 0.22)');
      }
    } else if (env.kind === 'fog') {
      px(sx, horizonY - 12, sw, 12, 'rgba(226, 232, 240, 0.25)');
    }

    // Schräge Loft-Rahmen-Ecken & Fensterstreben (wie im Mockup!)
    for (let i = 0; i < skylightPanes.length; i++) {
      const p = skylightPanes[i];
      // Dezenter diagonaler Glas-Glanz
      offCtx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      offCtx.fillRect(p.x + 5, p.y + 3, 4, p.h - 6);
      offCtx.fillRect(p.x + 11, p.y + 3, 2, p.h - 6);
      // Fenster-Rahmenpfosten dazwischen
      if (i > 0) {
        const prev = skylightPanes[i - 1];
        const gx = prev.x + prev.w;
        px(gx, skyTop - 1, p.x - gx, skyH + 2, '#1e2433');
        px(gx + 1, skyTop, 1, skyH, '#334155');
      }
    }
    // Oberer und unterer Fensterrahmen
    px(0, 0, vw, skyTop, '#151924');
    px(0, skyTop, 7, skyH, '#151924');
    px(vw - 7, skyTop, 7, skyH, '#151924');

    // Kräftiger dunkler Stahl-/Holzbalken unterhalb der Fensterfront
    px(0, beamY, vw, beamH, '#1a1e29');
    px(0, beamY, vw, 1, '#334155');
    px(0, beamY + beamH - 1, vw, 1, '#0c0f16');
  }

  // --- 2. Warmer Holzdielen-Boden & Raumwände ---
  function drawStudioShell(env) {
    const { vw, vh, roomTop, roomH, floorY, floorH, wallThick, studioX, studioW, wall1X, cafeX, cafeW, wall2X, loungeX, loungeW } = layout;

    const nightDim = env.phase === 'night';

    // Wandfarben (warm & einladend — abends gemütlich gedimmt, tagsüber freundlich warm)
    const studioWall = nightDim ? '#4b3b34' : '#7b6150';
    const studioWallHi = nightDim ? '#5a473e' : '#8c705d';
    const cafeWall = nightDim ? '#47362e' : '#705544';
    const loungeWall = nightDim ? '#352a2a' : '#58443d';

    // Raum 1: Dev-Studio Wand
    px(studioX, roomTop, studioW, roomH, studioWall);
    px(studioX, roomTop, studioW, 6, studioWallHi);
    // Holztäfelung / Sockelband unten an der Wand
    px(studioX, floorY - 12, studioW, 12, nightDim ? '#372822' : '#574033');
    px(studioX, floorY - 12, studioW, 1, nightDim ? '#4d3a31' : '#6f5343');

    // Raum 2: Kaffee-Bar Wand
    px(cafeX, roomTop, cafeW, roomH, cafeWall);
    px(cafeX, floorY - 12, cafeW, 12, nightDim ? '#33241d' : '#4e382b');

    // Raum 3: Feierabend-Lounge Wand
    if (!hideExited && loungeW > 0) {
      px(loungeX, roomTop, loungeW, roomH, loungeWall);
      px(loungeX, floorY - 10, loungeW, 10, nightDim ? '#261d1d' : '#3e2f2a');
    }

    // Warmer Holzdielen-Boden über die volle Breite
    const plankColors = nightDim
      ? ['#5a3d2b', '#523626', '#614330', '#4b3122']
      : ['#8c603e', '#805636', '#966844', '#764e30'];
    const plankH = 5;
    for (let y = floorY; y < vh; y += plankH) {
      const row = Math.floor((y - floorY) / plankH);
      const col = plankColors[row % plankColors.length];
      px(0, y, vw, Math.min(plankH, vh - y), col);
      px(0, y, vw, 1, 'rgba(30, 16, 8, 0.25)');
      // Vertikale Dielen-Stöße versetzt
      const step = 34;
      const off = (row % 2) * 17;
      for (let x = off; x < vw; x += step) {
        px(x, y, 1, Math.min(plankH, vh - y), 'rgba(30, 16, 8, 0.22)');
      }
    }
    // Weicher Schatten entlang der Wand-Boden-Kante
    px(0, floorY, vw, 3, 'rgba(12, 8, 6, 0.28)');

    // Trennwände zwischen den Räumen (dunkle Holzbalken + Durchgangs-Rahmen)
    const drawDividerWall = wx => {
      px(wx, roomTop, wallThick, roomH + 4, '#241c1b');
      px(wx + 1, roomTop, 1, roomH + 4, '#3d302c');
      px(wx + wallThick - 1, roomTop, 1, roomH + 4, '#140f0f');
    };
    drawDividerWall(wall1X);
    if (!hideExited) drawDividerWall(wall2X);

    // Außenränder links/rechts
    px(0, roomTop, 3, vh - roomTop, '#181418');
    px(vw - 3, roomTop, 3, vh - roomTop, '#181418');
  }

  // --- 3. Raum 1 Ausstattung: Server-Rack, Code-Wandmonitor, Whiteboard, Bücherregal, Deckenlicht ---
  function drawDevStudioDecor(t, hasWaiting) {
    const { roomTop, floorY, studioX, studioW, serverRack, bookcase, wallMonitor, whiteboard, islands, hangingPlants } = layout;

    // Decken-LED-Leisten über den Arbeitsinseln + warmer Lichtkegel
    for (const isl of islands) {
      px(isl.cx - 18, roomTop + 3, 36, 3, '#1e2430');
      px(isl.cx - 16, roomTop + 5, 32, 1, '#fef3c7');
      drawWarmGlow(isl.cx, roomTop + 26, 46, 0.14, '255, 224, 155');
    }

    // Hängepflanzen von der Decke
    for (let i = 0; i < hangingPlants.length; i++) {
      const hp = hangingPlants[i];
      const sway = Math.round(Math.sin(t * 1.3 + i * 2) * 0.7);
      px(hp.x, hp.y, 1, 7, '#5c4b40');
      pxOutline(hp.x - 3, hp.y + 7, 7, 5, '#b4654a', '#261814');
      px(hp.x - 5 + sway, hp.y + 5, 4, 3, '#22c55e');
      px(hp.x + 2 + sway, hp.y + 5, 4, 3, '#16a34a');
      px(hp.x - 3, hp.y + 4, 6, 3, '#4ade80');
      px(hp.x - 5 + sway, hp.y + 9, 2, 5, '#15803d');
      px(hp.x + 4 + sway, hp.y + 10, 2, 4, '#22c55e');
    }

    // Blinkendes Server-Rack links
    const sr = serverRack;
    const srTop = sr.y - sr.h;
    drawShadow(sr.x + sr.w / 2, sr.y + 1, sr.w / 2 + 2, 2, 0.35);
    pxOutline(sr.x, srTop, sr.w, sr.h, '#222938', '#0c1017');
    px(sr.x + 2, srTop + 2, sr.w - 4, sr.h - 4, '#131824');
    const slots = Math.floor((sr.h - 8) / 7);
    for (let i = 0; i < slots; i++) {
      const sy = srTop + 4 + i * 7;
      px(sr.x + 3, sy, sr.w - 6, 5, '#1e2636');
      px(sr.x + 5, sy + 2, sr.w - 13, 1, '#334155');
      // Blinkende Status-LEDs
      const blink1 = ((Math.floor(t * 5 + i * 2) % 4) !== 0);
      const blink2 = ((Math.floor(t * 3 + i * 5) % 3) === 0);
      px(sr.x + sr.w - 7, sy + 2, 2, 1, blink1 ? '#34d399' : '#065f46');
      px(sr.x + sr.w - 4, sy + 2, 1, 1, blink2 ? '#38bdf8' : (hasWaiting && i === 0 ? '#fbbf24' : '#1e3a5f'));
    }

    // Großer Wand-Code-Monitor
    if (studioW >= 220) {
      const wm = wallMonitor;
      pxOutline(wm.x, wm.y, wm.w, wm.h, '#1e2636', '#0e131d');
      px(wm.x + 2, wm.y + 2, wm.w - 4, wm.h - 4, '#0d1522');
      const codeColors = ['#34d399', '#60a5fa', '#c084fc', '#fbbf24', '#94a3b8'];
      const scroll = Math.floor(t * 2);
      for (let r = 0; r < 6; r++) {
        const lineSeed = (r + scroll) % 10;
        const lw1 = 8 + ((lineSeed * 7) % 12);
        const lw2 = 6 + ((lineSeed * 5) % 10);
        const ly = wm.y + 4 + r * 3;
        px(wm.x + 4, ly, lw1, 1, codeColors[lineSeed % codeColors.length]);
        px(wm.x + 22, ly, Math.min(lw2, wm.w - 26), 1, codeColors[(lineSeed + 2) % codeColors.length]);
      }
    }

    // Scrum-Whiteboard an der Rückwand
    if (studioW >= 260) {
      const wb = whiteboard;
      pxOutline(wb.x, wb.y, wb.w, wb.h, '#d6cfc2', '#3a2c22');
      px(wb.x + 2, wb.y + 2, wb.w - 4, wb.h - 4, '#f1ece2');
      // 3 Spalten + bunte Post-its
      px(wb.x + 15, wb.y + 5, 1, wb.h - 9, '#cbd5e1');
      px(wb.x + 30, wb.y + 5, 1, wb.h - 9, '#cbd5e1');
      px(wb.x + 4, wb.y + 4, 8, 2, '#64748b');
      px(wb.x + 18, wb.y + 4, 9, 2, '#64748b');
      px(wb.x + 33, wb.y + 4, 8, 2, '#64748b');
      // Post-its
      px(wb.x + 5, wb.y + 8, 5, 4, '#fde047');
      px(wb.x + 5, wb.y + 14, 5, 4, '#93c5fd');
      px(wb.x + 19, wb.y + 8, 5, 4, '#86efac');
      px(wb.x + 19, wb.y + 14, 5, 4, hasWaiting && Math.floor(t * 3) % 2 === 0 ? '#f59e0b' : '#fdba74');
      px(wb.x + 34, wb.y + 8, 5, 4, '#c4b5fd');
      px(wb.x + 34, wb.y + 14, 5, 4, '#86efac');
      // Marker-Ablage
      px(wb.x + 8, wb.y + wb.h - 1, 16, 2, '#5c4b40');
    }

    // Holz-Bücherregal rechts an der Trennwand
    const bk = bookcase;
    const bkTop = bk.y - bk.h;
    drawShadow(bk.x + bk.w / 2, bk.y + 1, bk.w / 2 + 1, 2, 0.32);
    pxOutline(bk.x, bkTop, bk.w, bk.h, '#6b4226', '#21130b');
    px(bk.x + 2, bkTop + 2, bk.w - 4, bk.h - 4, '#3d2415');
    const bookCols = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#e2e8f0'];
    const shelves = Math.max(3, Math.floor((bk.h - 6) / 10));
    for (let s = 0; s < shelves; s++) {
      const sy = bkTop + 3 + s * 10;
      px(bk.x + 2, sy + 8, bk.w - 4, 2, '#7c4d2d');
      let bx = bk.x + 3;
      for (let b = 0; b < 5 && bx < bk.x + bk.w - 4; b++) {
        const bw = 2 + ((s + b) % 2);
        const bh = 6 + ((s * 3 + b) % 2);
        px(bx, sy + 8 - bh, bw, bh, bookCols[(s * 5 + b) % bookCols.length]);
        bx += bw + 1;
      }
    }
    // Kleine Topfpflanze oben auf dem Bücherregal
    pxOutline(bk.x + 6, bkTop - 5, 6, 4, '#c26d4a', '#261814');
    px(bk.x + 5, bkTop - 9, 8, 4, '#22c55e');
    px(bk.x + 7, bkTop - 11, 4, 3, '#4ade80');
  }

  // --- 4. Raum 2 Ausstattung: Gemütliche Kaffee-Bar ---
  function drawCoffeeBarDecor(t) {
    const { roomTop, floorY, cafeX, cafeW, bistroTables } = layout;

    // 3 warme Hängelampen + goldene Lichtkegel
    const lampCount = Math.max(2, Math.min(3, Math.round(cafeW / 60)));
    for (let i = 0; i < lampCount; i++) {
      const lx = Math.round(cafeX + ((i + 0.5) / lampCount) * cafeW);
      px(lx, roomTop, 1, 14, '#1e1b18');
      pxOutline(lx - 3, roomTop + 14, 7, 4, '#d97706', '#29170a');
      px(lx - 2, roomTop + 17, 5, 2, '#fef08a');
      drawWarmGlow(lx, roomTop + 30, 38, 0.19, '255, 212, 130');
    }

    // Gerahmte Café-Menütafeln an der Rückwand
    const boardCount = Math.max(2, Math.min(3, Math.floor((cafeW - 22) / 36)));
    for (let i = 0; i < boardCount; i++) {
      const mx = Math.round(cafeX + 12 + ((i + 0.5) / boardCount) * (cafeW - 24)) - 11;
      const my = roomTop + 21;
      pxOutline(mx, my, 22, 17, '#27201d', '#5c4030');
      px(mx + 3, my + 4, 10, 1, '#e2e8f0');
      px(mx + 3, my + 7, 15, 1, '#94a3b8');
      px(mx + 3, my + 10, 12, 1, '#94a3b8');
      px(mx + 3, my + 13, 14, 1, '#fbbf24');
    }

    // Holz-Kaffeetheke hinten
    const cLeft = cafeX + 10;
    const cW = cafeW - 20;
    const cTop = floorY - 19;
    pxOutline(cLeft, cTop, cW, 18, '#6e472d', '#1f120b');
    px(cLeft - 1, cTop - 2, cW + 2, 3, '#a47148'); // Thekenplatte
    px(cLeft, cTop - 2, cW, 1, '#c69368');
    // Holz-Paneele vorne an der Theke
    for (let x = cLeft + 6; x < cLeft + cW - 4; x += 12) {
      px(x, cTop + 3, 8, 12, '#583721');
    }

    // Glänzende Espressomaschine mittig auf der Theke + animierter Dampf!
    const emX = Math.round(cafeX + cafeW * 0.52) - 11;
    const emY = cTop - 16;
    pxOutline(emX, emY, 22, 14, '#cbd5e1', '#1e293b');
    px(emX + 2, emY + 2, 18, 4, '#94a3b8');
    px(emX + 3, emY + 7, 16, 6, '#334155');
    px(emX + 6, emY + 10, 3, 3, '#f8fafc'); // Tasse 1
    px(emX + 13, emY + 10, 3, 3, '#f8fafc'); // Tasse 2
    px(emX + 4, emY + 3, 2, 1, '#ef4444'); // Status-Lampe
    px(emX + 8, emY + 3, 2, 1, '#22c55e');
    // Aufsteigender Pixel-Dampf
    const stOff = Math.floor(t * 4) % 4;
    px(emX + 7, emY - 3 - stOff, 1, 2, 'rgba(248, 250, 252, 0.65)');
    px(emX + 14, emY - 2 - ((stOff + 2) % 4), 1, 2, 'rgba(248, 250, 252, 0.55)');

    // Kaffeemühle links & Tassenstapel rechts auf der Theke
    pxOutline(cLeft + 5, cTop - 12, 8, 10, '#334155', '#0f172a');
    px(cLeft + 6, cTop - 15, 6, 3, '#78350f');
    if (cW > 95) {
      pxOutline(cLeft + cW - 14, cTop - 9, 8, 7, '#f8fafc', '#334155');
      px(cLeft + cW - 13, cTop - 6, 6, 1, '#cbd5e1');
    }

    // Runde Bistrotische im Vordergrund (Stühle/Figuren werden nach Y-Tiefe einsortiert)
    for (const bt of bistroTables) {
      drawShadow(bt.x, bt.y + 3, 10, 2, 0.3);
      // Tischfuß
      px(bt.x - 1, bt.y - 10, 3, 12, '#27201d');
      px(bt.x - 5, bt.y + 1, 11, 2, '#1e1815');
      // Runde Tischplatte
      pxOutline(bt.x - 10, bt.y - 12, 21, 4, '#9c6b45', '#27170d');
      px(bt.x - 8, bt.y - 12, 17, 1, '#be8c63');
      // Zwei kleine Kaffeetassen auf dem Tisch
      px(bt.x - 5, bt.y - 14, 3, 2, '#f8fafc');
      px(bt.x + 3, bt.y - 14, 3, 2, '#fef08a');
    }
  }

  // --- 5. Raum 3 Ausstattung: Gemütliche Feierabend-Lounge ---
  function drawLoungeDecor(t, env) {
    if (hideExited || layout.loungeW <= 0) return;
    const { roomTop, floorY, loungeX, loungeW, sofa } = layout;

    // Kleines Abendfenster hinten rechts
    const winW = Math.min(28, loungeW - 26);
    const winX = loungeX + loungeW - winW - 12;
    const winY = roomTop + 18;
    const winH = 26;
    pxOutline(winX, winY, winW, winH, env.phase === 'night' ? '#13203b' : '#72aee6', '#2b1f1a');
    px(winX + 2, winY + winH - 7, winW - 4, 5, env.wintry ? '#dce9f7' : '#334155');
    px(winX + Math.round(winW / 2), winY, 2, winH, '#2b1f1a');
    px(winX, winY + Math.round(winH / 2), winW, 2, '#2b1f1a');

    // Warme Hängeleuchte (Kugel) über dem Sofa
    px(sofa.cx, roomTop, 1, 14, '#1e1815');
    pxOutline(sofa.cx - 4, roomTop + 14, 9, 8, '#fde68a', '#78350f');
    px(sofa.cx - 2, roomTop + 16, 5, 4, '#fffbeb');
    drawWarmGlow(sofa.cx, roomTop + 26, 42, 0.24, '255, 200, 110');

    // Stehlampe links neben dem Sofa
    const flX = loungeX + 12;
    px(flX, floorY - 26, 2, 27, '#47362b');
    px(flX - 3, floorY, 8, 2, '#2e221b');
    pxOutline(flX - 4, floorY - 34, 10, 8, '#f59e0b', '#451a03');
    px(flX - 2, floorY - 32, 6, 4, '#fef08a');
    drawWarmGlow(flX + 1, floorY - 28, 26, 0.2, '255, 196, 105');

    // Gemütlicher Teppich vor dem Sofa
    const rugW = Math.min(loungeW - 16, sofa.w + 8);
    const rugX = Math.round(sofa.cx - rugW / 2);
    pxOutline(rugX, floorY + 7, rugW, 11, '#7c5347', '#3a241e');
    px(rugX + 2, floorY + 9, rugW - 4, 7, '#a37b6c');
    px(rugX + 4, floorY + 11, rugW - 8, 3, '#c7a495');

    // Plüschiges Chesterfield-Ledersofa
    const sx = Math.round(sofa.cx - sofa.w / 2);
    const sy = sofa.y;
    drawShadow(sofa.cx, sy + 4, sofa.w / 2 + 2, 3, 0.38);
    // Rückenlehne
    pxOutline(sx + 2, sy - 19, sofa.w - 4, 14, '#7c3f26', '#21100a');
    px(sx + 4, sy - 17, sofa.w - 8, 4, '#9a5233');
    // Knopf-Steppung
    for (let kx = sx + 8; kx < sx + sofa.w - 8; kx += 9) {
      px(kx, sy - 13, 2, 2, '#4d2414');
    }
    // Sitzpolster & Armlehnen
    pxOutline(sx, sy - 12, 6, 14, '#6b341e', '#21100a');
    pxOutline(sx + sofa.w - 6, sy - 12, 6, 14, '#6b341e', '#21100a');
    pxOutline(sx + 5, sy - 7, sofa.w - 10, 9, '#8c482b', '#21100a');
    px(sx + 7, sy - 6, sofa.w - 14, 2, '#ad5d3b');
    // Holzfüße
    px(sx + 2, sy + 2, 3, 2, '#1f120b');
    px(sx + sofa.w - 5, sy + 2, 3, 2, '#1f120b');
  }

  // --- 6. Dynamische 2er-Arbeitsinsel im Dev-Studio ---
  function drawDeskIsland(island, leftActor, rightActor, t) {
    const cx = island.cx;
    const y = island.y;
    const w = island.w;
    const x0 = Math.round(cx - w / 2);

    drawShadow(cx, y + 4, w / 2 + 6, 3, 0.34);

    // PC-Tower unterm Tisch
    pxOutline(x0 + 4, y - 10, 8, 12, '#1e2533', '#0b0e14');
    px(x0 + 6, y - 8, 2, 1, '#34d399');
    pxOutline(x0 + w - 12, y - 10, 8, 12, '#1e2533', '#0b0e14');
    px(x0 + w - 10, y - 8, 2, 1, '#38bdf8');

    // Tischbeine
    px(x0 + 1, y - 13, 3, 16, '#2e221b');
    px(x0 + w - 4, y - 13, 3, 16, '#2e221b');
    px(cx - 1, y - 13, 2, 15, '#241a15');

    // Holz-Tischplatte (2er-Insel)
    pxOutline(x0, y - 16, w, 4, '#9c6b45', '#24160d');
    px(x0 + 1, y - 16, w - 2, 1, '#be8c63');

    // Zwei Rücken-an-Rücken-Monitore in der Tischmitte
    const drawMon = (mx, actor, dir) => {
      const active = actor && (actor.mode === 'active' || actor.mode === 'waiting');
      // Monitor-Fuß
      px(mx + 2, y - 19, 3, 3, '#1e293b');
      // Monitor-Gehäuse (schräges Seitenprofil)
      pxOutline(mx, y - 31, 6, 13, '#1e293b', '#0a0e16');
      const scrX = dir > 0 ? mx : mx + 3;
      if (active) {
        const scrCol = actor.mode === 'waiting' ? '#f59e0b' : '#22c55e';
        px(scrX, y - 29, 3, 9, '#0f172a');
        px(scrX, y - 28 + (Math.floor(t * 5) % 4), 2, 2, scrCol);
        px(scrX, y - 24, 2, 2, '#38bdf8');
        drawWarmGlow(mx + (dir > 0 ? -4 : 9), y - 25, 14, 0.14, actor.mode === 'waiting' ? '251, 191, 36' : '74, 222, 128');
      } else {
        px(scrX, y - 29, 3, 9, '#162032');
      }
    };
    drawMon(cx - 8, leftActor, 1);
    drawMon(cx + 2, rightActor, -1);

    // Zwei warme Schreibtischlampen in der Inselmitte (gemütlicher Gold-Schein wie im Mockup!)
    px(cx - 1, y - 21, 2, 5, '#475569');
    pxOutline(cx - 4, y - 25, 8, 4, '#fde68a', '#78350f');
    px(cx - 2, y - 24, 4, 2, '#fffbeb');
    drawWarmGlow(cx, y - 20, 22, 0.22, '255, 214, 120');

    // Tastaturen & kleine Kaffeetassen links/rechts
    px(x0 + 8, y - 17, 9, 1, '#334155');
    px(x0 + w - 17, y - 17, 9, 1, '#334155');
    px(x0 + 18, y - 19, 3, 3, '#f8fafc');
    px(x0 + w - 21, y - 19, 3, 3, '#fef08a');
  }

  // --- 7. Topfpflanzen ---
  function drawPlant(p) {
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    drawShadow(x, y + 1, 6, 2, 0.3);
    pxOutline(x - 4, y - 7, 8, 7, '#b4654a', '#24140e');
    px(x - 5, y - 8, 10, 2, '#cc7a5b');
    px(x - 3, y - 6, 2, 5, '#d48668');
    if (p.kind === 'palm') {
      px(x - 1, y - 16, 2, 9, '#15803d');
      px(x - 7, y - 18, 6, 3, '#22c55e');
      px(x + 1, y - 19, 6, 3, '#4ade80');
      px(x - 5, y - 14, 10, 3, '#16a34a');
    } else if (p.kind === 'fern') {
      px(x - 6, y - 13, 12, 5, '#16a34a');
      px(x - 4, y - 16, 8, 4, '#4ade80');
      px(x - 7, y - 10, 4, 2, '#22c55e');
      px(x + 3, y - 10, 4, 2, '#22c55e');
    } else {
      // Monstera
      px(x - 6, y - 16, 5, 5, '#15803d');
      px(x + 1, y - 17, 5, 5, '#22c55e');
      px(x - 3, y - 20, 6, 5, '#4ade80');
      px(x - 2, y - 13, 4, 6, '#16a34a');
    }
  }

  // --- 8. Pixel-Sprechblasen über dem Kopf (Tool-Icons & Wartet-?) ---
  function drawThoughtBubble(cx, topY, kind, t) {
    const bob = kind === 'question' ? Math.round(Math.sin(t * 6) * 1.6) : Math.round(Math.sin(t * 3) * 0.6);
    const bx = Math.round(cx - 7);
    const by = Math.round(topY - 15 + bob);
    const isWait = kind === 'question';
    const bg = isWait ? '#f59e0b' : '#f8fafc';
    const border = isWait ? '#451a03' : '#1e293b';

    // Blasen-Körper + kleine Spitze unten
    pxOutline(bx, by, 14, 11, bg, border);
    px(cx - 1, by + 11, 3, 2, bg);
    px(cx - 2, by + 11, 1, 1, border);
    px(cx + 2, by + 11, 1, 1, border);
    px(cx, by + 13, 1, 1, border);

    if (kind === 'question') {
      // Großes knackiges "?"
      px(bx + 5, by + 2, 4, 1, '#fffbeb');
      px(bx + 8, by + 3, 2, 2, '#fffbeb');
      px(bx + 6, by + 5, 3, 1, '#fffbeb');
      px(bx + 6, by + 6, 2, 1, '#fffbeb');
      px(bx + 6, by + 8, 2, 2, '#fffbeb');
    } else if (kind === 'edit') {
      // Pixel-Stift (diagonal)
      px(bx + 8, by + 2, 3, 2, '#f59e0b');
      px(bx + 6, by + 4, 3, 2, '#fbbf24');
      px(bx + 4, by + 6, 3, 2, '#fbbf24');
      px(bx + 3, by + 8, 2, 1, '#334155');
    } else if (kind === 'search') {
      // Pixel-Lupe
      px(bx + 4, by + 2, 4, 1, '#2563eb');
      px(bx + 3, by + 3, 1, 3, '#2563eb');
      px(bx + 8, by + 3, 1, 3, '#2563eb');
      px(bx + 4, by + 6, 4, 1, '#2563eb');
      px(bx + 4, by + 3, 4, 3, '#bfdbfe');
      px(bx + 8, by + 6, 2, 2, '#1e293b');
      px(bx + 9, by + 8, 2, 1, '#1e293b');
    } else {
      // Pixel-Blitz (Bash / Test / Run)
      px(bx + 7, by + 1, 3, 2, '#eab308');
      px(bx + 5, by + 3, 4, 2, '#f59e0b');
      px(bx + 4, by + 5, 6, 2, '#eab308');
      px(bx + 6, by + 7, 3, 2, '#f59e0b');
      px(bx + 5, by + 9, 2, 1, '#ca8a04');
    }
  }

  // --- 9. Entwickler-Sprites im warmen 16-Bit-Seitenprofil ---
  function drawActorSprite(a, t) {
    const x = Math.round(a.x);
    const y = Math.round(a.y);
    const f = a.facing >= 0 ? 1 : -1;
    const ap = a.appearance;
    const moving = Math.hypot(a.tx - a.x, a.ty - a.y) > 0.6;
    const hovered = hoveredItem && hoveredItem.kind === 'actor' && hoveredItem.actor.id === a.id;

    // Gespiegelter Pixel-Helfer relativ zu (x, y) in Blickrichtung f
    const rpx = (dx, dy, w, h, col) => {
      const rx = f === 1 ? x + dx : x - dx - w;
      px(rx, y + dy, w, h, col);
    };
    const rpxOut = (dx, dy, w, h, fill, out = '#140f16') => {
      const rx = f === 1 ? x + dx : x - dx - w;
      pxOutline(rx, y + dy, w, h, fill, out);
    };

    if (hovered) {
      drawWarmGlow(x, y - 14, 18, 0.25, '56, 189, 248');
    }

    // Feierabend-Sofa: gemütlich zurückgelehnt / dösend
    if (a.mode === 'exited' && a.pose === 'lounge' && !moving) {
      const breath = Math.floor(t * 1.4 + ap.phase) % 2;
      // Beine auf dem Sofa
      rpxOut(-6, -9, 7, 4, ap.pants.base);
      // Oberkörper entspannt zurückgelehnt
      rpxOut(-2, -13 - breath, 7, 6 + breath, ap.shirt.base);
      rpx(-1, -12, 4, 2, ap.shirt.accent);
      // Kopf auf der Armlehne
      rpxOut(2, -19 - breath, 7, 6, ap.skin.base);
      rpx(2, -20 - breath, 7, 2, ap.hair.base);
      // Geschlossene Augen
      rpx(5, -16 - breath, 2, 1, '#1e293b');
      // Zzz
      const zStep = Math.floor(t * 1.8 + ap.phase) % 3;
      px(x + f * 5, y - 24 - zStep * 2, 3, 1, '#94a3b8');
      px(x + f * 6, y - 23 - zStep * 2, 1, 1, '#94a3b8');
      px(x + f * 5, y - 22 - zStep * 2, 3, 1, '#94a3b8');
      return;
    }

    drawShadow(x, y + 2, 7, 2, 0.34);

    // Bürostuhl / Bistrostuhl hinter der Figur (wenn sitzend)
    if ((a.pose === 'desk' || a.pose === 'sit') && !moving) {
      // Stuhl-Fuß & Rollen
      px(x - 1, y - 5, 2, 6, '#1e2430');
      px(x - 5, y + 1, 10, 2, '#1e2430');
      // Rückenlehne
      rpxOut(-7, -21, 3, 13, a.pose === 'desk' ? '#334155' : '#6b4226');
      rpxOut(-6, -9, 9, 3, a.pose === 'desk' ? '#1e293b' : '#57351e');
    }

    const walkBob = moving ? (Math.floor(t * 10 + ap.phase) % 2) : 0;
    const typeAnim = (a.mode === 'active' && !moving) ? (Math.floor(t * 9 + ap.phase) % 2) : 0;
    const stride = moving ? Math.round(Math.sin(t * 13 + ap.phase) * 2) : 0;

    // Beine / Hose
    if ((a.pose === 'desk' || a.pose === 'sit') && !moving) {
      rpxOut(-3, -10, 7, 4, ap.pants.base);
      rpxOut(2, -7, 3, 7, ap.pants.shade);
      rpx(2, -1, 4, 2, '#111827'); // Schuh
    } else {
      rpx(-3 - stride, -9, 3, 9, ap.pants.shade);
      rpx(1 + stride, -9, 3, 9, ap.pants.base);
      rpx(-3 - stride, -1, 4, 2, '#111827');
      rpx(1 + stride, -1, 4, 2, '#111827');
    }

    // Oberkörper / Shirt
    const torsoY = -19 - walkBob;
    rpxOut(-4, torsoY, 8, 10, ap.shirt.base);
    rpx(-3, torsoY + 1, 3, 8, ap.shirt.shade);
    rpx(1, torsoY + 1, 2, 3, ap.shirt.accent);

    // Arme (tippend am Tisch / Kaffeetasse haltend / normal)
    if (a.pose === 'desk' && !moving) {
      // Arme nach vorne zur Tastatur
      rpxOut(2, torsoY + 4 + typeAnim, 7, 3, ap.shirt.base);
      rpx(8, torsoY + 5 + typeAnim, 2, 2, ap.skin.base);
    } else if (a.mode === 'idle' && !moving) {
      // Arm hält dampfende Kaffeetasse
      const sip = (Math.floor(t * 1.4 + ap.phase) % 6 === 0) ? -2 : 0;
      rpxOut(2, torsoY + 4 + sip, 5, 3, ap.shirt.base);
      rpx(6, torsoY + 4 + sip, 2, 2, ap.skin.base);
      // Kaffeetasse + kleiner Dampf
      rpxOut(7, torsoY + 3 + sip, 3, 3, '#f8fafc', '#334155');
      if (Math.floor(t * 4 + ap.phase) % 2 === 0) {
        rpx(8, torsoY + sip, 1, 2, 'rgba(255, 255, 255, 0.65)');
      }
    } else {
      rpxOut(-1, torsoY + 3, 3, 7, ap.shirt.shade);
      rpx(0, torsoY + 9, 2, 2, ap.skin.base);
    }

    // Kopf
    const headY = torsoY - 9;
    rpxOut(-4, headY, 9, 9, ap.skin.base);
    rpx(-4, headY + 6, 9, 3, ap.skin.shade);

    // Haare (verschiedene Frisuren)
    const hs = ap.hairStyle;
    rpxOut(-5, headY - 2, 10, 4, ap.hair.base);
    rpx(-3, headY - 2, 5, 2, ap.hair.hi);
    if (hs % 2 === 0) {
      // Längere Haare hinten
      rpx(-5, headY + 1, 3, 7, ap.hair.base);
    } else {
      rpx(-5, headY + 1, 2, 4, ap.hair.base);
    }
    if (hs === 2 || hs === 5) {
      // Tolle vorne
      rpx(2, headY - 3, 4, 2, ap.hair.hi);
    }

    // Auge (blinzelt gelegentlich)
    const blinking = ((t + ap.phase) % 4.3) < 0.14;
    if (blinking) {
      rpx(2, headY + 4, 2, 1, '#1e293b');
    } else {
      rpx(2, headY + 3, 2, 2, '#0f172a');
      rpx(3, headY + 3, 1, 1, '#ffffff');
    }

    // Brille oder Bart
    if (ap.glasses) {
      rpx(1, headY + 3, 4, 3, 'rgba(147, 197, 253, 0.35)');
      rpx(1, headY + 2, 4, 1, '#1e293b');
      rpx(1, headY + 5, 4, 1, '#1e293b');
    }
    if (ap.beard) {
      rpx(1, headY + 7, 4, 2, ap.hair.base);
    }

    // Kopfhörer bei manchen Entwicklern
    if (ap.headphones && (a.mode === 'active' || a.mode === 'waiting')) {
      px(x - 1, y + headY - 3, 3, 1, '#334155');
      rpx(-2, headY + 2, 3, 4, '#38bdf8');
    }

    // Sprechblase über dem Kopf (Tool-Icon beim Arbeiten, Amber-? beim Warten!)
    if (!moving && (a.mode === 'active' || a.mode === 'waiting')) {
      drawThoughtBubble(x, y + headY - 3, inferToolIcon(a), t);
    }
  }

  // --- 10. Subagent als kleiner Helfer direkt neben dem Haupt-Agenten am Tisch ---
  function subAgentPosition(parent, subIdx) {
    const side = parent.facing >= 0 ? -1 : 1;
    const offset = 15 + subIdx * 11;
    const sx = Math.max(12, Math.min(layout.wall1X - 10, parent.x + side * offset));
    return { x: sx, y: parent.y + 1, facing: parent.facing };
  }

  function drawSubAgentSprite(parent, sub, t) {
    const pos = subAgentPosition(parent, sub.idx);
    const x = Math.round(pos.x);
    const y = Math.round(pos.y);
    const f = pos.facing >= 0 ? 1 : -1;
    const ap = sub.appearance;
    const bob = sub.status === 'running' ? (Math.floor(t * 6 + sub.idx) % 2) : 0;

    const rpx = (dx, dy, w, h, col) => {
      const rx = f === 1 ? x + dx : x - dx - w;
      px(rx, y + dy, w, h, col);
    };
    const rpxOut = (dx, dy, w, h, fill, out = '#180f24') => {
      const rx = f === 1 ? x + dx : x - dx - w;
      pxOutline(rx, y + dy, w, h, fill, out);
    };

    drawShadow(x, y + 1, 5, 2, 0.3);
    // Beine
    rpx(-2, -7, 2, 7, '#1e293b');
    rpx(1, -7, 2, 7, '#334155');
    // Violettes Subagent-Shirt (sofort als Helfer erkennbar!)
    const ty = -15 - bob;
    rpxOut(-3, ty, 7, 8, '#7c3aed');
    rpx(-2, ty + 1, 2, 6, '#5b21b6');
    // Hält kleines leuchtendes Tablet/Klemmbrett zum Haupt-Agenten hin
    rpx(3, ty + 3, 4, 2, ap.skin.base);
    rpxOut(5, ty + 1, 4, 4, '#e9d5ff', '#4c1d95');
    // Kopf
    rpxOut(-3, ty - 7, 7, 7, ap.skin.base);
    rpxOut(-4, ty - 9, 8, 3, ap.hair.base);
    rpx(2, ty - 4, 1, 2, '#0f172a');
    // Kleiner schwebender violetter Funke über dem Helfer, solange er arbeitet
    if (sub.status === 'running') {
      const spY = ty - 13 - (Math.floor(t * 5 + sub.idx) % 2);
      px(x, y + spY, 2, 2, '#c084fc');
      px(x - 1, y + spY + 1, 4, 1, '#e9d5ff');
    }
  }

  // --- 11. Büro-Alpaka „Flocke" (wandert quer über den Holzboden!) ---
  function pickAlpacaWaypoint() {
    if (!layout) return { x: 160, y: 185 };
    const { vw, alpacaY, studioX, studioW, cafeX, cafeW, loungeX, loungeW } = layout;
    const spots = [
      { x: studioX + 48, y: alpacaY },
      { x: studioX + Math.round(studioW * 0.45), y: alpacaY + 2 },
      { x: studioX + Math.round(studioW * 0.80), y: alpacaY },
      { x: cafeX + Math.round(cafeW * 0.35), y: alpacaY + 2 },
      { x: cafeX + Math.round(cafeW * 0.72), y: alpacaY },
    ];
    if (!hideExited && loungeW > 40) {
      spots.push({ x: loungeX + Math.round(loungeW * 0.45), y: alpacaY + 1 });
    }
    const chosen = spots[Math.floor(Math.random() * spots.length)];
    return { x: Math.max(20, Math.min(vw - 20, chosen.x)), y: chosen.y };
  }

  function updateAlpaca(dt) {
    if (!layout) return;
    if (!alpaca.initialized || alpaca.x < 12 || alpaca.x > VW - 12 || Math.abs(alpaca.y - layout.alpacaY) > 14) {
      alpaca.x = Math.round(layout.wall1X - 18);
      alpaca.y = layout.alpacaY;
      alpaca.tx = alpaca.x;
      alpaca.ty = alpaca.y;
      alpaca.mode = 'wander';
      alpaca.timer = 2.0;
      alpaca.initialized = true;
    }

    const dx = alpaca.tx - alpaca.x;
    const dy = alpaca.ty - alpaca.y;
    const dist = Math.hypot(dx, dy);
    const speed = 22;

    if (dist > 0.5) {
      const step = Math.min(dist, speed * dt);
      alpaca.x += (dx / dist) * step;
      alpaca.y += (dy / dist) * step;
      if (Math.abs(dx) > 0.2) alpaca.facing = dx > 0 ? 1 : -1;
    } else {
      alpaca.x = alpaca.tx;
      alpaca.y = alpaca.ty;
      if (alpaca.mode === 'wander') {
        alpaca.mode = 'idle';
        alpaca.timer = Math.max(alpaca.timer, 2.8 + Math.random() * 3.0);
      }
    }

    alpaca.timer -= dt;
    if (alpaca.timer <= 0) {
      const r = Math.random();
      if (r < 0.50) {
        const wp = pickAlpacaWaypoint();
        alpaca.mode = 'wander';
        alpaca.tx = wp.x;
        alpaca.ty = wp.y;
        alpaca.timer = 7 + Math.random() * 5;
      } else if (r < 0.72) {
        alpaca.mode = 'idle';
        alpaca.tx = alpaca.x;
        alpaca.ty = alpaca.y;
        if (Math.random() < 0.45) alpaca.facing *= -1;
        alpaca.timer = 3 + Math.random() * 4;
      } else if (r < 0.88 && layout.plants?.length) {
        const p = layout.plants[Math.floor(Math.random() * layout.plants.length)];
        const side = p.x < VW * 0.5 ? 1 : -1;
        alpaca.mode = 'graze';
        alpaca.tx = Math.max(18, Math.min(VW - 18, p.x + side * 12));
        alpaca.ty = layout.alpacaY;
        alpaca.facing = -side;
        alpaca.timer = 6 + Math.random() * 4;
      } else {
        alpaca.mode = 'sleep';
        alpaca.tx = alpaca.x;
        alpaca.ty = alpaca.y;
        alpaca.timer = 8 + Math.random() * 6;
      }
    }
  }

  function drawPixelHeart(cx, cy, col) {
    px(cx - 2, cy, 2, 1, col);
    px(cx + 1, cy, 2, 1, col);
    px(cx - 3, cy + 1, 7, 2, col);
    px(cx - 2, cy + 3, 5, 1, col);
    px(cx - 1, cy + 4, 3, 1, col);
    px(cx, cy + 5, 1, 1, col);
  }

  function drawAlpacaSprite(t) {
    const x = Math.round(alpaca.x);
    const y = Math.round(alpaca.y);
    const f = alpaca.facing >= 0 ? 1 : -1;
    const moving = Math.hypot(alpaca.tx - alpaca.x, alpaca.ty - alpaca.y) > 0.5;
    const isSleeping = alpaca.mode === 'sleep' && !moving;
    const isGrazing = alpaca.mode === 'graze' && !moving;
    const isHappy = t < alpaca.heartsUntil || alpaca.mode === 'happy';

    const apx = (dx, dy, w, h, col) => {
      const rx = f === 1 ? x + dx : x - dx - w;
      px(rx, y + dy, w, h, col);
    };
    const apxOut = (dx, dy, w, h, fill, out = '#230d1e') => {
      const rx = f === 1 ? x + dx : x - dx - w;
      pxOutline(rx, y + dy, w, h, fill, out);
    };

    drawShadow(x, y + 1, isSleeping ? 9 : 8, 2, 0.36);

    if (isSleeping) {
      const breath = Math.floor(t * 1.6) % 2;
      apx(-6, -2, 4, 2, '#be185d');
      apx(2, -2, 4, 2, '#be185d');
      apxOut(-8, -8 - breath, 14, 7 + breath, '#f472b6');
      apx(-7, -7 - breath, 12, 2, '#fbcfe8');
      apxOut(-10, -7, 3, 3, '#f9a8d4');
      apxOut(3, -11, 5, 6, '#f472b6');
      apxOut(4, -14, 7, 5, '#f472b6');
      apxOut(4, -16, 2, 3, '#db2777');
      apxOut(7, -16, 2, 3, '#f472b6');
      apx(9, -12, 2, 2, '#fce7f3');
      apx(7, -12, 2, 1, '#1f0d1d');
      apx(6, -11, 2, 1, '#fb7185');
      const zStep = Math.floor(t * 2) % 3;
      px(x + f * 8, y - 18 - zStep * 2, 3, 1, '#f9a8d4');
      px(x + f * 8 + 1, y - 17 - zStep * 2, 1, 1, '#f9a8d4');
      px(x + f * 8, y - 16 - zStep * 2, 3, 1, '#f9a8d4');
      return;
    }

    const hop = isHappy ? Math.abs(Math.round(Math.sin(t * 11) * 2)) : 0;
    const bob = (moving ? (Math.floor(t * 10) % 2) : 0) + hop;
    const stride = moving ? Math.round(Math.sin(t * 13) * 1.5) : 0;
    const headDrop = isGrazing ? 3 + (Math.floor(t * 5) % 2) : 0;

    apx(-5 - stride, -5 - hop, 2, 5, '#be185d');
    apx(2 + stride, -5 - hop, 2, 5, '#be185d');
    apx(-7 + stride, -5 - hop, 2, 6, '#ec4899');
    apx(4 - stride, -5 - hop, 2, 6, '#ec4899');

    const tailWag = (moving || isHappy) ? (Math.floor(t * 8) % 2) : 0;
    apxOut(-10, -11 - bob - tailWag, 3, 4, '#f9a8d4');
    apxOut(-8, -12 - bob, 14, 8, '#f472b6');
    apx(-7, -13 - bob, 11, 2, '#f9a8d4');
    apx(-6, -11 - bob, 9, 2, '#fbcfe8');
    apx(-7, -6 - bob, 12, 2, '#db2777');

    apxOut(2, -18 - bob + headDrop, 5, 8, '#f472b6');
    const earTwitch = (!moving && Math.floor(t * 3) % 7 === 0) ? 1 : 0;
    apxOut(2, -24 - bob + headDrop, 2, 4, '#db2777');
    apxOut(5, -24 - bob + headDrop + earTwitch, 2, 4, '#f472b6');

    apxOut(1, -21 - bob + headDrop, 7, 6, '#f472b6');
    apx(2, -22 - bob + headDrop, 5, 2, '#fbcfe8');
    apxOut(7, -19 - bob + headDrop, 3, 4, '#fce7f3');
    apx(9, -19 - bob + headDrop, 1, 1, '#be185d');

    const blinking = (t % 4.1) < 0.14;
    if (isHappy || blinking) {
      apx(5, -19 - bob + headDrop, 2, 1, '#1f0d1d');
    } else {
      apx(5, -19 - bob + headDrop, 2, 2, '#0f172a');
      apx(6, -19 - bob + headDrop, 1, 1, '#ffffff');
    }
    apx(4, -17 - bob + headDrop, 2, 1, '#fb7185');

    if (isGrazing) {
      const nibble = Math.floor(t * 6) % 2;
      apx(10, -18 - bob + headDrop + nibble, 2, 2, '#22c55e');
    }
    if (t < alpaca.heartsUntil) {
      const floatOff = Math.round((t * 10) % 8);
      drawPixelHeart(x - 4, y - 26 - floatOff, '#f43f5e');
      drawPixelHeart(x + 5, y - 23 - ((floatOff + 4) % 8), '#fb7185');
    }
  }

  // --- 12. High-DPI Overlay: Dezente Raum-Badges + kollisionsfreie Boden-Namens-Pills ---
  function vToScreen(vx, vy) {
    return { x: vx * viewTransform.scale, y: vy * viewTransform.scale };
  }

  function screenToV(sx, sy) {
    return { vx: sx / viewTransform.scale, vy: sy / viewTransform.scale };
  }

  function drawRoundedRect(c, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rad, y);
    c.arcTo(x + w, y, x + w, y + h, rad);
    c.arcTo(x + w, y + h, x, y + h, rad);
    c.arcTo(x, y + h, x, y, rad);
    c.arcTo(x, y, x + w, y, rad);
    c.closePath();
  }

  function drawZoneHeadersHighDpi() {
    const { roomTop, studioX, cafeX, loungeX } = layout;
    const zones = [
      { vx: studioX + 10, vy: roomTop + 8, icon: '💻', text: 'DEV-STUDIO', color: '#4ade80' },
      { vx: cafeX + 8, vy: roomTop + 8, icon: '☕', text: 'KAFFEE-BAR', color: '#93c5fd' },
    ];
    if (!hideExited) {
      zones.push({ vx: loungeX + 7, vy: roomTop + 8, icon: '🛋️', text: 'FEIERABEND', color: '#cbd5e1' });
    }

    const fontPx = Math.max(9.5, Math.min(11.5, Math.round(viewTransform.scale * 4.5)));
    ctx.font = `700 ${fontPx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    for (const z of zones) {
      const p = vToScreen(z.vx, z.vy);
      const label = `${z.icon} ${z.text}`;
      const tw = ctx.measureText(label).width;
      const padX = 6;
      const bh = fontPx + 6;
      const bw = tw + padX * 2;
      const bx = Math.round(p.x);
      const by = Math.round(p.y - bh / 2);

      drawRoundedRect(ctx, bx, by, bw, bh, 5);
      ctx.fillStyle = 'rgba(14, 19, 29, 0.78)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.stroke();

      ctx.fillStyle = z.color;
      ctx.fillText(label, bx + padX, by + bh / 2 + 0.5);
    }
  }

  function drawActorLabelsHighDpi() {
    labelBoxes = [];
    if (!showLabels) return;

    const fontPx = Math.max(10, Math.min(12.5, Math.round(viewTransform.scale * 5.0)));
    ctx.font = `600 ${fontPx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const statusColors = {
      active: '#4ade80',
      waiting: '#fbbf24',
      idle: '#60a5fa',
      exited: '#94a3b8',
    };

    // Alle Namens-Pills sauber im unteren Holzboden-Band verankern (unterhalb aller Figuren — kein Gesicht wird verdeckt!)
    const row1Y = vToScreen(0, layout.floorY + 19).y;
    const row2Y = vToScreen(0, layout.vh - 11).y;
    const maxChars = viewTransform.cssW < 800 ? 12 : 17;

    const items = [];
    for (const a of actors.values()) {
      const anchor = vToScreen(a.x, a.y + 3);
      const rawName = a.name || '';
      const shortName = rawName.length > maxChars ? rawName.slice(0, maxChars - 1) + '…' : rawName;
      const subSuffix = a.subAgents?.length ? ` +${a.subAgents.length}` : '';

      const nameW = ctx.measureText(shortName).width;
      const subW = subSuffix ? ctx.measureText(subSuffix).width + 3 : 0;
      const dotSpace = 10;
      const padX = 7;
      const bw = Math.ceil(dotSpace + nameW + subW + padX * 2);
      const bh = Math.ceil(fontPx + 7);

      // Hintere Theken-Agenten starten in Zeile 1 des Bodenbands, vordere in Zeile 2 darunter
      const preferY = (a.pose === 'stand' && a.mode === 'idle')
        ? Math.round(row1Y - bh / 2)
        : Math.round(row2Y - bh / 2);

      items.push({
        actor: a,
        shortName,
        subSuffix,
        anchorX: anchor.x,
        anchorY: anchor.y,
        x: anchor.x - bw / 2,
        y: preferY,
        w: bw,
        h: bh,
        dotColor: statusColors[a.mode] || '#94a3b8',
        isHovered: hoveredItem && hoveredItem.kind === 'actor' && hoveredItem.actor.id === a.id,
      });
    }

    items.sort((a, b) => a.anchorX - b.anchorX || a.anchorY - b.anchorY);

    const minX = 5;
    const maxX = viewTransform.cssW - 5;
    const minY = vToScreen(0, layout.floorY + 14).y;
    const maxY = viewTransform.cssH - 4;
    const pad = 4;

    // 2D-Kollisionsauflösung (erst horizontal auseinanderrücken, bei Platzmangel zweite Zeile nach oben)
    for (let iter = 0; iter < 18; iter++) {
      let moved = false;
      for (let i = 0; i < items.length; i++) {
        const A = items[i];
        A.x = Math.max(minX, Math.min(maxX - A.w, A.x));
        A.y = Math.max(minY, Math.min(maxY - A.h, A.y));
        for (let j = i + 1; j < items.length; j++) {
          const B = items[j];
          const ox = Math.min(A.x + A.w + pad, B.x + B.w + pad) - Math.max(A.x, B.x);
          const oy = Math.min(A.y + A.h + pad, B.y + B.h + pad) - Math.max(A.y, B.y);
          if (ox > 0 && oy > 0) {
            moved = true;
            if (ox < oy * 2.2) {
              const shift = ox / 2 + 0.6;
              A.x -= shift;
              B.x += shift;
            } else {
              const shift = oy / 2 + 0.6;
              if (A.anchorY <= B.anchorY) {
                A.y -= shift * 1.4;
                B.y += shift * 0.6;
              } else {
                A.y += shift * 0.6;
                B.y -= shift * 1.4;
              }
            }
          }
        }
      }
      if (!moved) break;
    }

    for (const it of items) {
      it.x = Math.round(Math.max(minX, Math.min(maxX - it.w, it.x)));
      it.y = Math.round(Math.max(minY, Math.min(maxY - it.h, it.y)));
      labelBoxes.push(it);
    }

    // Feine Verbindungslinie, wenn ein Label verschoben werden musste
    for (const it of items) {
      const cx = it.x + it.w / 2;
      const top = it.y;
      if (Math.hypot(cx - it.anchorX, top - it.anchorY) > 16) {
        ctx.beginPath();
        ctx.moveTo(it.anchorX, it.anchorY);
        ctx.lineTo(cx, top + 1);
        ctx.strokeStyle = it.isHovered ? '#38bdf8' : 'rgba(226, 232, 240, 0.35)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }

    const ordered = [...items].sort((a, b) => (a.isHovered ? 1 : 0) - (b.isHovered ? 1 : 0));
    for (const it of ordered) {
      drawRoundedRect(ctx, it.x, it.y, it.w, it.h, 999);
      ctx.fillStyle = it.isHovered ? 'rgba(23, 33, 54, 0.96)' : 'rgba(14, 19, 29, 0.88)';
      ctx.fill();

      ctx.lineWidth = it.isHovered ? 1.5 : 1;
      ctx.strokeStyle = it.isHovered
        ? '#38bdf8'
        : it.actor.mode === 'waiting'
          ? 'rgba(251, 191, 36, 0.65)'
          : it.actor.mode === 'active'
            ? 'rgba(74, 222, 128, 0.42)'
            : 'rgba(148, 163, 184, 0.25)';
      ctx.stroke();

      const dotX = it.x + 8;
      const dotY = it.y + it.h / 2;
      ctx.beginPath();
      ctx.arc(dotX, dotY, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = it.dotColor;
      ctx.fill();

      ctx.fillStyle = it.isHovered ? '#ffffff' : '#f1f5f9';
      const textX = it.x + 14;
      const textY = it.y + it.h / 2 + 0.5;
      ctx.fillText(it.shortName, textX, textY);

      if (it.subSuffix) {
        const nw = ctx.measureText(it.shortName).width;
        ctx.fillStyle = '#c084fc';
        ctx.fillText(it.subSuffix, textX + nw, textY);
      }
    }
  }

  // --- Main Render Loop ---
  function ensureCanvasSize() {
    if (!canvas || !stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    const cssW = Math.max(240, Math.floor(rect.width));
    const cssH = Math.max(160, Math.floor(rect.height));
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    // Feste gemütliche Querschnitt-Höhe (VH ~ 190..225), Breite füllt 100 % bei 1:1 quadratischen Pixeln!
    const targetVH = cssH < 360 ? 186 : cssH > 580 ? 228 : 210;
    const scale = Math.max(0.85, Math.min(3.5, cssH / targetVH));
    const newVH = Math.max(176, Math.round(cssH / scale));
    const newVW = Math.max(360, Math.round(cssW / scale));

    if (newVW !== VW || newVH !== VH || !layout) {
      VW = newVW;
      VH = newVH;
      offCanvas.width = VW;
      offCanvas.height = VH;
      offCtx.imageSmoothingEnabled = false;
      lastWorkSignature = '';
      syncActors(true);
    }

    viewTransform = { scale, cssW, cssH, dpr };
  }

  function tickAndDraw(now) {
    const dt = Math.min(0.1, (now - lastTick) / 1000);
    lastTick = now;
    animClock += dt;

    ensureCanvasSize();

    // Uhrzeit in der Statusleiste zur vollen Minute aktualisieren
    const curMin = new Date().getMinutes();
    if (curMin !== lastClockMinute) {
      lastClockMinute = curMin;
      updateStatsBar(...lastStatsArgs);
    }

    const speed = 58;
    for (const a of actors.values()) {
      const dx = a.tx - a.x;
      const dy = a.ty - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.5) {
        const step = Math.min(dist, speed * dt);
        a.x += (dx / dist) * step;
        a.y += (dy / dist) * step;
      } else {
        a.x = a.tx;
        a.y = a.ty;
      }
    }

    updateAlpaca(dt);

    // 1. Querschnitt-Studio als gestochen scharfes 16-Bit-Pixel-Art auf offCanvas rendern
    offCtx.imageSmoothingEnabled = false;
    offCtx.clearRect(0, 0, VW, VH);

    const env = getEnvironmentState();
    const hasWaiting = Array.from(actors.values()).some(a => a.mode === 'waiting');

    drawPanoramaSkyline(animClock, env);
    drawStudioShell(env);
    drawDevStudioDecor(animClock, hasWaiting);
    drawCoffeeBarDecor(animClock);
    drawLoungeDecor(animClock, env);

    // Belegung je 2er-Insel ermitteln
    const deskOccupant = new Map();
    for (const a of actors.values()) {
      if (a.deskIdx >= 0) deskOccupant.set(a.deskIdx, a);
    }

    // Tiefen-sortierte Drawables (hinten -> vorne)
    const drawables = [];

    // Stehende Café-Agenten an der Theke (hinter den Bistrotischen)
    for (const a of actors.values()) {
      if (a.pose === 'stand' && a.mode === 'idle') {
        drawables.push({ y: a.y - 4, draw: () => drawActorSprite(a, animClock) });
      }
    }

    // 2er-Arbeitsinseln
    for (const isl of layout.islands) {
      const leftA = deskOccupant.get(isl.idx * 2) || null;
      const rightA = deskOccupant.get(isl.idx * 2 + 1) || null;
      drawables.push({ y: isl.y - 1, draw: () => drawDeskIsland(isl, leftA, rightA, animClock) });
    }

    // Alle übrigen Figuren + Subagenten
    for (const a of actors.values()) {
      if (!(a.pose === 'stand' && a.mode === 'idle')) {
        drawables.push({ y: a.y + 1, draw: () => drawActorSprite(a, animClock) });
      }
      if (a.subAgents?.length) {
        for (const sub of a.subAgents) {
          const sp = subAgentPosition(a, sub.idx);
          drawables.push({ y: sp.y + 2, draw: () => drawSubAgentSprite(a, sub, animClock) });
        }
      }
    }

    // Pflanzen & Flocke im Vordergrund
    for (const p of layout.plants) {
      drawables.push({ y: p.y, draw: () => drawPlant(p) });
    }
    if (alpaca.initialized) {
      drawables.push({ y: alpaca.y + 3, draw: () => drawAlpacaSprite(animClock) });
    }

    drawables.sort((a, b) => a.y - b.y);
    for (const item of drawables) item.draw();

    // 2. Pixel-Art 1:1 scharf auf High-DPI-Canvas blitten
    const { cssW, cssH, dpr } = viewTransform;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(offCanvas, 0, 0, VW, VH, 0, 0, cssW, cssH);

    // 3. Gestochen scharfe High-DPI Raum-Badges & Namens-Pills
    ctx.imageSmoothingEnabled = true;
    drawZoneHeadersHighDpi();
    drawActorLabelsHighDpi();

    ctx.restore();

    rafId = requestAnimationFrame(tickAndDraw);
  }

  // --- Hit Testing & Tooltips ---
  function eventToPos(ev) {
    const rect = canvas.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    const { vx, vy } = screenToV(sx, sy);
    return { sx, sy, vx, vy, rect };
  }

  function hitTest(pos) {
    for (let i = labelBoxes.length - 1; i >= 0; i--) {
      const b = labelBoxes[i];
      if (pos.sx >= b.x && pos.sx <= b.x + b.w && pos.sy >= b.y && pos.sy <= b.y + b.h) {
        return { kind: 'actor', actor: b.actor };
      }
    }

    for (const a of actors.values()) {
      if (a.subAgents?.length) {
        for (const sub of a.subAgents) {
          const sp = subAgentPosition(a, sub.idx);
          if (Math.abs(pos.vx - sp.x) <= 7 && pos.vy >= sp.y - 24 && pos.vy <= sp.y + 3) {
            return { kind: 'sub', actor: sub, parent: a };
          }
        }
      }
    }

    let best = null;
    for (const a of actors.values()) {
      if (Math.abs(pos.vx - a.x) <= 9 && pos.vy >= a.y - 30 && pos.vy <= a.y + 4) {
        if (!best || a.y > best.y) best = a;
      }
    }
    if (best) return { kind: 'actor', actor: best };

    if (alpaca.initialized && Math.abs(pos.vx - alpaca.x) <= 10 && pos.vy >= alpaca.y - 24 && pos.vy <= alpaca.y + 3) {
      return { kind: 'alpaca' };
    }

    if (layout?.serverRack) {
      const sr = layout.serverRack;
      if (pos.vx >= sr.x && pos.vx <= sr.x + sr.w && pos.vy >= sr.y - sr.h && pos.vy <= sr.y) {
        return { kind: 'server' };
      }
    }

    if (layout?.bookcase) {
      const bk = layout.bookcase;
      if (pos.vx >= bk.x && pos.vx <= bk.x + bk.w && pos.vy >= bk.y - bk.h && pos.vy <= bk.y) {
        return { kind: 'bookcase' };
      }
    }

    if (layout && pos.vy >= layout.skyTop && pos.vy <= layout.skyTop + layout.skyH) {
      return { kind: 'env', nearBurg: Math.abs(pos.vx - layout.vw * 0.17) < 42 };
    }
    return null;
  }

  function statusLabel(mode) {
    switch (mode) {
      case 'active':  return '💻 Arbeitet konzentriert im Dev-Studio';
      case 'waiting': return '❓ Wartet am Arbeitsplatz auf Rückmeldung';
      case 'idle':    return '☕ Kaffeepause an der Kaffee-Bar';
      case 'exited':  return '🛋️ Feierabend auf dem Lounge-Sofa';
      default:        return mode;
    }
  }

  function alpacaStatusLabel() {
    if (animClock < alpaca.heartsUntil || alpaca.mode === 'happy') return '💖 Freut sich riesig über Streicheleinheiten!';
    const moving = Math.hypot(alpaca.tx - alpaca.x, alpaca.ty - alpaca.y) > 0.5;
    if (alpaca.mode === 'sleep' && !moving) return '😴 Macht ein gemütliches Nickerchen';
    if (alpaca.mode === 'graze' && !moving) return '🌿 Knabbert heimlich an einer Büropflanze';
    if (moving) return '🌸 Tippelt gut gelaunt durchs Studio';
    return '🦙 Schaut entspannt dem Team bei der Arbeit zu';
  }

  function updateTooltip(hit, pos) {
    if (!tooltipEl) return;
    if (!hit) {
      tooltipEl.hidden = true;
      return;
    }
    if (hit.kind === 'alpaca') {
      tooltipEl.innerHTML = `
        <div class="tt-name">🦙 ${escapeHtml(alpaca.name)} (Büro-Alpaka)</div>
        <div class="tt-status s-active" style="color:#f472b6">${alpacaStatusLabel()}</div>
        <div class="tt-hint">Klicken zum Streicheln 🌸</div>
      `;
    } else if (hit.kind === 'server') {
      tooltipEl.innerHTML = `
        <div class="tt-name">🖥️ Aioc-Daemon Rack</div>
        <div class="tt-status s-active">Alle PTYs &amp; Hooks laufen rund</div>
      `;
    } else if (hit.kind === 'bookcase') {
      tooltipEl.innerHTML = `
        <div class="tt-name">📚 Studio-Bibliothek</div>
        <div class="tt-status s-idle">Clean Code, Pixel-Art &amp; Alpakahaltung für Fortgeschrittene</div>
      `;
    } else if (hit.kind === 'env') {
      const env = getEnvironmentState();
      const tempPart = env.tempExact !== null ? `${env.tempExact} °C · ` : '';
      const windPart = env.windSpeed !== null ? ` · 💨 ${env.windSpeed} km/h` : '';
      tooltipEl.innerHTML = `
        <div class="tt-name">${env.icon} Bielefeld · ${env.timeStr} Uhr</div>
        <div class="tt-status s-idle">${tempPart}${escapeHtml(env.text)} (${env.cloudCover}% Bewölkung${windPart})</div>
        <div class="tt-sub">🌅 ${env.sunriseStr} Uhr · 🌇 ${env.sunsetStr} Uhr${hit.nearBurg ? ' · 🏰 Blick zur Sparrenburg' : ''}</div>
      `;
    } else if (hit.kind === 'sub') {
      const sub = hit.actor;
      const ageSec = Math.round((sub.ageMs || 0) / 1000);
      const isRun = sub.status === 'running';
      const detailLine = sub.detail ? `${escapeHtml(sub.detail)} · ` : '';
      tooltipEl.innerHTML = `
        <div class="tt-name">🤖 ${escapeHtml(sub.slug)}${sub.role && sub.role !== sub.slug ? ` <span style="opacity:0.65;font-weight:400">(${escapeHtml(sub.role)})</span>` : ''}</div>
        <div class="tt-status ${isRun ? 's-active' : 's-idle'}">${isRun ? '⚡ Arbeitet' : '✅ Fertig'} für „${escapeHtml(sub.parentName)}"</div>
        <div class="tt-sub">${detailLine}vor ${ageSec}s · Klick öffnet Haupt-Session</div>
      `;
    } else {
      const a = hit.actor;
      const subs = a.subAgents || [];
      const nSub = subs.length;
      const nRun = subs.filter(x => x.status === 'running').length;
      const subNames = subs.slice(0, 3).map(s => escapeHtml(s.slug)).join(', ');
      const detailLine = a.detail && a.mode !== 'exited'
        ? `<div class="tt-sub" style="color:#cbd5e1">${escapeHtml(a.detail.slice(0, 90))}</div>`
        : '';
      const subLine = nSub > 0
        ? `<div class="tt-sub">🤖 ${nRun}/${nSub} Sub-Agent${nSub === 1 ? '' : 'en'}: ${subNames}${nSub > 3 ? '…' : ''}</div>`
        : (a.subTotalSeen > 0 ? `<div class="tt-sub">🤖 ${a.subTotalSeen} Sub-Agent${a.subTotalSeen === 1 ? '' : 'en'} genutzt</div>` : '');
      tooltipEl.innerHTML = `
        <div class="tt-name">${escapeHtml(a.name)}</div>
        <div class="tt-status s-${a.mode}">${statusLabel(a.mode)}</div>
        ${detailLine}
        ${subLine}
        <div class="tt-hint">Klicken, um Session zu öffnen</div>
      `;
    }
    tooltipEl.hidden = false;

    const stageRect = stageEl.getBoundingClientRect();
    const ttRect = tooltipEl.getBoundingClientRect();
    const maxX = Math.max(8, stageRect.width - ttRect.width - 10);
    const maxY = Math.max(8, stageRect.height - ttRect.height - 10);
    tooltipEl.style.left = Math.min(maxX, Math.max(8, pos.sx + 14)) + 'px';
    tooltipEl.style.top = Math.min(maxY, Math.max(8, pos.sy - 10)) + 'px';
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function mount(el) {
    rootEl = el;
    el.innerHTML = `
      <div class="buero-wrap">
        <div class="buero-toolbar">
          <span class="title">🏢 Pixel-Büro</span>
          <div class="buero-stats"></div>
          <span class="spacer"></span>
          <button class="buero-btn b-labels ${showLabels ? 'active' : ''}" title="Namensschilder ein-/ausblenden">Namen</button>
          <button class="buero-btn b-exited ${hideExited ? 'active' : ''}" title="Feierabend-Ecke ausblenden">Ohne Feierabend</button>
        </div>
        <div class="buero-stage">
          <canvas class="buero-canvas"></canvas>
          <div class="buero-tooltip" hidden></div>
        </div>
      </div>
    `;
    statsEl = el.querySelector('.buero-stats');
    stageEl = el.querySelector('.buero-stage');
    canvas = el.querySelector('.buero-canvas');
    ctx = canvas.getContext('2d');

    offCanvas = document.createElement('canvas');
    offCanvas.width = VW;
    offCanvas.height = VH;
    offCtx = offCanvas.getContext('2d');
    offCtx.imageSmoothingEnabled = false;

    tooltipEl = el.querySelector('.buero-tooltip');

    if (resizeObserver) resizeObserver.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => ensureCanvasSize());
      resizeObserver.observe(stageEl);
    }

    const btnLabels = el.querySelector('.b-labels');
    btnLabels.addEventListener('click', () => {
      showLabels = !showLabels;
      btnLabels.classList.toggle('active', showLabels);
      try { localStorage.setItem('aioc-buero-labels', showLabels ? '1' : '0'); } catch {}
    });

    const btnExited = el.querySelector('.b-exited');
    btnExited.addEventListener('click', () => {
      hideExited = !hideExited;
      btnExited.classList.toggle('active', hideExited);
      try { localStorage.setItem('aioc-buero-hide-exited', hideExited ? '1' : '0'); } catch {}
      lastWorkSignature = '';
      syncActors(true);
    });

    canvas.addEventListener('mousemove', ev => {
      const pos = eventToPos(ev);
      const hit = hitTest(pos);
      hoveredItem = hit;
      canvas.style.cursor = hit && !['env', 'bookcase', 'server'].includes(hit.kind) ? 'pointer' : 'default';
      updateTooltip(hit, pos);
    });

    canvas.addEventListener('mouseleave', () => {
      hoveredItem = null;
      if (tooltipEl) tooltipEl.hidden = true;
    });

    canvas.addEventListener('click', ev => {
      const pos = eventToPos(ev);
      const hit = hitTest(pos);
      if (!hit || ['env', 'bookcase', 'server'].includes(hit.kind)) return;
      if (hit.kind === 'alpaca') {
        alpaca.heartsUntil = animClock + 4.0;
        alpaca.mode = 'happy';
        alpaca.tx = alpaca.x;
        alpaca.ty = alpaca.y;
        alpaca.timer = 3.5;
        updateTooltip(hit, pos);
        return;
      }
      if (!api?.openSession) return;
      const targetSessionId = hit.kind === 'sub' ? hit.actor.parentId : hit.actor.id;
      api.openSession(targetSessionId);
    });

    ensureCanvasSize();
    syncActors(true);
    try { api?.send?.({ action: 'refresh' }); } catch {}
    if (!rafId) {
      lastTick = performance.now();
      rafId = requestAnimationFrame(tickAndDraw);
    }
  }

  AiocPlugins.register({
    id: ID,
    tab(st, a) {
      api = a || api;
      if (st) pluginState = st;
      const list = api?.sessions ? api.sessions() : [];
      const active = list.filter(s => s.status === 'running' || s.status === 'starting').length;
      const waiting = list.filter(s => s.status === 'waiting').length;
      const subActive = pluginState?.totalActive || 0;
      const parts = [];
      if (active) parts.push(`${active}${subActive ? `+${subActive}` : ''} aktiv`);
      else if (subActive) parts.push(`${subActive} Sub`);
      if (waiting) parts.push(`${waiting} ?`);
      return {
        title: 'Pixel-Büro',
        badge: parts.join(' · ') || `${list.length}`,
        hot: waiting > 0,
        subline: waiting
          ? `${waiting} wartet im Studio`
          : active
            ? `${active} im Dev-Studio${subActive ? ` (+${subActive} Sub)` : ''}`
            : 'Alle an der Kaffee-Bar',
      };
    },
    mount(el, a) {
      api = a;
      mount(el);
    },
    update(st, a) {
      api = a;
      if (st) pluginState = st;
      syncActors();
    },
  });
})();
