import { fail, getAuthenticatedUser, json } from './_security.js';
import { businessAccess, businessBody, businessError, BUSINESS_CODE as CODE, cents, clean, insertBusinessRecord, listChoices, text, uuid } from './_business.js';

const PAGE = 15;
const PAYMENT_METHODS = ['Efectivo','Yape','Plin','Transferencia','Tarjeta','Otro'];
const date = (value) => {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
};

function decimal(value, scale, { max = 1000000000, allowZero = false } = {}) {
  if (!['string', 'number'].includes(typeof value)) return null;
  const result = String(value).trim();
  const format = new RegExp(`^\\d{1,10}(?:\\.\\d{1,${scale}})?$`);
  if (!format.test(result) || Number(result) > max || (!allowZero && Number(result) === 0)) return null;
  return result;
}

const supplyError = (error) => businessError(error, 'compras y producción');

const itemFields = 'id,sku,name,unit';
const warehouseFields = 'id,code,name';
const supplierFields = 'id,code,name,ruc,contact';

const lists = {
  purchases: {
    table: 'friozo_purchase_orders',
    select: `id,reference,created_at,created_by,cancelled_at,cancelled_by,
      supplier:friozo_suppliers(id,code,name),warehouse:friozo_warehouses(${warehouseFields}),
      lines:friozo_purchase_lines(id,ordered,received,unit_cost,item:friozo_stock_items(${itemFields}))`,
  },
  recipes: {
    table: 'friozo_recipes',
    select: `id,name,version,standard_yield,created_at,output:friozo_stock_items(${itemFields}),
      materials:friozo_recipe_materials(quantity,item:friozo_stock_items(${itemFields}))`,
  },
  production: {
    table: 'friozo_production_orders',
    select: `id,state,batch_count,actual_yield,materials_cost,additional_cost,unit_cost,created_at,created_by,closed_at,closed_by,
      warehouse:friozo_warehouses(${warehouseFields}),recipe:friozo_recipes(name,version,standard_yield,output:friozo_stock_items(${itemFields})),
      output:friozo_stock_movements(lot:friozo_stock_lots(code,expires_on))`,
  },
  receipts: {
    table: 'friozo_purchase_receipts',
    select: 'id,line_id,document,quantity,created_at,created_by,move:friozo_stock_movements(lot:friozo_stock_lots(code,expires_on))',
  },
  consumptions: {
    table: 'friozo_production_consumptions',
    select: `movement_id,unit_cost,move:friozo_stock_movements(quantity,lot:friozo_stock_lots(code,expires_on,item:friozo_stock_items(${itemFields})))`,
    key: 'movement_id',
  },
  payables: {
    table: 'friozo_supplier_invoices',
    select: `id,reference,issued_on,due_on,expected_cents,amount_cents,balance_cents,paid_cents,reconciled_at,discrepancy_note,
      supplier:friozo_suppliers(name),purchase:friozo_purchase_orders(reference)`,
  },
  unbilled: {
    table: 'friozo_unbilled_receipts',
    select: 'id,item,document,quantity,unit_cost,created_at',
    filter: 'purchase_id',
  },
  supplierPayments: {
    table: 'friozo_supplier_payments',
    select: 'id,reference,amount_cents,method,paid_on',
    filter: 'invoice_id',
  },
};

export async function onRequestGet(context, authenticate = getAuthenticatedUser) {
  try {
    const access = await businessAccess(context, authenticate);
    if (access instanceof Response) return access;
    const { client } = access;
    const params = new URL(context.request.url).searchParams;
    const view = params.get('view') || 'setup';
    if (view === 'setup') {
      const [warehouses, items, suppliers] = await Promise.all([
        listChoices(client, 'friozo_warehouses', warehouseFields, 'code'),
        listChoices(client, 'friozo_stock_items', itemFields, 'sku'),
        listChoices(client, 'friozo_suppliers', supplierFields, 'code'),
      ]);
      return json({ ok: true, warehouses, items, suppliers });
    }
    const config = Object.hasOwn(lists, view) ? lists[view] : null;
    const page = Number(params.get('page') || '0');
    if (!config || !Number.isInteger(page) || page < 0 || page > 100000) return fail(400, 'input', 'Consulta inválida.');
    let query = client.from(config.table).select(config.select);
    const filter = config.filter || { receipts: 'line_id', consumptions: 'production_id' }[view];
    if (filter) {
      const id = uuid(params.get('id'));
      if (!id) return fail(400, 'input', 'Selecciona un registro válido.');
      query = query.eq(filter, id);
    }
    if (view !== 'consumptions') query = query.order('created_at', { ascending: false });
    const { data, error } = await query.order(config.key || 'id').range(page * PAGE, (page + 1) * PAGE);
    if (error) return supplyError(error);
    return json({ ok: true, rows: data.slice(0, PAGE), more: data.length > PAGE });
  } catch (error) {
    return supplyError(error);
  }
}

function linesInput(lines, purchase) {
  const max = purchase ? 40 : 30;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > max) return null;
  const cleanLines = lines.map((line) => ({
    item_id: uuid(line?.item), quantity: decimal(line?.quantity, 3),
    ...(purchase ? { unit_cost: decimal(line?.cost, 4, { allowZero: true, max: 1000000 }) } : {}),
  }));
  if (cleanLines.some(line => Object.values(line).includes(null)) || new Set(cleanLines.map(line => line.item_id.toLowerCase())).size !== lines.length) return null;
  return cleanLines;
}

