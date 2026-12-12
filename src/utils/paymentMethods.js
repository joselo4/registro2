export const PAYMENT_METHODS = ['Yape', 'Plin', 'Efectivo', 'Transferencia', 'Tarjeta'];

// Missing configuration preserves the methods offered by previous versions.
export const getEnabledPaymentMethods = config => PAYMENT_METHODS.filter(method => config?.paymentMethods?.[method] !== false);
export const selectPaymentMethod = (selected, methods) => methods.includes(selected) ? selected : methods[0] || '';

// Honor the payment agreed on an existing order, even after disabling it for new orders.
export const getCollectionPaymentMethods = (config, order) => {
  const enabled = getEnabledPaymentMethods(config);
  const agreed = order?.customer?.paymentMethod;
  return PAYMENT_METHODS.filter(method => enabled.includes(method) || method === agreed);
};

// A payment reference helps staff reconcile a transfer. It never proves payment.
export function operationCodePolicy(config, method, timing) {
  const visible = ['Yape', 'Plin'].includes(method) && timing === 'Anticipado' && config?.showOperationCodeField !== false;
  return { visible, required: visible && config?.requireOperationCode === true };
}

export function operationCodeError(policy, code) {
  if (!policy.visible) return '';
  if (code == null || code === '') return policy.required ? 'Ingresa el número de operación de tu pago.' : '';
  return typeof code === 'string' && /^[0-9a-z]{1,12}$/i.test(code) ? '' : 'Usa hasta 12 letras o números para la operación.';
}
