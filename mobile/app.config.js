/* global __dirname */
const fs = require('fs');
const path = require('path');

// Variables locales de mobile/.env (no se versiona): token del panel y, si usas EAS, tu cuenta y proyecto.
// Se leen aquí para que funcionen igual con expo start, eas build local y los builds en la nube.
function localEnv() {
  try {
    return Object.fromEntries(fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)
      .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
  } catch {
    return {};
  }
}

module.exports = ({ config }) => {
  const env = { ...localEnv(), ...process.env };
  return {
    ...config,
    ...(env.EXPO_OWNER ? { owner: env.EXPO_OWNER } : {}),
    extra: { ...config.extra, ...(env.EAS_PROJECT_ID ? { eas: { ...config.extra?.eas, projectId: env.EAS_PROJECT_ID } } : {}) },
    android: {
      ...config.android,
      googleServicesFile: env.GOOGLE_SERVICES_JSON || config.android?.googleServicesFile,
    },
  };
};
