import { onRequest as middleware } from '../functions/_middleware.js';
import { onRequestGet as telegramGet, onRequestPost as telegramPost } from '../functions/api/telegram.js';
import { onRequestGet as orderGet, onRequestPost as orderPost } from '../functions/api/order.js';
import { onRequestPost as tablePost } from '../functions/api/table-call.js';
import { onRequestPost as adminPost } from '../functions/api/admin-auth-user.js';
import { onRequestPost as uploadPost } from '../functions/api/r2-upload.js';
import { onRequestPost as r2Post } from '../functions/api/r2.js';
import { onRequestGet as ga4ReportGet } from '../functions/api/ga4-report.js';
import { onRequestPost as trackPost } from '../functions/api/track.js';
import { onRequestGet as storeReportGet } from '../functions/api/store-report.js';
import { onRequestGet as pushGet, onRequestPost as pushPost } from '../functions/api/push.js';
import { onRequestGet as catalogGet } from '../functions/api/catalog.js';
import { onRequestPost as couponPost } from '../functions/api/coupon.js';
import { onRequestGet as botGet, onRequestPost as botPost } from '../functions/api/bot.js';
import { onRequestGet as botChatsGet, onRequestPost as botChatsPost } from '../functions/api/bot-chats.js';
import { onRequestPost as botPanelPost } from '../functions/api/bot-panel.js';
import { onRequestPost as botAdminPost } from '../functions/api/bot-admin.js';
import { onRequestGet as appReleaseGet, onRequestPost as appReleasePost } from '../functions/api/app-release.js';
import { onRequestGet as auditLogGet, onRequestPost as auditLogPost } from '../functions/api/audit-log.js';
import { onRequestGet as inventoryGet, onRequestPost as inventoryPost } from '../functions/api/inventory.js';
import { onRequestGet as supplyGet, onRequestPost as supplyPost } from '../functions/api/supply.js';
import { onRequestGet as agendaGet, onRequestPost as agendaPost } from '../functions/api/agenda.js';
import { onRequestGet as creditGet, onRequestPost as creditPost } from '../functions/api/credit.js';
import { onRequestGet as reservationsGet, onRequestPost as reservationsPost } from '../functions/api/reservas.js';
import { onRequestGet as posGet, onRequestPost as posPost } from '../functions/api/pos.js';
import { onRequestGet as growthGet, onRequestPost as growthPost } from '../functions/api/growth.js';
import { onRequestGet as routesGet, onRequestPost as routesPost } from '../functions/api/routes.js';
import { onRequestGet as layoutGet, onRequestPost as layoutPost } from '../functions/api/layout.js';
import { json } from '../functions/api/_security.js';

const routes = {
  '/api/telegram': { GET: telegramGet, POST: telegramPost },
  '/api/order': { GET: orderGet, POST: orderPost },
  '/api/table-call': { POST: tablePost },
  '/api/admin-auth-user': { POST: adminPost },
  '/api/r2-upload': { POST: uploadPost },
  '/api/r2': { POST: r2Post },
  '/api/ga4-report': { GET: ga4ReportGet },
  '/api/track': { POST: trackPost },
  '/api/store-report': { GET: storeReportGet },
  '/api/push': { GET: pushGet, POST: pushPost },
  '/api/catalog': { GET: catalogGet },
  '/api/coupon': { POST: couponPost },
  '/api/bot': { GET: botGet, POST: botPost },
  '/api/bot-chats': { GET: botChatsGet, POST: botChatsPost },
  '/api/bot-panel': { POST: botPanelPost },
  '/api/bot-admin': { POST: botAdminPost },
  '/api/app-release': { GET: appReleaseGet, POST: appReleasePost },
  '/api/audit-log': { GET: auditLogGet, POST: auditLogPost },
  '/api/inventory': { GET: inventoryGet, POST: inventoryPost },
  '/api/supply': { GET: supplyGet, POST: supplyPost },
  '/api/agenda': { GET: agendaGet, POST: agendaPost },
  '/api/credit': { GET: creditGet, POST: creditPost },
  '/api/reservas': { GET: reservationsGet, POST: reservationsPost },
  '/api/pos': { GET: posGet, POST: posPost },
  '/api/growth': { GET: growthGet, POST: growthPost },
  '/api/routes': { GET: routesGet, POST: routesPost },
  '/api/layout': { GET: layoutGet, POST: layoutPost },
};

export default {
  async fetch(request, env, ctx) {
    const pathname = new URL(request.url).pathname;
    const context = { request, env, waitUntil: promise => ctx.waitUntil(promise) };
    return middleware({ ...context, next: async () => {
      if (pathname.startsWith('/api/')) {
        const handler = routes[pathname]?.[request.method];
        return handler ? handler(context) : json({ error: 'Ruta o método no permitido.' }, 405);
      }
      const asset = await env.ASSETS.fetch(request);
      if (asset.status !== 404 || !['GET', 'HEAD'].includes(request.method) || !request.headers.get('Accept')?.includes('text/html')) return asset;
      const index = new URL('/index.html', request.url);
      return env.ASSETS.fetch(new Request(index, request));
    } });
  },
};
