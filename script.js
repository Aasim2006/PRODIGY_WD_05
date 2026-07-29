/* =========================================================================
   SKYCAST — Weather Forecast Dashboard
   Clean, modular vanilla JavaScript. Requires config.js to be loaded first
   (exposes the global CONFIG object with the API key and endpoint URLs).

   Sections:
     1. DOM references
     2. Constants & state
     3. Persistence (localStorage)
     4. Utility & formatting helpers
     5. Error classification
     6. API calls + 10-minute cache
     7. UI state machine (loading / error / dashboard / offline)
     8. Rendering (hero, info grid, hourly, daily, chips, autocomplete)
     9. Background scene (city-local day/night, clouds, precipitation,
        fog, lightning, stars)
     10. Search, geolocation, unit & theme controls
     11. Event wiring
     12. Init
   ========================================================================= */

'use strict';

(() => {

  /* ----------------------------------------------------------------------
     1. DOM references
     ---------------------------------------------------------------------- */
  const els = {
    searchForm: document.getElementById('searchForm'),
    cityInput: document.getElementById('cityInput'),
    searchSpinner: document.getElementById('searchSpinner'),
    autocompleteList: document.getElementById('autocompleteList'),
    locationBtn: document.getElementById('locationBtn'),
    unitToggle: document.getElementById('unitToggle'),
    themeToggle: document.getElementById('themeToggle'),

    favoritesChips: document.getElementById('favoritesChips'),
    recentChips: document.getElementById('recentChips'),
    clearRecentBtn: document.getElementById('clearRecentBtn'),

    offlineBanner: document.getElementById('offlineBanner'),
    loadingSkeleton: document.getElementById('loadingSkeleton'),
    errorPanel: document.getElementById('errorPanel'),
    errorMessage: document.getElementById('errorMessage'),
    retryBtn: document.getElementById('retryBtn'),
    dashboard: document.getElementById('dashboard'),

    heroCard: document.getElementById('heroCard'),
    infoGrid: document.querySelector('.info-grid'),
    forecastSections: document.querySelectorAll('.forecast-section'),

    favoriteBtn: document.getElementById('favoriteBtn'),
    refreshBtn: document.getElementById('refreshBtn'),
    cityName: document.getElementById('cityName'),
    countryName: document.getElementById('countryName'),
    localDateTime: document.getElementById('localDateTime'),
    weatherIcon: document.getElementById('weatherIcon'),
    currentTemp: document.getElementById('currentTemp'),
    tempUnitSymbol: document.getElementById('tempUnitSymbol'),
    weatherCondition: document.getElementById('weatherCondition'),
    feelsLike: document.getElementById('feelsLike'),
    lastUpdated: document.getElementById('lastUpdated'),

    humidityValue: document.getElementById('humidityValue'),
    windValue: document.getElementById('windValue'),
    pressureValue: document.getElementById('pressureValue'),
    visibilityValue: document.getElementById('visibilityValue'),
    uvValue: document.getElementById('uvValue'),
    aqiValue: document.getElementById('aqiValue'),
    timezoneValue: document.getElementById('timezoneValue'),
    sunriseValue: document.getElementById('sunriseValue'),
    sunsetValue: document.getElementById('sunsetValue'),
    cloudValue: document.getElementById('cloudValue'),
    popValue: document.getElementById('popValue'),

    hourlyForecast: document.getElementById('hourlyForecast'),
    dailyForecast: document.getElementById('dailyForecast'),

    celestialBody: document.getElementById('celestialBody'),
    cloudsLayer: document.getElementById('cloudsLayer'),
    starsLayer: document.getElementById('starsLayer'),
    fogLayer: document.getElementById('fogLayer'),
    lightningLayer: document.getElementById('lightningLayer'),
    precipLayer: document.getElementById('precipLayer'),
    particleCanvas: document.getElementById('particleCanvas'),

    footerYear: document.getElementById('footerYear'),
    liveRegion: document.getElementById('liveRegion'),
  };

  /* ----------------------------------------------------------------------
     2. Constants & state
     ---------------------------------------------------------------------- */
  const STORAGE_KEY = 'skycast.session.v2';
  const DEFAULT_CITY = 'Chennai';
  const MAX_RECENT = 5;
  const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes, per the performance requirement
  const DEBOUNCE_MS = 300;
  const GEO_OPTIONS = { enableHighAccuracy: true, timeout: 20000, maximumAge: 600000 };

  const state = {
    unit: 'metric',        // 'metric' (°C, km/h) | 'imperial' (°F, mph)
    theme: 'light',        // 'light' | 'dark' — auto-driven by the searched city's local time
    favorites: [],          // [{ name, state, country, lat, lon }]
    recent: [],             // [{ name, state, country, lat, lon }]
    lastCoords: null,       // the currently displayed place (same shape as above)
    lastRetry: null,        // function to re-run the last failed request
    autocompleteResults: [],
    autocompleteIndex: -1,
    requestToken: 0,        // guards against stale/out-of-order async responses
    hasRequestedGeolocation: false, // ensures we only auto-prompt for location once per session
  };

  // In-memory cache: `${lat},${lon},${unit}` -> { timestamp, current, forecast, air, uvi, place }
  const weatherCache = new Map();
  // In-flight request tracking so an identical request already underway is
  // reused instead of firing a duplicate network call.
  const inFlightRequests = new Map();
  let lightningTimer = null;
  let offlinePollTimer = null;
  // The AbortController for the most recent weather request — aborted
  // whenever a newer search starts, so a slow stale request can never
  // overwrite fresher data or waste bandwidth.
  let activeAbortController = null;

  /* ----------------------------------------------------------------------
     3. Persistence — localStorage
     ---------------------------------------------------------------------- */
  function saveSession() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        unit: state.unit,
        favorites: state.favorites,
        recent: state.recent,
        lastCoords: state.lastCoords,
      }));
    } catch (err) {
      console.warn('Skycast: could not save session', err);
    }
  }

  function loadSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.unit) state.unit = data.unit;
      if (Array.isArray(data.favorites)) state.favorites = data.favorites;
      if (Array.isArray(data.recent)) state.recent = data.recent;
      if (data.lastCoords) state.lastCoords = data.lastCoords;
    } catch (err) {
      console.warn('Skycast: could not load session', err);
    }
  }

  /* ----------------------------------------------------------------------
     4. Utility & formatting helpers
     ---------------------------------------------------------------------- */
  function debounce(fn, delay) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  // Trims outer whitespace and collapses repeated internal spaces —
  // used on every search so "  New   York " and "New York" are treated
  // as the same query.
  function normalizeQuery(str) {
    return str.trim().replace(/\s+/g, ' ');
  }

  // Case-insensitive identity key for a place, used to de-duplicate
  // favorites/recent entries regardless of how the name was capitalized.
  function placeKey(p) {
    return `${p.name}|${p.state || ''}|${p.country}`.toLowerCase();
  }

  function iconUrl(code) {
    return `https://openweathermap.org/img/wn/${code}@2x.png`;
  }

  // Shifts a UTC unix timestamp by the location's timezone offset, then
  // reads it back using the UTC getters so the browser's own local
  // timezone never gets applied on top (avoids double-shifting).
  function toLocalDate(unixUTCSeconds, tzOffsetSeconds) {
    return new Date((unixUTCSeconds + tzOffsetSeconds) * 1000);
  }

  function formatTime(unixUTCSeconds, tzOffsetSeconds) {
    const d = toLocalDate(unixUTCSeconds, tzOffsetSeconds);
    let hours = d.getUTCHours();
    const minutes = String(d.getUTCMinutes()).padStart(2, '0');
    const suffix = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${hours}:${minutes} ${suffix}`;
  }

  function formatDateTime(unixUTCSeconds, tzOffsetSeconds) {
    const d = toLocalDate(unixUTCSeconds, tzOffsetSeconds);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${days[d.getUTCDay()]}, ${months[d.getUTCMonth()]} ${d.getUTCDate()} — ${formatTime(unixUTCSeconds, tzOffsetSeconds)}`;
  }

  function formatDayLabel(unixUTCSeconds, tzOffsetSeconds) {
    const d = toLocalDate(unixUTCSeconds, tzOffsetSeconds);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return days[d.getUTCDay()];
  }

  function localDateKey(unixUTCSeconds, tzOffsetSeconds) {
    const d = toLocalDate(unixUTCSeconds, tzOffsetSeconds);
    return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
  }

  // Formats a timezone offset (seconds) as "UTC+05:30" style text.
  function formatUTCOffset(tzOffsetSeconds) {
    const totalMinutes = tzOffsetSeconds / 60;
    const sign = totalMinutes >= 0 ? '+' : '-';
    const abs = Math.abs(totalMinutes);
    const hours = Math.floor(abs / 60);
    const minutes = abs % 60;
    return `UTC${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  function round(value) {
    return Math.round(value);
  }

  function capitalize(str) {
    return str.replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function windLabel(speedRaw, unit) {
    if (unit === 'metric') return `${round(speedRaw * 3.6)} km/h`;
    return `${round(speedRaw)} mph`;
  }

  function visibilityLabel(meters, unit) {
    if (unit === 'metric') return `${(meters / 1000).toFixed(1)} km`;
    return `${(meters / 1609.34).toFixed(1)} mi`;
  }

  function aqiLabel(aqi) {
    const labels = { 1: 'Good', 2: 'Fair', 3: 'Moderate', 4: 'Poor', 5: 'Very Poor' };
    return labels[aqi] ? `${labels[aqi]} (${aqi})` : '--';
  }

  // ISO 3166-1 alpha-2 -> common display name, so users see "Karnataka,
  // India" instead of "Karnataka, IN".
  const COUNTRY_NAMES = {
    US: 'USA', GB: 'UK', AE: 'UAE', IN: 'India', CA: 'Canada', AU: 'Australia',
    DE: 'Germany', FR: 'France', ES: 'Spain', IT: 'Italy', NL: 'Netherlands',
    BE: 'Belgium', CH: 'Switzerland', AT: 'Austria', SE: 'Sweden', NO: 'Norway',
    DK: 'Denmark', FI: 'Finland', PL: 'Poland', PT: 'Portugal', GR: 'Greece',
    IE: 'Ireland', RU: 'Russia', UA: 'Ukraine', TR: 'Turkey', CN: 'China',
    JP: 'Japan', KR: 'South Korea', SG: 'Singapore', MY: 'Malaysia', TH: 'Thailand',
    VN: 'Vietnam', PH: 'Philippines', ID: 'Indonesia', PK: 'Pakistan', BD: 'Bangladesh',
    LK: 'Sri Lanka', NP: 'Nepal', SA: 'Saudi Arabia', QA: 'Qatar', KW: 'Kuwait',
    IL: 'Israel', EG: 'Egypt', ZA: 'South Africa', NG: 'Nigeria', KE: 'Kenya',
    BR: 'Brazil', MX: 'Mexico', AR: 'Argentina', CL: 'Chile', CO: 'Colombia',
    PE: 'Peru', NZ: 'New Zealand', HK: 'Hong Kong', TW: 'Taiwan',
  };
  function countryDisplayName(code) {
    return COUNTRY_NAMES[code] || code;
  }

  // Weather condition-code group used to decide which animated FX to show.
  // Groups follow OpenWeatherMap's documented condition code ranges.
  function conditionGroup(id) {
    if (id >= 200 && id < 300) return 'thunderstorm';
    if (id >= 300 && id < 400) return 'drizzle';
    if (id >= 500 && id < 600) return 'rain';
    if (id >= 600 && id < 700) return 'snow';
    if (id >= 700 && id < 800) return 'atmosphere'; // mist / fog / haze
    if (id === 800) return 'clear';
    if (id > 800) return 'clouds';
    return 'clear';
  }

  // Day = 6:00 AM–5:59 PM, Night = 6:00 PM–5:59 AM, in the *searched
  // city's* local time (not the visitor's device time).
  function isDaytimeForCity(current) {
    const localHour = toLocalDate(current.dt, current.timezone).getUTCHours();
    return localHour >= 6 && localHour < 18;
  }

  function announce(message) {
    els.liveRegion.textContent = message;
  }

  /* ----------------------------------------------------------------------
     5. Error classification
     ---------------------------------------------------------------------- */
  // Turns a thrown Error into one clear, user-friendly sentence. Every
  // case is handled explicitly and independently — no error is ever
  // assumed to mean "offline" unless navigator.onLine actually says so.
  function classifyError(err) {
    if (err?.name === 'AbortError') return null; // superseded by a newer request — nothing to show

    if (!navigator.onLine) return 'No internet connection.';
    if (err?.isNetworkError) return 'Network error. Check your internet connection.';

    switch (err?.status) {
      case 401: return 'Invalid API Key.';
      case 404: return 'City not found.';
      case 429: return 'API rate limit exceeded.';
      case 500: return 'Weather service unavailable.';
      default:
        if (err?.status >= 500) return 'Weather service unavailable.';
        return 'Unable to fetch weather data. Please try again.';
    }
  }

  function classifyGeoError(err) {
    switch (err.code) {
      case 1: return 'Location permission denied. Search for a city instead.';
      case 2: return 'Unable to determine your location.';
      case 3: return 'Unable to determine your location.';
      default: return 'Unable to determine your location.';
    }
  }

  /* ----------------------------------------------------------------------
     6. API calls + cache
     ---------------------------------------------------------------------- */
  function apiKeyConfigured() {
    return Boolean(CONFIG.API_KEY) && CONFIG.API_KEY !== 'YOUR_OPENWEATHERMAP_API_KEY';
  }

  async function fetchJSON(url, signal) {
    let res;
    try {
      res = await fetch(url, { signal });
    } catch (networkErr) {
      if (networkErr.name === 'AbortError') throw networkErr; // propagate as-is, handled upstream
      const err = new Error('Network request failed.');
      err.isNetworkError = true;
      throw err;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err = new Error(body.message || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async function geocodeCity(query, limit = 5, signal) {
    const url = `${CONFIG.GEO_URL}/direct?q=${encodeURIComponent(query)}&limit=${limit}&appid=${CONFIG.API_KEY}`;
    return fetchJSON(url, signal);
  }

  async function reverseGeocode(lat, lon, signal) {
    const url = `${CONFIG.GEO_URL}/reverse?lat=${lat}&lon=${lon}&limit=1&appid=${CONFIG.API_KEY}`;
    return fetchJSON(url, signal);
  }

  async function fetchCurrentWeather(lat, lon, unit, signal) {
    const url = `${CONFIG.BASE_URL}/weather?lat=${lat}&lon=${lon}&units=${unit}&appid=${CONFIG.API_KEY}`;
    return fetchJSON(url, signal);
  }

  async function fetchForecast(lat, lon, unit, signal) {
    const url = `${CONFIG.BASE_URL}/forecast?lat=${lat}&lon=${lon}&units=${unit}&appid=${CONFIG.API_KEY}`;
    return fetchJSON(url, signal);
  }

  async function fetchAirPollution(lat, lon, signal) {
    const url = `${CONFIG.BASE_URL}/air_pollution?lat=${lat}&lon=${lon}&appid=${CONFIG.API_KEY}`;
    return fetchJSON(url, signal);
  }

  // UV Index needs the One Call 3.0 endpoint, which requires a (free)
  // subscription toggle in the OpenWeatherMap dashboard. If it's not
  // enabled, fall back to "N/A" instead of failing the whole forecast.
  async function fetchUVIndex(lat, lon, signal) {
    try {
      const url = `${CONFIG.ONECALL_URL}?lat=${lat}&lon=${lon}&exclude=minutely,hourly,daily,alerts&appid=${CONFIG.API_KEY}`;
      const data = await fetchJSON(url, signal);
      return typeof data?.current?.uvi === 'number' ? data.current.uvi : null;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      return null;
    }
  }

  function cacheKey(lat, lon, unit) {
    return `${lat.toFixed(2)},${lon.toFixed(2)},${unit}`;
  }

  /* ----------------------------------------------------------------------
     7. UI state machine
     ---------------------------------------------------------------------- */
  // Single source of truth for the loading/disabled state of the search
  // controls, so every entry point (search, autocomplete pick, geolocation,
  // favorites/recent chips, refresh, unit toggle) behaves consistently.
  function setControlsDisabled(disabled) {
    els.cityInput.disabled = disabled;
    els.locationBtn.disabled = disabled;
    els.refreshBtn.disabled = disabled;
    els.searchSpinner.hidden = !disabled;
    els.unitToggle.classList.toggle('is-disabled', disabled);
    els.dashboard.setAttribute('aria-busy', String(disabled));
  }

  function showLoading() {
    els.loadingSkeleton.hidden = false;
    els.errorPanel.hidden = true;
    els.dashboard.hidden = true;
    setControlsDisabled(true);
    updateOfflineBanner();
  }

  function showError(message, retryFn) {
    els.loadingSkeleton.hidden = true;
    els.dashboard.hidden = true;
    els.errorPanel.hidden = false;
    els.errorMessage.textContent = message;
    state.lastRetry = retryFn || null;
    setControlsDisabled(false);
    updateOfflineBanner();
  }

  function showDashboard() {
    els.loadingSkeleton.hidden = true;
    els.errorPanel.hidden = true;
    els.dashboard.hidden = false;
    setControlsDisabled(false);
    updateOfflineBanner();
  }

  // Strictly reflects navigator.onLine and nothing else — an API error,
  // a bad city name, or a rate limit never touches this banner. Beyond
  // the 'online'/'offline' listeners, this is also called from every UI
  // state transition above, and from a low-frequency background poll
  // (see init) — belt-and-braces so the banner can never get stuck
  // showing "offline" after connectivity has actually returned, even in
  // environments where the browser events fire unreliably.
  function updateOfflineBanner() {
    els.offlineBanner.hidden = navigator.onLine;
  }

  // Replays the card entrance animation (used every time fresh data
  // renders, not just on first load) by removing the trigger class,
  // forcing a reflow, then re-adding it.
  function replayEntrance(el) {
    if (!el) return;
    el.classList.remove('card-enter');
    void el.offsetWidth;
    el.classList.add('card-enter');
  }

  /* ----------------------------------------------------------------------
     8. Rendering
     ---------------------------------------------------------------------- */
  function renderHero(current, place, fetchedAt) {
    const tz = current.timezone;

    els.cityName.textContent = place.name;
    els.countryName.textContent = place.state
      ? `${place.state}, ${countryDisplayName(place.country)}`
      : countryDisplayName(place.country);

    els.localDateTime.textContent = formatDateTime(current.dt, tz);
    els.timezoneValue.textContent = formatUTCOffset(tz);
    els.weatherIcon.src = iconUrl(current.weather[0].icon);
    els.weatherIcon.alt = current.weather[0].description;
    els.currentTemp.textContent = round(current.main.temp);
    els.tempUnitSymbol.textContent = state.unit === 'metric' ? '°C' : '°F';
    els.weatherCondition.textContent = capitalize(current.weather[0].description);
    els.feelsLike.textContent = `${round(current.main.feels_like)}°`;
    els.lastUpdated.textContent = new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    els.humidityValue.textContent = `${current.main.humidity}%`;
    els.windValue.textContent = windLabel(current.wind.speed, state.unit);
    els.pressureValue.textContent = `${current.main.pressure} hPa`;
    els.visibilityValue.textContent = visibilityLabel(current.visibility, state.unit);
    els.sunriseValue.textContent = formatTime(current.sys.sunrise, tz);
    els.sunsetValue.textContent = formatTime(current.sys.sunset, tz);
    els.cloudValue.textContent = `${current.clouds.all}%`;

    const isFavorite = state.favorites.some((c) => placeKey(c) === placeKey(place));
    els.favoriteBtn.setAttribute('aria-pressed', String(isFavorite));

    announce(`Weather updated for ${place.name}: ${round(current.main.temp)} degrees, ${current.weather[0].description}.`);
  }

  function renderUV(uvi) {
    if (uvi === null || uvi === undefined) {
      els.uvValue.textContent = 'N/A';
      return;
    }
    const level = uvi < 3 ? 'Low' : uvi < 6 ? 'Moderate' : uvi < 8 ? 'High' : uvi < 11 ? 'Very High' : 'Extreme';
    els.uvValue.textContent = `${round(uvi)} (${level})`;
  }

  function renderAQI(airData) {
    const aqi = airData?.list?.[0]?.main?.aqi;
    els.aqiValue.textContent = aqi ? aqiLabel(aqi) : '--';
  }

  function renderHourly(forecastData) {
    const tz = forecastData.city.timezone;
    const next8 = forecastData.list.slice(0, 8);
    els.popValue.textContent = next8[0] ? `${round(next8[0].pop * 100)}%` : '--';

    els.hourlyForecast.innerHTML = next8.map((item) => `
      <div class="hour-card">
        <span class="hour-card__time">${formatTime(item.dt, tz)}</span>
        <img class="hour-card__icon" src="${iconUrl(item.weather[0].icon)}" alt="${item.weather[0].description}" />
        <span class="hour-card__temp">${round(item.main.temp)}°</span>
        <span class="hour-card__pop">${round(item.pop * 100)}%</span>
      </div>
    `).join('');
  }

  function renderDaily(forecastData) {
    const tz = forecastData.city.timezone;
    const byDay = new Map();

    forecastData.list.forEach((item) => {
      const key = localDateKey(item.dt, tz);
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(item);
    });

    const days = [...byDay.values()].slice(0, 5);

    els.dailyForecast.innerHTML = days.map((entries) => {
      const temps = entries.map((e) => e.main.temp);
      const high = round(Math.max(...temps));
      const low = round(Math.min(...temps));
      const pop = Math.max(...entries.map((e) => e.pop));

      // Prefer the entry closest to local noon as the "representative" icon/condition
      const noonEntry = entries.reduce((best, e) => {
        const hour = toLocalDate(e.dt, tz).getUTCHours();
        const bestHour = toLocalDate(best.dt, tz).getUTCHours();
        return Math.abs(hour - 12) < Math.abs(bestHour - 12) ? e : best;
      }, entries[0]);

      return `
        <div class="day-card">
          <span class="day-card__name">${formatDayLabel(entries[0].dt, tz)}</span>
          <img class="day-card__icon" src="${iconUrl(noonEntry.weather[0].icon)}" alt="${noonEntry.weather[0].description}" />
          <span class="day-card__temps"><span class="high">${high}°</span><span class="low">${low}°</span></span>
          <span class="day-card__condition">${capitalize(noonEntry.weather[0].description)}</span>
          <span class="day-card__condition">💧 ${round(pop * 100)}%</span>
        </div>
      `;
    }).join('');
  }

  // Shared template for both favorite and recent-search chips — removes
  // the near-duplicate markup that used to live in two separate places.
  function chipTemplate(place, { isFavorite, favIndex, recentIndex }) {
    const label = `${isFavorite ? '★ ' : ''}${place.name}`;
    const indexAttr = isFavorite ? `data-fav-index="${favIndex}"` : `data-recent-index="${recentIndex}"`;
    const removeAttr = isFavorite ? `data-remove-fav="${favIndex}"` : `data-remove-recent="${recentIndex}"`;
    return `
      <button type="button" class="chip${isFavorite ? ' chip--favorite' : ''}" ${indexAttr} aria-label="Load weather for ${place.name}">
        ${label}
        <span class="chip__remove" ${removeAttr} role="button" tabindex="0" aria-label="Remove ${place.name}">✕</span>
      </button>
    `;
  }

  function renderChips() {
    els.favoritesChips.innerHTML = state.favorites
      .map((c, i) => chipTemplate(c, { isFavorite: true, favIndex: i }))
      .join('');

    els.recentChips.innerHTML = state.recent
      .map((c, i) => chipTemplate(c, { isFavorite: false, recentIndex: i }))
      .join('');

    els.clearRecentBtn.hidden = state.recent.length === 0;
  }

  function renderAutocomplete(results) {
    state.autocompleteResults = results;
    state.autocompleteIndex = -1;

    if (!results.length) {
      els.autocompleteList.hidden = true;
      els.autocompleteList.innerHTML = '';
      return;
    }

    els.autocompleteList.innerHTML = results.map((r, i) => `
      <li role="option" data-index="${i}">
        ${r.name}${r.state ? ', ' + r.state : ''}, ${countryDisplayName(r.country)}
        <small>${r.lat.toFixed(2)}, ${r.lon.toFixed(2)}</small>
      </li>
    `).join('');
    els.autocompleteList.hidden = false;
  }

  function closeAutocomplete() {
    els.autocompleteList.hidden = true;
    els.autocompleteList.innerHTML = '';
    state.autocompleteResults = [];
    state.autocompleteIndex = -1;
  }

  /* ----------------------------------------------------------------------
     9. Background scene — city-local day/night, weather-driven FX
     ---------------------------------------------------------------------- */
  function generateStars() {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 45; i++) {
      const star = document.createElement('span');
      star.className = 'star';
      star.style.left = `${Math.random() * 100}%`;
      star.style.top = `${Math.random() * 55}%`;
      star.style.animationDelay = `${Math.random() * 3}s`;
      star.style.animationDuration = `${2 + Math.random() * 3}s`;
      frag.appendChild(star);
    }
    els.starsLayer.appendChild(frag);
  }

  function triggerLightning() {
    els.lightningLayer.classList.remove('is-flashing');
    void els.lightningLayer.offsetWidth;
    els.lightningLayer.classList.add('is-flashing');
  }

  function updateScene(current, isDaytime) {
    const group = conditionGroup(current.weather[0].id);

    els.celestialBody.classList.toggle('is-night', !isDaytime);
    els.cloudsLayer.classList.toggle('is-prominent', group === 'clouds');
    els.fogLayer.classList.toggle('is-active', group === 'atmosphere');

    renderPrecipitation(group);

    clearInterval(lightningTimer);
    els.lightningLayer.classList.remove('is-flashing');
    if (group === 'thunderstorm') {
      triggerLightning();
      lightningTimer = setInterval(triggerLightning, 4000 + Math.random() * 3000);
    }
  }

  function renderPrecipitation(group) {
    els.precipLayer.innerHTML = '';

    if (group === 'rain' || group === 'drizzle' || group === 'thunderstorm') {
      const count = group === 'thunderstorm' ? 70 : group === 'rain' ? 55 : 30;
      for (let i = 0; i < count; i++) {
        const drop = document.createElement('span');
        drop.className = 'raindrop';
        drop.style.left = `${Math.random() * 100}%`;
        drop.style.animationDuration = `${0.5 + Math.random() * 0.5}s`;
        drop.style.animationDelay = `${Math.random() * 2}s`;
        els.precipLayer.appendChild(drop);
      }
    } else if (group === 'snow') {
      for (let i = 0; i < 60; i++) {
        const flake = document.createElement('span');
        flake.className = 'snowflake';
        const size = 3 + Math.random() * 4;
        flake.style.width = `${size}px`;
        flake.style.height = `${size}px`;
        flake.style.left = `${Math.random() * 100}%`;
        flake.style.animationDuration = `${4 + Math.random() * 4}s`;
        flake.style.animationDelay = `${Math.random() * 4}s`;
        els.precipLayer.appendChild(flake);
      }
    }
  }

  function initParticles() {
    const canvas = els.particleCanvas;
    const ctx = canvas.getContext('2d');
    let particles = [];
    let width, height;
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function resize() {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      const count = Math.min(50, Math.floor((width * height) / 30000));
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        r: Math.random() * 1.4 + 0.5,
        vy: Math.random() * 0.2 + 0.05,
        alpha: Math.random() * 0.4 + 0.15,
      }));
    }

    function draw() {
      ctx.clearRect(0, 0, width, height);
      particles.forEach((p) => {
        p.y += p.vy;
        if (p.y > height) p.y = 0;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = document.body.classList.contains('theme-dark')
          ? `rgba(200, 220, 255, ${p.alpha})`
          : `rgba(255, 255, 255, ${p.alpha})`;
        ctx.fill();
      });
      if (!prefersReducedMotion) requestAnimationFrame(draw);
    }

    resize();
    window.addEventListener('resize', resize);
    draw();
  }

  /* ----------------------------------------------------------------------
     10. Search, geolocation, unit & theme controls
     ---------------------------------------------------------------------- */

  // The single funnel every "load this place" action goes through:
  // search, autocomplete pick, geolocation, favorite/recent chip, unit
  // change, and manual refresh. `place` is `{ name, state, country }` when
  // already known (from geocoding); otherwise it's resolved via reverse
  // geocoding so the *official* name is always shown (fixes "Bangalore"
  // vs "Bengaluru").
  async function loadWeatherForLocation(lat, lon, place = null, { force = false } = {}) {
    const thisToken = ++state.requestToken;
    const key = cacheKey(lat, lon, state.unit);
    const cached = weatherCache.get(key);
    const isFresh = cached && !force && (Date.now() - cached.timestamp < CACHE_TTL_MS);
    const retry = () => loadWeatherForLocation(lat, lon, place, { force: true });

    // Any new call — whether it ends up serving from cache or not —
    // supersedes whatever the previous call was still waiting on.
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }

    if (isFresh) {
      applyWeatherPayload(cached, place || cached.place, lat, lon);
      return;
    }

    // An identical request is already in flight (e.g. a double-click, or
    // two triggers resolving to the same coordinates) — await its result
    // instead of firing a duplicate network call.
    if (inFlightRequests.has(key)) {
      try {
        const payload = await inFlightRequests.get(key);
        if (thisToken !== state.requestToken) return;
        applyWeatherPayload(payload, place || payload.place, lat, lon);
      } catch (err) {
        if (thisToken !== state.requestToken) return;
        const message = classifyError(err);
        if (message) showError(message, retry);
      }
      return;
    }

    const controller = new AbortController();
    activeAbortController = controller;

    showLoading();

    const requestPromise = (async () => {
      const needsReverseGeocode = !place;
      const [current, forecast, air, uvi, reverseResults] = await Promise.all([
        fetchCurrentWeather(lat, lon, state.unit, controller.signal),
        fetchForecast(lat, lon, state.unit, controller.signal),
        fetchAirPollution(lat, lon, controller.signal).catch((e) => { if (e.name === 'AbortError') throw e; return null; }),
        fetchUVIndex(lat, lon, controller.signal),
        needsReverseGeocode
          ? reverseGeocode(lat, lon, controller.signal).catch((e) => { if (e.name === 'AbortError') throw e; return null; })
          : Promise.resolve(null),
      ]);

      const resolvedPlace = place
        || (reverseResults && reverseResults[0] && {
          name: reverseResults[0].name,
          state: reverseResults[0].state || '',
          country: reverseResults[0].country,
        })
        || { name: current.name, state: '', country: current.sys?.country || '' };

      return { timestamp: Date.now(), current, forecast, air, uvi, place: resolvedPlace };
    })();

    inFlightRequests.set(key, requestPromise);

    try {
      const payload = await requestPromise;
      weatherCache.set(key, payload);
      if (thisToken !== state.requestToken) return; // a newer request superseded this one
      applyWeatherPayload(payload, payload.place, lat, lon);
    } catch (err) {
      if (thisToken !== state.requestToken) return;
      const message = classifyError(err);
      if (message) showError(message, retry); // null message = aborted; a newer request already owns the UI
    } finally {
      inFlightRequests.delete(key);
    }
  }

  function applyWeatherPayload(payload, place, lat, lon) {
    const { current, forecast, air, uvi, timestamp } = payload;
    const isDaytime = isDaytimeForCity(current);
    const resolved = { name: place.name, state: place.state || '', country: place.country, lat, lon };

    state.lastCoords = resolved;

    renderHero(current, resolved, timestamp);
    renderUV(uvi);
    renderAQI(air);
    renderHourly(forecast);
    renderDaily(forecast);
    setTheme(isDaytime ? 'light' : 'dark'); // theme follows the searched city's local time
    updateScene(current, isDaytime);

    addToRecent(resolved);
    renderChips();
    saveSession();
    showDashboard();

    replayEntrance(els.heroCard);
    replayEntrance(els.infoGrid);
    els.forecastSections.forEach(replayEntrance);
  }

  function addToRecent(place) {
    state.recent = state.recent.filter((c) => placeKey(c) !== placeKey(place));
    state.recent.unshift(place);
    state.recent = state.recent.slice(0, MAX_RECENT);
  }

  function toggleFavorite() {
    if (!state.lastCoords) return;
    const idx = state.favorites.findIndex((c) => placeKey(c) === placeKey(state.lastCoords));

    if (idx >= 0) {
      state.favorites.splice(idx, 1);
      els.favoriteBtn.setAttribute('aria-pressed', 'false');
      announce(`${state.lastCoords.name} removed from favorites.`);
    } else {
      state.favorites.push({ ...state.lastCoords });
      els.favoriteBtn.setAttribute('aria-pressed', 'true');
      announce(`${state.lastCoords.name} added to favorites.`);
    }
    renderChips();
    saveSession();
  }

  // Falls back sensibly instead of leaving the user on a dead-end error
  // screen: reload whatever city was last viewed, or Chennai if this is
  // a first-ever visit with nothing saved.
  function loadGeoFallback() {
    if (state.lastCoords) {
      loadWeatherForLocation(state.lastCoords.lat, state.lastCoords.lon, state.lastCoords);
    } else {
      loadDefaultCity();
    }
  }

  function requestGeolocation(onDenied) {
    state.hasRequestedGeolocation = true;
    showLoading();
    navigator.geolocation.getCurrentPosition(
      (pos) => loadWeatherForLocation(pos.coords.latitude, pos.coords.longitude),
      (err) => {
        if (err.code === 1) {
          // Permission denied — respect the user's choice, don't re-prompt automatically.
          onDenied ? onDenied() : showError(classifyGeoError(err), () => requestGeolocation(onDenied));
        } else {
          // Timed out or position unavailable — never strand the user here.
          loadGeoFallback();
        }
      },
      GEO_OPTIONS
    );
  }

  function handleUseLocation() {
    if (!navigator.geolocation) {
      showError('Geolocation is not supported by this browser.');
      return;
    }
    requestGeolocation();
  }

  async function handleSearchSubmit(e) {
    e.preventDefault();
    const query = normalizeQuery(els.cityInput.value);
    if (!query) return; // prevent empty searches
    closeAutocomplete();

    showLoading();
    try {
      const results = await geocodeCity(query, 1);
      if (!results.length) {
        showError('City not found.', () => handleSearchSubmit(e));
        return;
      }
      const place = { name: results[0].name, state: results[0].state || '', country: results[0].country };
      loadWeatherForLocation(results[0].lat, results[0].lon, place);
    } catch (err) {
      const message = classifyError(err);
      if (message) showError(message, () => handleSearchSubmit(e));
    }
  }

  const handleAutocompleteInput = debounce(async () => {
    const query = normalizeQuery(els.cityInput.value);
    if (query.length < 2) { closeAutocomplete(); return; }
    try {
      const results = await geocodeCity(query, 6);
      renderAutocomplete(results);
    } catch (err) {
      closeAutocomplete();
    }
  }, DEBOUNCE_MS);

  function selectAutocompleteResult(index) {
    const r = state.autocompleteResults[index];
    if (!r) return;
    els.cityInput.value = r.name;
    closeAutocomplete();
    loadWeatherForLocation(r.lat, r.lon, { name: r.name, state: r.state || '', country: r.country });
  }

  function setUnit(unit) {
    if (state.unit === unit) return;
    state.unit = unit;
    els.unitToggle.querySelectorAll('.unit-toggle__option').forEach((opt) => {
      opt.classList.toggle('is-active', opt.dataset.unit === unit);
    });
    saveSession();
    if (state.lastCoords) {
      loadWeatherForLocation(state.lastCoords.lat, state.lastCoords.lon, state.lastCoords);
    }
  }

  // Sets the light/dark theme. Driven automatically by the searched
  // city's local time (see applyWeatherPayload); the toggle button lets
  // the user preview the other theme instantly, but the next successful
  // search recalculates and takes over again, per the day/night spec.
  function setTheme(theme) {
    state.theme = theme;
    document.body.classList.toggle('theme-dark', theme === 'dark');
    document.body.classList.toggle('theme-light', theme === 'light');
    els.themeToggle.setAttribute('aria-pressed', String(theme === 'dark'));
    els.themeToggle.querySelector('.icon--moon').classList.toggle('is-hidden', theme === 'dark');
    els.themeToggle.querySelector('.icon--sun').classList.toggle('is-hidden', theme !== 'dark');
  }

  /* ----------------------------------------------------------------------
     11. Event wiring
     ---------------------------------------------------------------------- */
  function attachRipple(el) {
    el.addEventListener('click', (e) => {
      const rect = el.getBoundingClientRect();
      const ripple = document.createElement('span');
      const size = Math.max(rect.width, rect.height);
      ripple.className = 'ripple';
      ripple.style.width = ripple.style.height = `${size}px`;
      ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
      ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
      el.appendChild(ripple);
      ripple.addEventListener('animationend', () => ripple.remove());
    });
  }

  function highlightAutocomplete() {
    const items = els.autocompleteList.querySelectorAll('li');
    items.forEach((li, i) => li.classList.toggle('is-active', i === state.autocompleteIndex));
    const active = items[state.autocompleteIndex];
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function bindEvents() {
    els.searchForm.addEventListener('submit', handleSearchSubmit);
    els.cityInput.addEventListener('input', handleAutocompleteInput);

    els.cityInput.addEventListener('keydown', (e) => {
      if (els.autocompleteList.hidden) return;
      const max = state.autocompleteResults.length - 1;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.autocompleteIndex = Math.min(max, state.autocompleteIndex + 1);
        highlightAutocomplete();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.autocompleteIndex = Math.max(0, state.autocompleteIndex - 1);
        highlightAutocomplete();
      } else if (e.key === 'Enter' && state.autocompleteIndex >= 0) {
        e.preventDefault();
        selectAutocompleteResult(state.autocompleteIndex);
      } else if (e.key === 'Escape') {
        closeAutocomplete();
      }
    });

    els.autocompleteList.addEventListener('click', (e) => {
      const li = e.target.closest('li[data-index]');
      if (li) selectAutocompleteResult(Number(li.dataset.index));
    });

    document.addEventListener('click', (e) => {
      if (!els.searchForm.contains(e.target)) closeAutocomplete();
    });

    els.locationBtn.addEventListener('click', handleUseLocation);
    attachRipple(els.locationBtn);

    els.unitToggle.querySelectorAll('.unit-toggle__option').forEach((opt) => {
      opt.addEventListener('click', () => setUnit(opt.dataset.unit));
    });

    els.themeToggle.addEventListener('click', () => setTheme(state.theme === 'dark' ? 'light' : 'dark'));
    attachRipple(els.themeToggle);

    els.favoriteBtn.addEventListener('click', toggleFavorite);
    attachRipple(els.favoriteBtn);

    els.refreshBtn.addEventListener('click', () => {
      if (state.lastCoords) {
        loadWeatherForLocation(state.lastCoords.lat, state.lastCoords.lon, state.lastCoords, { force: true });
      }
    });
    attachRipple(els.refreshBtn);

    els.retryBtn.addEventListener('click', () => {
      if (state.lastRetry) state.lastRetry();
    });
    attachRipple(els.retryBtn);

    els.favoritesChips.addEventListener('click', (e) => {
      const removeBtn = e.target.closest('[data-remove-fav]');
      if (removeBtn) {
        e.stopPropagation();
        const idx = Number(removeBtn.dataset.removeFav);
        const removed = state.favorites.splice(idx, 1)[0];
        if (removed && state.lastCoords && placeKey(removed) === placeKey(state.lastCoords)) {
          els.favoriteBtn.setAttribute('aria-pressed', 'false');
        }
        renderChips();
        saveSession();
        return;
      }
      const chip = e.target.closest('[data-fav-index]');
      if (chip) {
        const place = state.favorites[Number(chip.dataset.favIndex)];
        if (place) loadWeatherForLocation(place.lat, place.lon, place);
      }
    });

    els.recentChips.addEventListener('click', (e) => {
      const removeBtn = e.target.closest('[data-remove-recent]');
      if (removeBtn) {
        e.stopPropagation();
        const idx = Number(removeBtn.dataset.removeRecent);
        state.recent.splice(idx, 1);
        renderChips();
        saveSession();
        return;
      }
      const chip = e.target.closest('[data-recent-index]');
      if (chip) {
        const place = state.recent[Number(chip.dataset.recentIndex)];
        if (place) loadWeatherForLocation(place.lat, place.lon, place);
      }
    });

    els.clearRecentBtn.addEventListener('click', () => {
      state.recent = [];
      renderChips();
      saveSession();
    });
    attachRipple(els.clearRecentBtn);

    // Offline banner reacts only to real connectivity changes — never to
    // a failed fetch — per the offline-detection bug fix.
    window.addEventListener('online', updateOfflineBanner);
    window.addEventListener('offline', updateOfflineBanner);
  }

  /* ----------------------------------------------------------------------
     12. Init
     ---------------------------------------------------------------------- */
  function init() {
    loadSession();

    els.footerYear.textContent = new Date().getFullYear();
    els.unitToggle.querySelectorAll('.unit-toggle__option').forEach((opt) => {
      opt.classList.toggle('is-active', opt.dataset.unit === state.unit);
    });

    renderChips();
    updateOfflineBanner();
    offlinePollTimer = setInterval(updateOfflineBanner, 4000);
    generateStars();
    initParticles();
    bindEvents();

    if (!apiKeyConfigured()) {
      showError('No API key configured yet — open config.js and add your OpenWeatherMap API key.');
      return;
    }

    if (state.lastCoords) {
      // We already know where the user was looking — no need to prompt
      // for location at all.
      loadWeatherForLocation(state.lastCoords.lat, state.lastCoords.lon, state.lastCoords);
    } else if (navigator.geolocation && !state.hasRequestedGeolocation) {
      // First-ever visit: ask for location exactly once. Any failure
      // (denied, timed out, unavailable) falls back to Chennai via
      // loadGeoFallback/loadDefaultCity — never a dead end.
      requestGeolocation();
    } else {
      loadDefaultCity();
    }
  }

  function loadDefaultCity() {
    showLoading();
    geocodeCity(DEFAULT_CITY, 1)
      .then((results) => {
        if (results[0]) {
          const place = { name: results[0].name, state: results[0].state || '', country: results[0].country };
          loadWeatherForLocation(results[0].lat, results[0].lon, place);
        } else {
          showError('Could not load a default forecast. Please search for a city.');
        }
      })
      .catch((err) => showError(classifyError(err), loadDefaultCity));
  }

  init();

})();
