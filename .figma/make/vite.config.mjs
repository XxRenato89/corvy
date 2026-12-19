import { readFileSync } from 'node:fs';
import webConfig from '../../web/vite.config.js';

const brand = {
  '/assets/corvy.ico': 'image/x-icon',
  '/assets/corvy.jpg': 'image/jpeg',
};

const manifest = {
  name: 'corvyOS',
  short_name: 'corvyOS',
  start_url: '/',
  display: 'standalone',
  background_color: '#0a0d16',
  theme_color: '#0a0d16',
  icons: [{ src: '/assets/corvy.jpg', sizes: '1024x1024', type: 'image/jpeg' }],
};

// The hosted preview does not have the Windows companion at localhost:4322.
export default {
  ...webConfig,
  server: { ...webConfig.server, proxy: {} },
  plugins: [
    ...webConfig.plugins,
    {
      name: 'make-corvy-shell',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const pathname = req.url?.split('?', 1)[0];
          const staticRequest = req.method === 'GET' || req.method === 'HEAD';
          if (staticRequest && Object.hasOwn(brand, pathname)) {
            const asset = readFileSync(new URL(`../..${pathname}`, import.meta.url));
            res.writeHead(200, { 'Content-Type': brand[pathname] });
            return res.end(asset);
          }
          if (staticRequest && pathname === '/manifest.webmanifest') {
            res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
            return res.end(JSON.stringify(manifest));
          }
          if (pathname === '/api' || pathname?.startsWith('/api/') || pathname === '/sw.js') {
            res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            return res.end(JSON.stringify({ ok: false, message: 'El servicio local de corvyOS no está disponible en esta vista previa.' }));
          }
          next();
        });
      },
    },
  ],
};
