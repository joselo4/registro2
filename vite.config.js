import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { onRequestPost as handleAdminAuthUser } from './functions/api/admin-auth-user.js'
import { onRequestPost as handleR2Upload } from './functions/api/r2-upload.js'
import { onRequestPost as handleR2Post } from './functions/api/r2.js'
import { onRequestGet as handleOrderGet, onRequestPost as handleOrderPost } from './functions/api/order.js'
import { onRequestPost as handleTableCallPost } from './functions/api/table-call.js'
import { onRequestGet as handleTelegramGet, onRequestPost as handleTelegramPost } from './functions/api/telegram.js'
import { onRequestGet as handleGa4ReportGet } from './functions/api/ga4-report.js'
import { onRequestPost as handleTrackPost } from './functions/api/track.js'
import { onRequestGet as handleStoreReportGet } from './functions/api/store-report.js'
import { onRequestGet as handlePushGet, onRequestPost as handlePushPost } from './functions/api/push.js'
import { onRequestGet as handleCatalogGet } from './functions/api/catalog.js'
import { onRequestPost as handleCouponPost } from './functions/api/coupon.js'
import { onRequestGet as handleBotGet, onRequestPost as handleBotPost } from './functions/api/bot.js'
import { onRequestGet as handleBotChatsGet, onRequestPost as handleBotChatsPost } from './functions/api/bot-chats.js'
import { onRequestPost as handleBotPanelPost } from './functions/api/bot-panel.js'
import { onRequestPost as handleBotAdminPost } from './functions/api/bot-admin.js'
import { onRequestGet as handleAppReleaseGet, onRequestPost as handleAppReleasePost } from './functions/api/app-release.js'
import { onRequestGet as handleAuditLogGet, onRequestPost as handleAuditLogPost } from './functions/api/audit-log.js'
import { onRequestGet as handleInventoryGet, onRequestPost as handleInventoryPost } from './functions/api/inventory.js'
import { onRequestGet as handleSupplyGet, onRequestPost as handleSupplyPost } from './functions/api/supply.js'
import { onRequestGet as handleAgendaGet, onRequestPost as handleAgendaPost } from './functions/api/agenda.js'
import { onRequestGet as handleCreditGet, onRequestPost as handleCreditPost } from './functions/api/credit.js'
import { onRequestGet as handleReservationsGet, onRequestPost as handleReservationsPost } from './functions/api/reservas.js'
import { onRequestGet as handlePosGet, onRequestPost as handlePosPost } from './functions/api/pos.js'
import { onRequestGet as handleGrowthGet, onRequestPost as handleGrowthPost } from './functions/api/growth.js'
import { onRequestGet as handleRoutesGet, onRequestPost as handleRoutesPost } from './functions/api/routes.js'
import { onRequestGet as handleLayoutGet, onRequestPost as handleLayoutPost } from './functions/api/layout.js'

const apiRoutes = {
  '/api/admin-auth-user': { POST: handleAdminAuthUser },
  '/api/r2-upload': { POST: handleR2Upload },
  '/api/r2': { POST: handleR2Post },
  '/api/order': { GET: handleOrderGet, POST: handleOrderPost },
  '/api/table-call': { POST: handleTableCallPost },
  '/api/telegram': { GET: handleTelegramGet, POST: handleTelegramPost },
  '/api/ga4-report': { GET: handleGa4ReportGet },
  '/api/track': { POST: handleTrackPost },
  '/api/store-report': { GET: handleStoreReportGet },
  '/api/push': { GET: handlePushGet, POST: handlePushPost },
  '/api/catalog': { GET: handleCatalogGet },
  '/api/coupon': { POST: handleCouponPost },
  '/api/bot': { GET: handleBotGet, POST: handleBotPost },
  '/api/bot-chats': { GET: handleBotChatsGet, POST: handleBotChatsPost },
  '/api/bot-panel': { POST: handleBotPanelPost },
  '/api/bot-admin': { POST: handleBotAdminPost },
  '/api/app-release': { GET: handleAppReleaseGet, POST: handleAppReleasePost },
  '/api/audit-log': { GET: handleAuditLogGet, POST: handleAuditLogPost },
  '/api/inventory': { GET: handleInventoryGet, POST: handleInventoryPost },
  '/api/supply': { GET: handleSupplyGet, POST: handleSupplyPost },
  '/api/agenda': { GET: handleAgendaGet, POST: handleAgendaPost },
  '/api/credit': { GET: handleCreditGet, POST: handleCreditPost },
  '/api/reservas': { GET: handleReservationsGet, POST: handleReservationsPost },
  '/api/pos': { GET: handlePosGet, POST: handlePosPost },
  '/api/growth': { GET: handleGrowthGet, POST: handleGrowthPost },
  '/api/routes': { GET: handleRoutesGet, POST: handleRoutesPost },
  '/api/layout': { GET: handleLayoutGet, POST: handleLayoutPost },
}

