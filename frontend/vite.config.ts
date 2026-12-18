import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react()],
    optimizeDeps: {
      include: [
        '@mui/material/Dialog',
        '@mui/material/styles',
        '@mui/x-date-pickers/AdapterDayjs',
        '@mui/x-date-pickers/DateCalendar',
        '@mui/x-date-pickers/LocalizationProvider',
        '@mui/x-date-pickers/StaticTimePicker',
        '@mui/x-date-pickers/locales',
        'dayjs',
        'dayjs/plugin/customParseFormat',
        'dayjs/locale/ar-iq',
      ],
    },
    server: {
      proxy: {
        '/api': {
          target: env.VITE_API_PROXY_TARGET || 'http://localhost:8000',
          changeOrigin: true,
        },
      },
    },
  }
})
