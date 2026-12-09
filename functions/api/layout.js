import { fail, getAuthenticatedUser, json } from './_security.js';
import { businessAccess, businessBody, businessError, uuid } from './_business.js';
import { normalizeStoreLayout } from '../../src/utils/storeLayout.js';

const PAGE=12;
const layoutError=error=>businessError(error,'editor de tienda');

export async function onRequestGet(context,authenticate=getAuthenticatedUser) {
  try {
    const access=await businessAccess(context,authenticate);
    if (access instanceof Response) return access;
    const {client,user}=access;
    const params=new URL(context.request.url).searchParams;
    const page=Number(params.get('page') || '0');
    if (!Number.isInteger(page) || page<0 || page>100000) return fail(400,'input','Página inválida.');
    const [versions,draft,current]=await Promise.all([
      client.from('friozo_layout_versions').select('id,value,restored_from,created_at,created_by')
        .order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*PAGE,(page+1)*PAGE),
      client.from('friozo_layout_drafts').select('value').eq('actor',user.id).maybeSingle(),
      client.from('friozo_layout_versions').select('id,value').order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle(),
    ]);
    if (versions.error || draft.error || current.error) return layoutError(versions.error || draft.error || current.error);
    return json({ok:true,rows:versions.data.slice(0,PAGE),more:versions.data.length>PAGE,
      draft:draft.data?.value || null,current:current.data || null});
  } catch(error) { return layoutError(error); }
}

export async function onRequestPost(context,authenticate=getAuthenticatedUser) {
  try {
    const access=await businessAccess(context,authenticate);
    if (access instanceof Response) return access;
    const {client,user}=access;
    const body=await businessBody(context.request,4000);
    if (body instanceof Response) return body;
    const action=body.action;
    if (!['draft','publish','restore'].includes(action)) return fail(400,'input','Acción inválida.');
    if (action!=='restore' && (!body.layout || typeof body.layout!=='object' || Array.isArray(body.layout))) {
      return fail(400,'input','Indica el contenido del diseño.');
    }
    const value=action==='restore'?null:normalizeStoreLayout(body.layout);
    if (action==='draft') {
      const {data,error}=await client.rpc('friozo_save_layout_draft',{p_value:value,p_actor:user.id});
      return error ? layoutError(error) : json({ok:true,id:data});
    }
    const id=uuid(body.id),base=uuid(body.base),restore=uuid(body.restore);
    if (!id || (body.base && !base) || (action==='restore' && !restore)) return fail(400,'input','Versión inválida.');
    const {data,error}=await client.rpc('friozo_publish_layout',{p_id:id,p_base:base,p_value:value,p_restore:action==='restore'?restore:null,p_actor:user.id});
    return error ? layoutError(error) : json({ok:true,id:data});
  } catch(error) { return layoutError(error); }
}
