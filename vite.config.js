import { defineConfig, loadEnv } from 'vite';
import { createApi } from './backend/api.mjs';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ['SUPABASE_', 'APP_ALLOWED_HOST']), ...process.env };
  return {
    root: 'frontend',
    envDir: '.',
    server: { host: env.SUPABASE_URL ? '127.0.0.1' : '0.0.0.0' },
    build: { outDir: '../dist', emptyOutDir: true },
    plugins: [{
      name: 'journal-api',
      configureServer(server) {
        const api = createApi(env);
        server.middlewares.use((request, response, next) => {
          if (!api(request, response)) next();
        });
      },
    }],
  };
});
