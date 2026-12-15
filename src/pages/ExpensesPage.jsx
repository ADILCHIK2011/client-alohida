import { useEffect, useMemo, useState } from 'react';
import { Trash2, Wallet } from 'lucide-react';
import { createExpense, deleteExpense, listExpenses } from '../api/expenses.api';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { StatTile } from '../components/StatTile';

const PRESETS = [
  { days: 7, label: '7 kun' },
  { days: 30, label: '30 kun' },
  { days: 90, label: '90 kun' },
];

const CATEGORY_SUGGESTIONS = ['Ijara', 'Kommunal', "Ish haqi", 'Transport', 'Soliq', "Ta'mirlash", 'Boshqa'];

function toInputValue(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function daysAgoInputValue(days) {
  const d = new Date();
  d.setDate(d.getDate() - days + 1);
  return toInputValue(d);
}

function todayInputValue() {
  return toInputValue(new Date());
}

function formatMoney(n) {
  return `${(n || 0).toLocaleString()} so'm`;
}

function formatDate(value) {
  return new Date(value).toLocaleDateString('uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function ExpensesPage() {
  const [presetDays, setPresetDays] = useState(30);
  const [showAll, setShowAll] = useState(false);
  const [expenses, setExpenses] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [error, setError] = useState('');

  const range = useMemo(() => {
    if (showAll) return {};
    return { from: daysAgoInputValue(presetDays), to: todayInputValue() };
  }, [showAll, presetDays]);

  function reload() {
    setLoading(true);
    setError('');
    listExpenses(range)
      .then((data) => {
        setExpenses(data.expenses);
        setTotal(data.total);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }

  useEffect(reload, [range.from, range.to]);

  async function handleAdd(e) {
    e.preventDefault();
    setAddError('');
    const form = new FormData(e.target);
    try {
      await createExpense({
        amount: form.get('amount'),
        category: form.get('category'),
        note: form.get('note'),
        spentAt: form.get('spentAt'),
      });
      setAdding(false);
      reload();
    } catch (err) {
      setAddError(err.message);
    }
  }

  async function handleDelete(id) {
    if (!window.confirm("Bu xarajatni o'chirishni tasdiqlaysizmi?")) return;
    try {
      await deleteExpense(id);
      reload();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Xarajatlar"
        subtitle="Do'kon xarajatlari ro'yxati (ijara, kommunal, ish haqi va h.k.)"
        action={<Button onClick={() => setAdding(true)}>+ Xarajat qo'shish</Button>}
      />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="join">
          {PRESETS.map((p) => (
            <button
              key={p.days}
              className={`btn btn-sm join-item ${!showAll && presetDays === p.days ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => {
                setShowAll(false);
                setPresetDays(p.days);
              }}
            >
              {p.label}
            </button>
          ))}
          <button
            className={`btn btn-sm join-item ${showAll ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setShowAll(true)}
          >
            Hammasi
          </button>
        </div>
      </div>

      <div className="mb-6 max-w-xs">
        <StatTile label="Jami xarajat (tanlangan davr)" value={total} format={(n) => formatMoney(Math.round(n))} icon={Wallet} accent />
      </div>

      {error && <p className="mb-3 text-sm text-error">{error}</p>}

      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
        <table className="table">
          <thead>
            <tr>
              <th>Sana</th>
              <th>Kategoriya</th>
              <th>Summa</th>
              <th>Izoh</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((e, i) => (
              <tr key={e._id} className="animate-fade-up" style={{ '--i': i }}>
                <td className="whitespace-nowrap text-base-content/70">{formatDate(e.spentAt)}</td>
                <td className="font-medium">{e.category}</td>
                <td className="font-medium">{formatMoney(e.amount)}</td>
                <td className="text-base-content/60">{e.note || '—'}</td>
                <td className="text-right">
                  <button className="btn btn-ghost btn-sm text-error" onClick={() => handleDelete(e._id)}>
                    <Trash2 size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && expenses.length === 0 && (
          <div className="py-10 text-center text-base-content/50">Bu davrda xarajat qayd etilmagan.</div>
        )}
      </div>

      {adding && (
        <Modal title="Yangi xarajat" onClose={() => setAdding(false)}>
          <form className="flex flex-col gap-3" onSubmit={handleAdd}>
            <label className="block">
              <span className="mb-1 block text-sm text-base-content/60">Summa</span>
              <input className="input input-bordered w-full" name="amount" type="number" min="1" required autoFocus />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-base-content/60">Kategoriya</span>
              <input className="input input-bordered w-full" name="category" list="expense-categories" required />
              <datalist id="expense-categories">
                {CATEGORY_SUGGESTIONS.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-base-content/60">Sana</span>
              <input className="input input-bordered w-full" name="spentAt" type="date" defaultValue={todayInputValue()} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-base-content/60">Izoh (ixtiyoriy)</span>
              <input className="input input-bordered w-full" name="note" />
            </label>
            {addError && <p className="text-sm text-error">{addError}</p>}
            <div className="mt-2 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setAdding(false)}>
                Bekor qilish
              </Button>
              <Button type="submit">Saqlash</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
