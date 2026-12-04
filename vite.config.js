import { defineConfig, loadEnv } from 'vite';
import { createApi } from './backend/api.mjs';

export default defineConfig(({ mode }) => {
  const names = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'APP_ACCESS_PIN', 'APP_ALLOWED_HOST', 'JOURNAL_LOCAL_MODE'];
  const fileEnv = loadEnv(mode, process.cwd(), names);
  const env = Object.fromEntries(names.map(name => [name, process.env[name] ?? fileEnv[name]]));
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
