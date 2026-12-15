import { request } from './http';

export function listExpenses({ from, to, category } = {}) {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (category) params.set('category', category);
  const qs = params.toString();
  return request(`/expenses${qs ? `?${qs}` : ''}`);
}

export function createExpense(data) {
  return request('/expenses', { method: 'POST', body: data });
}

export function deleteExpense(id) {
  return request(`/expenses/${id}`, { method: 'DELETE' });
}
