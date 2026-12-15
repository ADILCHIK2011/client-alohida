import { request } from './http';

function qs(params) {
  const s = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') s.set(k, v);
  });
  const str = s.toString();
  return str ? `?${str}` : '';
}

export function listMySales() {
  return request('/sales/mine');
}

export function getSalesHistory(params = {}) {
  return request(`/sales/history${qs(params)}`);
}

export function createSale() {
  return request('/sales', { method: 'POST' });
}

export function getSale(id) {
  return request(`/sales/${id}`);
}

export function updateSaleItems(id, items) {
  return request(`/sales/${id}/items`, { method: 'PUT', body: { items } });
}

export function completeSale(id, paymentMethod, debtorId, breakdown, customerName) {
  const body = { paymentMethod };
  if (debtorId) body.debtorId = debtorId;
  if (breakdown) body.breakdown = breakdown;
  if (customerName) body.customerName = customerName;
  return request(`/sales/${id}/complete`, { method: 'POST', body });
}

export function cancelSale(id) {
  return request(`/sales/${id}`, { method: 'DELETE' });
}

export function returnSaleItems(id, items) {
  return request(`/sales/${id}/return`, { method: 'POST', body: { items } });
}