function rpcRequest(body) {
  const id = uuid(body.id);
  if (!id) return null;
  const warehouse = uuid(body.warehouse);
  const item = uuid(body.item);
  const lot = clean(body.lot).toUpperCase();
  const expiry = clean(body.expiry);
  const quantity = decimal(body.quantity, 3);

  switch (body.action) {
    case 'createPurchase': {
      const supplier = uuid(body.supplier);
      const reference = text(body.reference, 100);
      const lines = linesInput(body.lines, true);
      if (!supplier || !warehouse || !reference || !lines) return null;
      return ['friozo_create_purchase', { p_id: id, p_supplier: supplier, p_warehouse: warehouse, p_reference: reference, p_lines: lines }];
    }
    case 'receive': {
      const line = uuid(body.line);
      const document = text(body.document, 100);
      if (!line || !CODE.test(lot) || (expiry && !date(expiry)) || !quantity || !document) return null;
      return ['friozo_receive_purchase', { p_id: id, p_line: line, p_lot: lot, p_expiry: expiry || null, p_quantity: quantity, p_document: document }];
    }
    case 'cancelPurchase':
      return ['friozo_cancel_purchase', { p_id: id }];
    case 'invoice': {
      const purchase = uuid(body.purchase);
      const reference = text(body.reference, 80);
      const issued = date(body.issued);
      const due = date(body.due);
      const amount = cents(body.amount);
      if (!purchase || !reference || !issued || !due || due < issued || !amount ||
          !Array.isArray(body.receipts) || body.receipts.length < 1 || body.receipts.length > 100) return null;
      const receipts = body.receipts.map(value => uuid(value)?.toLowerCase());
      if (receipts.some(value => !value) || new Set(receipts).size !== receipts.length) return null;
      return ['friozo_register_supplier_invoice', { p_id: id, p_purchase: purchase, p_reference: reference,
        p_issued: issued, p_due: due, p_amount: amount, p_receipts: receipts }];
    }
    case 'approveDifference': {
      const note = text(body.note, 180);
      return note ? ['friozo_approve_supplier_difference', { p_id: id, p_note: note }] : null;
    }
    case 'supplierPayment': {
      const invoice = uuid(body.invoice);
      const reference = text(body.reference, 80);
      const amount = cents(body.amount);
      const paid = date(body.paid);
      if (!invoice || !reference || !amount || !paid || !PAYMENT_METHODS.includes(body.method)) return null;
      return ['friozo_record_supplier_payment', { p_id: id, p_invoice: invoice, p_reference: reference,
        p_amount: amount, p_method: body.method, p_paid: paid }];
    }
    case 'createRecipe': {
      const name = text(body.name, 120);
      const materials = linesInput(body.lines, false);
      if (!item || !name || !quantity || !materials || materials.some(line => line.item_id.toLowerCase() === item.toLowerCase())) return null;
      return ['friozo_create_recipe', { p_id: id, p_item: item, p_name: name, p_yield: quantity, p_materials: materials }];
    }
    case 'plan': {
      const recipe = uuid(body.recipe);
      const batches = typeof body.batches === 'string' && /^\d{1,4}$/.test(body.batches) ? Number(body.batches) : body.batches;
      if (!recipe || !warehouse || !Number.isInteger(batches) || batches < 1 || batches > 1000) return null;
      return ['friozo_plan_production', { p_id: id, p_recipe: recipe, p_warehouse: warehouse, p_count: batches }];
    }
    case 'complete': {
      const extra = decimal(body.extra, 4, { allowZero: true });
      if (!CODE.test(lot) || (expiry && !date(expiry)) || !quantity || extra === null) return null;
      return ['friozo_complete_production', { p_id: id, p_lot: lot, p_expiry: expiry || null, p_yield: quantity, p_extra_cost: extra }];
    }
    case 'cancelProduction':
      return ['friozo_cancel_production', { p_id: id }];
    default:
      return null;
  }
}

export async function onRequestPost(context, authenticate = getAuthenticatedUser) {
  try {
    const access = await businessAccess(context, authenticate);
    if (access instanceof Response) return access;
    const { client, user } = access;
    const body = await businessBody(context.request);
    if (body instanceof Response) return body;
    if (body.action === 'createSupplier') {
      const id = uuid(body.id);
      const code = clean(body.code).toUpperCase();
      const name = text(body.name, 120);
      const ruc = clean(body.ruc);
      const contact = text(body.contact, 160);
      if (!id || !CODE.test(code) || !name || (ruc && !/^\d{11}$/.test(ruc)) || (clean(body.contact) && !contact)) {
        return fail(400, 'input', 'Revisa código, nombre, RUC y contacto del proveedor.');
      }
      const { data, error } = await insertBusinessRecord(client,'friozo_suppliers',
        { id,code,name,ruc:ruc || null,contact:contact || null,created_by:user.id });
      if (error) return supplyError(error);
      return json({ ok: true, id: data.id }, 201);
    }
    const operation = rpcRequest(body);
    if (!operation) return fail(400, 'input', 'Comprueba los campos de la operación y evita artículos repetidos.');
    const [name, args] = operation;
    const { data, error } = await client.rpc(name, { ...args, p_actor: user.id });
    if (error) return supplyError(error);
    return json({ ok: true, id: data }, 200);
  } catch (error) {
    return supplyError(error);
  }
}
