import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = 'http://127.0.0.1:' + (process.env.PORT || '5000');

export default defineConfig({
	plugins: [react()],
	server: {
		port: 3000,
		proxy: {
			'/polls': api,
			'/socket/': { target: api, ws: true },
		},
	},
	build: { outDir: 'build' },
});
