/* =========================================================================
   SKYCAST — API Configuration
   -------------------------------------------------------------------------
   1. Sign up for a free account at https://openweathermap.org/api
   2. Copy your API key from https://home.openweathermap.org/api_keys
   3. Paste it below in place of "YOUR_OPENWEATHERMAP_API_KEY"

   Note: a brand-new OpenWeatherMap key can take up to a couple of hours to
   activate. The Geocoding, Current Weather, 5 Day/3 Hour Forecast, and Air
   Pollution endpoints are on the free tier. The One Call 3.0 endpoint
   (used here only for UV Index) requires enabling the free "One Call by
   Call" subscription in your OpenWeatherMap dashboard — if it's not
   enabled, the app simply shows "N/A" for UV Index and everything else
   keeps working normally.
   ========================================================================= */

const CONFIG = {
  API_KEY: '723c618c729981763e7bd8796262d3f8',

  BASE_URL: 'https://api.openweathermap.org/data/2.5',
  GEO_URL: 'https://api.openweathermap.org/geo/1.0',
  ONECALL_URL: 'https://api.openweathermap.org/data/3.0/onecall',
};
