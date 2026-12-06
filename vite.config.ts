import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The admin dashboard (charts, QR, exports) is lazy-loaded, so the public
// /register page only downloads what it needs.
export default defineConfig({
  plugins: [react(), tailwindcss()],
});
