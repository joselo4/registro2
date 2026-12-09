import { useState } from 'react';
import { requestGrowth } from '../../utils/inventoryClient.js';
import { peruDay } from '../../utils/operations.js';
import { OperationForm, Pagination } from './BusinessForms.jsx';
import { useAdminListing } from './useAdminListing.js';
import './warehouse.css';
import './supply.css';

const currency = new Intl.NumberFormat('es-PE',{style:'currency',currency:'PEN'});
const soles = value => currency.format(Number(value)/100);
const states = { rule:'Versión de reglas guardada.',enroll:'Socio inscrito.',accrue:'Pedido acreditado.',reverse:'Devengo revertido.',
  redeem:'Canje registrado.',settle:'Pago de comisión registrado.' };

function Rule({ rule, onSave }) {
  return <details><summary>Reglas del programa</summary>
    {rule ? <p>{rule.points_per_sol} puntos por sol de productos · vencen en {rule.expiry_days} días ·
      {' '}{rule.redeem_points} puntos por un cupón de {soles(rule.reward_cents)} · comisión de {rule.referral_bps/100} %</p>
      : <p>Configura las reglas para acreditar pedidos y emitir premios.</p>}
    <OperationForm action="rule" label="Guardar versión de reglas" onSave={onSave}>
      <label>Puntos por sol<input name="rate" type="number" min="1" max="100" step="1" required defaultValue={rule?.points_per_sol}/></label>
      <label>Días de vigencia de puntos<input name="days" type="number" min="1" max="1095" step="1" required defaultValue={rule?.expiry_days}/></label>
      <label>Puntos por canje<input name="points" type="number" min="1" max="10000000" step="1" required defaultValue={rule?.redeem_points}/></label>
      <label>Valor del cupón (S/)<input name="reward" type="number" min=".01" max="1000" step=".01" required defaultValue={rule ? Number(rule.reward_cents)/100 : undefined}/></label>
      <label>Comisión del primer pedido (%)<input name="bps" type="number" min="0" max="100" step=".01" required
        defaultValue={rule ? Number(rule.referral_bps)/100 : undefined}/></label>
    </OperationForm>
  </details>;
}

function Log({ view, id, revision }) {
  const [page,setPage]=useState(0);
  const result=useAdminListing(requestGrowth,{view,id,page},revision);
  if (!result) return <p role="status">Consultando movimientos…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  return <>
    {result.data.rows.length ? <ul>{result.data.rows.map(row => <li key={row.id || row.order_id}>
      {view==='earnings' && `${row.order_id} · ${row.points} puntos · vence ${row.expires_on}`}
      {view==='commissions' && `${row.order_id} · ${soles(row.commission_cents)}`}
      {view==='redemptions' && `${row.coupon_code} · ${row.points} puntos · ${soles(row.reward_cents)} · vence ${row.expires_on}${row.used_order ? ` · usado en ${row.used_order}` : ''}`}
      {view==='payouts' && `${row.reference} · ${soles(row.amount_cents)}`}
      {' · '}{peruDay(row.created_at)}
      {row.reversed_at && ` · Revertido · ${row.reverse_note}`}
    </li>)}</ul> : <p>Esta consulta todavía no tiene movimientos.</p>}
    {(result.data.more || page>0) && <Pagination data={result.data} page={page} setPage={setPage}/>}
  </>;
}

function Member({ member, rule, onSave, revision }) {
  const [view,setView]=useState('');
  return <article className="supply-card">
    <h3>{member.name}</h3>
    <p>Celular {member.phone_key} · Código de referido <strong>{member.referral_code}</strong></p>
    <p>Puntos disponibles {Math.max(0,Number(member.points_balance))}
      {Number(member.points_balance)<0 && ` · Ajuste pendiente de ${-Number(member.points_balance)} puntos`}
      {' · '}Comisión por liquidar {soles(member.commission_balance)}</p>
    {rule && Number(member.points_balance)>=Number(rule.redeem_points) &&
      <OperationForm action="redeem" label={`Canjear ${rule.redeem_points} puntos`} extra={{member:member.id}} onSave={onSave}/>}
    {Number(member.commission_balance)>0 && <details><summary>Registrar liquidación</summary>
      <OperationForm action="settle" label="Registrar pago realizado" extra={{member:member.id}} onSave={onSave}>
        <label>Monto pagado (S/)<input name="amount" type="number" min=".01" max={Number(member.commission_balance)/100} step=".01" required /></label>
        <label>Referencia de pago<input name="reference" maxLength={80} required /></label>
      </OperationForm>
    </details>}
    <label>Historial del socio<select value={view} onChange={event => setView(event.target.value)}>
      <option value="">Seleccionar</option><option value="earnings">Puntos de pedidos</option><option value="redemptions">Canjes</option>
      <option value="commissions">Comisiones por referidos</option><option value="payouts">Pagos de comisiones</option>
    </select></label>
    {view && <Log key={view} view={view} id={member.id} revision={revision}/>}
  </article>;
}