function localPagesApiPlugin(env) {
  return {
    name: 'local-pages-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlObj = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`)
        const pathname = urlObj.pathname

        if (pathname.includes('.env') || pathname.includes('.git') || (pathname.includes('.well-known') && !pathname.includes('.well-known/security.txt'))) {
          res.statusCode = 404
          res.setHeader('Content-Type', 'text/plain')
          res.end('Not Found')
          return
        }

        // Block forbidden/arbitrary paths locally
        const forbiddenPaths = ['/admin', '/admin/api', '/dashboard/api']
        if (forbiddenPaths.includes(pathname) || pathname.startsWith('/admin/') || pathname.startsWith('/dashboard/')) {
          res.statusCode = 404
          res.setHeader('Content-Type', 'text/plain')
          res.end('Not Found')
          return
        }

        if (pathname.startsWith('/api/')) {
          const handler = apiRoutes[pathname]?.[req.method || 'GET']
          if (!handler) {
            res.statusCode = 404
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Not Found' }))
            return
          }

          try {
            const chunks = []
            for await (const chunk of req) chunks.push(Buffer.from(chunk))
            const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined
            const headers = new Headers()
            for (const [key, value] of Object.entries(req.headers)) {
              if (Array.isArray(value)) headers.set(key, value.join(','))
              else if (value != null) headers.set(key, String(value))
            }

            const request = new Request(`http://${req.headers.host || 'localhost'}${req.url}`, {
              method: req.method,
              headers,
              body,
              duplex: body ? 'half' : undefined
            })

            const response = await handler({
              request,
              env: {
                SUPABASE_URL: env.SUPABASE_URL || env.VITE_SUPABASE_URL,
                SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY,
                TELEGRAM_BOT_TOKEN: env.TELEGRAM_BOT_TOKEN,
                TELEGRAM_CHAT_ID: env.TELEGRAM_CHAT_ID,
                R2_ACCOUNT_ID: env.R2_ACCOUNT_ID,
                R2_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID,
                R2_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY,
                R2_BUCKET_NAME: env.R2_BUCKET_NAME,
                R2_PUBLIC_URL: env.R2_PUBLIC_URL,
                GA4_PROPERTY_ID: env.GA4_PROPERTY_ID,
                GA4_SERVICE_ACCOUNT_JSON: env.GA4_SERVICE_ACCOUNT_JSON,
                BOT_SECRET: env.BOT_SECRET,
                BOT_PANEL_URL: env.BOT_PANEL_URL
              }
            })

            const arrayBuffer = await response.arrayBuffer()
            res.statusCode = response.status
            response.headers.forEach((value, key) => res.setHeader(key, value))
            res.end(Buffer.from(arrayBuffer))
          } catch (error) {
            next(error)
          }
        } else {
          next()
        }
      })
    }
  }
}

// Version stamp: the admin compares it with /version.json to offer "Actualizar"
// after a deploy, and the Android build knows its own versionCode.
function buildInfo(env) {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  const commit = String(env.CF_PAGES_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA || '').slice(0, 7)
  const date = new Date().toISOString()
  let android = { code: 0, name: '' }
  try {
    const gradle = readFileSync(new URL('./android/app/build.gradle', import.meta.url), 'utf8')
    android = { code: Number(gradle.match(/versionCode\s+(\d+)/)?.[1]) || 0, name: gradle.match(/versionName\s+"([^"]+)"/)?.[1] || '' }
  } catch { /* the web build does not need Android */ }
  return { id: `${pkg.version}-${commit || date.replace(/\D/g, '').slice(0, 14)}`, version: pkg.version, commit, date, android }
}

function versionFilePlugin(info) {
  return {
    name: 'version-file',
    apply: 'build',
    generateBundle() {
      const web = { id: info.id, version: info.version, commit: info.commit, date: info.date }
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(web) })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const info = buildInfo(env)
  return {
    plugins: [react(), localPagesApiPlugin(env), versionFilePlugin(info)],
    define: {
      __APP_BUILD__: JSON.stringify({ id: info.id, version: info.version, commit: info.commit, date: info.date }),
      __ANDROID_VERSION_CODE__: JSON.stringify(info.android.code),
      __ANDROID_VERSION_NAME__: JSON.stringify(info.android.name),
    },
    build: {
      minify: 'esbuild',
      sourcemap: false,
      cssMinify: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('web-vitals')) {
                return 'web-vitals';
              }
              if (id.includes('leaflet')) {
                return 'leaflet';
              }
              // Separate chunks download in parallel and stay cached across
              // releases that only update one of the libraries.
              if (id.includes('@supabase')) {
                return 'supabase';
              }
              if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
                return 'react';
              }
              // Let Rollup keep dependencies of lazy screens off the storefront.
            }
          }
        }
      }
    },
    esbuild: {
      pure: ['console.log'],
    }
  }
})
