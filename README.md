# Skycast — Weather Forecast Dashboard

A premium, production-ready weather dashboard built with **semantic HTML5, modern CSS3, and vanilla JavaScript** — no frameworks, no build step, no external UI libraries. Styled as a bright sky-blue glass dashboard in the spirit of Apple Weather / Google Weather, with animated clouds, floating particles, a sun/moon scene, and live rain/snow effects that react to real conditions.

Built for **Web Development Internship — Task 05**.

## ✨ Features

### Core (required)
- Real-time weather data from the **OpenWeatherMap API**
- Search weather by city name, with debounced **autocomplete** suggestions (keyboard-navigable)
- **"Use my location"** button via the browser Geolocation API
- Displays: city & country, current temperature, condition + icon, feels-like temperature, humidity, wind speed, pressure, visibility, UV Index (when available), sunrise, sunset, and local date/time

### Extra features
- 5-Day forecast (aggregated from the 3-hour forecast feed: daily high/low, representative icon, and rain chance)
- Hourly forecast (next 24 hours in 3-hour steps)
- Air Quality Index (Good → Very Poor scale)
- Chance of rain and cloud cover percentage
- "Last updated" timestamp with a manual **Refresh** button
- Favorite cities (star toggle) and recent search history, both saved locally and clickable
- **Celsius ⇄ Fahrenheit** unit toggle
- **Light / Dark** theme toggle with a smooth animated transition
- Loading skeleton, friendly error panel with a **Retry** button, and an offline banner that appears automatically when your connection drops
- Animated background scene: drifting clouds, floating particles, a glowing sun (or cratered moon at night/dark mode), and live rain/snow particles driven by the actual weather condition returned by the API

## 🛠️ Technologies

| Layer | Choice |
|---|---|
| Structure | Semantic HTML5 |
| Styling | CSS3 (custom properties, Grid/Flexbox, glassmorphism, keyframe animations) |
| Logic | Vanilla JavaScript (ES6+, async/await, no dependencies) |
| Fonts | Outfit (display/headings), Inter (body & UI) |

## 🌐 API Used

**[OpenWeatherMap](https://openweathermap.org/api)** — free tier endpoints:
- `Geocoding API` — city search & autocomplete
- `Current Weather API` — live conditions
- `5 Day / 3 Hour Forecast API` — hourly + daily forecast data
- `Air Pollution API` — Air Quality Index
- `One Call API 3.0` — UV Index only (requires enabling the free "One Call by Call" subscription in your OpenWeatherMap dashboard; if it isn't enabled, the app simply shows "N/A" for UV Index and everything else keeps working)

The key is kept in its own file, **`config.js`**, so it's a one-line swap for anyone reusing the project:

```js
const CONFIG = {
  API_KEY: 'YOUR_OPENWEATHERMAP_API_KEY', // <-- replace with your key
  ...
};
```

> ⚠️ This is a client-side app, so the API key is visible in the page source to anyone who opens dev tools. That's expected for a portfolio/demo project — just avoid committing a real key to a public repository, or restrict it by domain/IP in your OpenWeatherMap account settings first.

## 📁 Folder Structure

```
Weather-App/
├── index.html    # Semantic markup & structure
├── style.css     # Sky-blue glass design system, layout, animations
├── script.js     # API calls, rendering, persistence, background FX
├── config.js     # API key & endpoint configuration (edit this file)
└── README.md     # This file
```

## 🚀 Installation & How to Run

1. Get a free API key at [openweathermap.org/api](https://openweathermap.org/api) (new keys can take up to a couple of hours to activate).
2. Open `config.js` and paste your key in place of `YOUR_OPENWEATHERMAP_API_KEY`.
3. Download/clone all four files into the same folder.
4. Because the app makes `fetch()` requests, open it through a local server rather than double-clicking the file (some browsers block `fetch` on `file://` URLs):

   ```bash
   # Python 3
   python -m http.server 8000

   # or Node
   npx serve .
   ```
5. Navigate to `http://localhost:8000` and allow location access if prompted, or just search for a city.

## ♿ Accessibility

- Semantic landmarks (`header`, `main`, `section`, `footer`) with descriptive `aria-label`s
- The city autocomplete is fully keyboard-operable (Arrow Up/Down to navigate, Enter to select, Escape to close) and uses `role="listbox"` / `role="option"`
- Live region (`aria-live="polite"`) announces weather updates for screen reader users
- Visible focus outlines on every interactive element
- Respects `prefers-reduced-motion` by disabling non-essential animation
- High-contrast text colors in both light and dark themes

## 🌐 Browser Support

Tested against current Chrome, Firefox, Safari, and Edge. Uses standard Web APIs only: `fetch`, Geolocation, Canvas 2D, and `localStorage`.

## 📸 Screenshots

_Add screenshots here once deployed — suggested shots: hero card on a clear day, dark mode, rain animation active, mobile layout, 5-day forecast row._

```
[ desktop dashboard screenshot ]
[ dark mode screenshot ]
[ mobile responsive screenshot ]
```

## 🔮 Future Improvements

- Weather map overlays (precipitation radar, temperature layers)
- Multi-day hourly forecast (currently limited to the next 24 hours by the free forecast API)
- Push notifications for severe weather alerts
- Draggable/reorderable favorite city list
- PWA support for offline access to the last-viewed forecast
- Server-side proxy so the API key never ships to the client

---

Developed by **Mohammed Aasim**.