export default function GrowthManager() {
  const [revision,setRevision]=useState(0);
  const [alert,setAlert]=useState(null);
  const [mobile,setMobile]=useState('');
  const [filter,setFilter]=useState({phone:'',page:0});
  const setup=useAdminListing(requestGrowth,{view:'setup'},revision);
  const members=useAdminListing(requestGrowth,{view:'members',...filter},revision);
  async function save(body) {
    setAlert(null);
    try {
      const payload = body.action==='rule' ? {...body,bps:String(Math.round(Number(body.bps)*100))}:body;
      const result = await requestGrowth({},payload);
      setAlert({text:states[body.action],coupon:body.action==='redeem' ? result.result : null});
      setRevision(value=>value+1);
      return true;
    } catch(error) {
      setAlert({text:error.message,failed:true});
      return false;
    }
  }
  const rule=setup?.data?.rule;
  return <section className="warehouse-panel supply-panel" aria-labelledby="growth-title">
    <div className="warehouse-heading"><h2 id="growth-title">Fidelización y referidos</h2>
      <button className="btn btn-secondary" type="button" onClick={()=>setRevision(value=>value+1)}>Actualizar</button>
    </div>
    {alert && <p role={alert.failed ? 'alert' : 'status'}>{alert.text}
      {alert.coupon && <> Código de un uso <strong>{alert.coupon}</strong></>}</p>}
    {!setup && <p role="status">Consultando reglas…</p>}
    {setup?.error && <p role="alert">{setup.error}</p>}
    {setup?.data && <Rule rule={rule} onSave={save}/>}
    <details><summary>Inscribir socio</summary>
      <OperationForm action="enroll" label="Inscribir" onSave={save}>
        <label>Nombre<input name="name" maxLength={120} required/></label>
        <label>Celular del titular<input name="phone" type="tel" maxLength={22} required/></label>
        <label>Código de quien lo refirió<input name="referral" minLength={16} maxLength={16}/></label>
        <label>Referencia del consentimiento<input name="consent" maxLength={180} required/></label>
      </OperationForm>
    </details>
    <details><summary>Acreditar pedido cobrado</summary>
      <OperationForm action="accrue" label="Acreditar pedido" onSave={save}>
        <label>Código del pedido<input name="order" maxLength={44} required/></label>
      </OperationForm>
    </details>
    <details><summary>Revertir devengo</summary>
      <OperationForm action="reverse" label="Guardar reversión" onSave={save}>
        <label>Código del pedido<input name="order" maxLength={44} required/></label>
        <label>Motivo o referencia de la devolución<input name="note" maxLength={180} required/></label>
      </OperationForm>
    </details>
    <form className="warehouse-actions" onSubmit={event=>{event.preventDefault();setFilter({phone:mobile.trim(),page:0});}}>
      <label>Buscar por celular<input type="search" value={mobile} inputMode="numeric" maxLength={9} onChange={event=>setMobile(event.target.value)}/></label>
      <button type="submit" className="btn btn-secondary">Buscar</button>
    </form>
    {!members && <p role="status">Consultando socios…</p>}
    {members?.error && <p role="alert">{members.error}</p>}
    {members?.data && <>
      {members.data.rows.length ? members.data.rows.map(member => <Member key={member.id} {...{member,rule,onSave:save,revision}}/>)
        : <p>No hay socios para esta consulta.</p>}
      {(members.data.more || filter.page>0) && <Pagination data={members.data} page={filter.page} setPage={page=>setFilter({...filter,page})}/>}
    </>}
  </section>;
}
