import { request } from './http';

export function listCashDebts({ direction, q } = {}) {
  const params = new URLSearchParams();
  if (direction) params.set('direction', direction);
  if (q) params.set('q', q);
  const qs = params.toString();
  return request(`/cash-debts${qs ? `?${qs}` : ''}`);
}

export function createCashDebt(data) {
  return request('/cash-debts', { method: 'POST', body: data });
}

export function getCashDebt(id) {
  return request(`/cash-debts/${id}`);
}

export function recordCashDebtPayment(id, data) {
  return request(`/cash-debts/${id}/payments`, { method: 'POST', body: data });
}

export function deleteCashDebt(id) {
  return request(`/cash-debts/${id}`, { method: 'DELETE' });
}
